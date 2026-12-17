import assert from "node:assert/strict";
import test from "node:test";
import * as utils from "../src/utils.ts";
import { load } from "./harness.mjs";

test("Steam lookups prefer exports and tolerate older loaders without module scope", () => {
  const exported = { GetIgnoreList() {} };
  let scans = 0;
  const ui = {
    findModuleExport: match => [exported].find(match),
    findVar: () => { scans++; },
  };
  const { findSteamValue } = load("steamModules.ts", { "@decky/ui": ui });
  assert.equal(findSteamValue(value => typeof value.GetIgnoreList === "function"), exported);
  assert.equal(scans, 0);
  const legacy = load("steamModules.ts", { "@decky/ui": { findModuleExport: ui.findModuleExport } });
  assert.equal(legacy.findSteamValue(() => false), null);
});

test("Steam ES modules expose the message wrapper but keep Family, wishlist and ignore requests in scope", async t => {
  const original = globalThis.App;
  const steamId = "76561198000000001";
  globalThis.App = {
    m_CurrentUser: { strSteamID: steamId, strFamilyGroupID: "42" },
    m_cm: { m_ServiceTransport: { SendMsg: () => null } },
  };
  t.after(() => { globalThis.App = original; });

  class Message {
    static Init(Request) { return new Message(new Request()); }
    constructor(body) { this.body = body; }
    Body() { return this.body; }
    BSuccess() { return true; }
    GetEResult() { return 1; }
  }
  const request = name => class {
    static deserializeBinary() {}
    getClassName() { return name; }
    set_family_groupid(id) { this.group = id; }
    set_appid(id) { this.app = id; }
  };
  const calls = [];
  const scope = [
    request("CFamilyGroups_GetSharedLibraryApps_Request"),
    request("CWishlist_AddToWishlist_Request"),
    request("CWishlist_RemoveFromWishlist_Request"),
    request("CStorePreferences_GetIgnoreList_Request"),
    {
      GetSharedLibraryApps(_, msg) {
        calls.push(["family", msg.Body().group]);
        return new Message({ apps: () => [{ appid: 100, owner_steamids: [steamId, "2", "3"] }] });
      },
    },
    {
      AddToWishlist(_, msg) { calls.push(["add", msg.Body().app]); return new Message(); },
      RemoveFromWishlist(_, msg) { calls.push(["remove", msg.Body().app]); return new Message(); },
    },
    { GetIgnoreList: () => new Message({ ignore_list: () => [{ appid: 300 }] }) },
  ];
  const modules = {
    "@decky/ui": {
      findModuleExport: match => [Message].find(match),
      findVar: match => scope.find(match),
    },
  };
  modules["./steamTransport"] = load("steamTransport.ts", modules);
  const family = load("steamFamily.ts", modules);
  const store = load("steamClient.ts", modules);
  assert.deepEqual((await family.fetchSteamFamilyLibrary()).copiesByAppId, { 100: 2 });
  assert.equal((await store.addAppToSteamWishlist(200)).method, "cm_wishlist_svc");
  assert.equal((await store.removeAppFromSteamWishlist(200)).method, "cm_wishlist_svc");
  assert.deepEqual(await store.fetchSteamIgnoredAppIds(), [300]);
  assert.deepEqual(calls, [["family", "42"], ["add", 200], ["remove", 200]]);
});

test("family warmup and browser share a lookup and isolate cached Steam accounts", async () => {
  let account = "76561198000000001", requests = 0;
  const family = load("steamFamily.ts", {
    "./utils": utils,
    "./steamTransport": {
      detectCurrentSteamId: () => account,
      resolveServiceTransport() { requests++; return null; },
      resolveProtoMsgClass: () => null,
      resolveProtoClassByName: () => null,
    },
  });
  const [a, b] = await Promise.all([family.fetchSteamFamilyLibrary(), family.fetchSteamFamilyLibrary()]);
  assert.equal(a, b);
  assert.equal(await family.fetchSteamFamilyLibrary(), a);
  assert.equal(requests, 1);
  account = "76561198000000002";
  assert.notEqual(await family.fetchSteamFamilyLibrary(), a);
  assert.equal(requests, 2);
});

test("library titles refresh the dynamic store when called first after an account switch", t => {
  let account = "76561198000000001";
  const original = window.dynamicStore;
  t.after(() => { window.dynamicStore = original; });
  const store = load("steamClient.ts", {
    "./steamTransport": { detectCurrentSteamId: () => account },
    "./steamFamily": {
      getAppStoreObject: () => ({ GetAppOverviewByAppID: appid => ({ appid, name: "Game " + appid }) }),
      collectAppStoreOverviews: () => [],
    },
    "./utils": utils,
  });
  window.dynamicStore = { m_setOwnedApps: new Set([1]) };
  assert.deepEqual(store.libraryTitles(false), ["Game 1"]);
  account = "76561198000000002";
  window.dynamicStore = { m_setOwnedApps: new Set([2]) };
  assert.deepEqual(store.libraryTitles(false), ["Game 2"]);
});

test("refresh keeps the last country only for the same account when Steam is unavailable", async t => {
  const original = globalThis.SteamClient;
  t.after(() => { globalThis.SteamClient = original; });
  let account = "A", country = "GB", calls = 0;
  const store = load("steamClient.ts", { "./steamTransport": { detectCurrentSteamId: () => account } });
  globalThis.SteamClient = { User: { GetIPCountry: async () => {
    calls++;
    if (!country) throw new Error("offline");
    return country;
  } } };

  assert.equal(await store.detectCountryCode(), "GB");
  country = "";
  store.clearSteamClientCaches();
  assert.equal(await store.detectCountryCode(), "GB");
  assert.equal(calls, 2);

  country = "NZ";
  assert.equal(await store.detectCountryCode(), "NZ");
  account = "B";
  country = "";
  assert.equal(await store.detectCountryCode(), "US");
});

test("a late country lookup cannot overwrite a fresh result after an A to B to A switch", async t => {
  const original = globalThis.SteamClient;
  t.after(() => { globalThis.SteamClient = original; });
  let account = "A", calls = 0, finishFirst;
  const store = load("steamClient.ts", { "./steamTransport": { detectCurrentSteamId: () => account } });
  globalThis.SteamClient = { User: { GetIPCountry: () =>
    ++calls === 1 ? new Promise(resolve => { finishFirst = resolve; }) : Promise.resolve("NZ")
  } };

  const pending = store.detectCountryCode();
  account = "B";
  store.readClientWishlistAppIds();
  account = "A";
  assert.equal(await store.detectCountryCode(), "NZ");
  finishFirst("GB");
  assert.equal(await pending, "NZ");
  assert.equal(await store.detectCountryCode(), "NZ");
  assert.equal(calls, 2);
});

test("country lookups retry an account change once, including failed requests", async t => {
  const original = globalThis.SteamClient;
  t.after(() => { globalThis.SteamClient = original; });
  for (const mode of ["success", "failure", "repeated switch"]) {
    let account = "A", calls = 0;
    const store = load("steamClient.ts", { "./steamTransport": { detectCurrentSteamId: () => account } });
    globalThis.SteamClient = { User: { GetIPCountry: async () => {
      calls++;
      if (calls === 1) {
        account = "B";
        if (mode === "failure") throw new Error("offline");
        return "GB";
      }
      if (mode === "repeated switch" && calls === 2) account = "C";
      return "NZ";
    } } };
    assert.equal(await store.detectCountryCode(), mode === "repeated switch" ? "US" : "NZ");
    assert.equal(calls, 2);
  }
});

test("no-cors opaque wishlist mutation requires authoritative CM verification before reporting synced", async (t) => {
  const origFetch = globalThis.fetch;
  const origSteamClient = globalThis.SteamClient;
  let cmInterest = { owned: false, wishlist: false, ignored: false, temporarilyOwned: false };
  let accountId = "76561198000000001";
  let ipCountry = "US";
  globalThis.fetch = async () => ({ type: "opaque", ok: false, status: 0 });
  globalThis.SteamClient = {
    User: { GetIPCountry: async () => ipCountry },
    URL: { GetWebSessionID: async () => "sess-123" },
  };
  t.after(() => {
    globalThis.fetch = origFetch;
    globalThis.SteamClient = origSteamClient;
  });

  let verifyCalls = 0;
  const storeMod = load("steamClient.ts", {
    "@decky/ui": {
      findModule: () => null,
      findModuleExport: (pred) => {
        const fakeStore = {
          GetUserGameInterestState: async () => {
            verifyCalls += 1;
            return {
              Body: () => ({
                owned: () => cmInterest.owned,
                wishlist: () => cmInterest.wishlist,
                ignored: () => cmInterest.ignored,
                temporarily_owned: () => cmInterest.temporarilyOwned,
              }),
              GetEResult: () => 1,
            };
          },
        };
        return pred(fakeStore) ? fakeStore : null;
      },
      Navigation: {},
    },
    "./steamTransport": {
      detectCurrentSteamId: () => accountId,
      resolveServiceTransport: () => ({ SendMsg: async () => ({ GetEResult: () => 2 }) }),
      resolveProtoMsgClass: () => ({
        Init: () => ({
          Body: () => ({ set_appid() {} }),
          Serialize: () => new Uint8Array(),
        }),
      }),
      resolveProtoClassByName: () => ({}),
    },
    "./steamFamily": { getAppStoreObject: () => null, isOverviewSharedFromFamily: () => false, collectAppStoreOverviews: () => [] },
    "./steamProtobuf": {
      decodeSteamIgnoreListProtobuf: () => [],
      decodeSteamInterestStateProtobuf: () => null,
      encodeSteamAppIdProtobuf: () => new Uint8Array(),
    },
    "./utils": utils,
  });

  // Opaque response without CM confirmation must NOT return synced: true
  const failedAdd = await storeMod.addAppToSteamWishlist(500);
  assert.equal(failedAdd.synced, false);
  assert.ok(verifyCalls >= 1);

  // When CM confirms wishlist: true, opaque response verifies cleanly
  cmInterest = { owned: false, wishlist: true, ignored: false, temporarilyOwned: false };
  const okAdd = await storeMod.addAppToSteamWishlist(500);
  assert.equal(okAdd.synced, true);
  assert.equal(okAdd.method, "web_session_verified");

  // Account switch invalidates detectCountryCode cache immediately
  assert.equal(await storeMod.detectCountryCode(), "US");
  accountId = "76561198000000002";
  ipCountry = "NZ";
  assert.equal(await storeMod.detectCountryCode(), "NZ");

  // interestStateCache expires via clearSteamClientCaches
  const beforeClear = verifyCalls;
  await storeMod.fetchSteamUserGameInterestState(500);
  assert.equal(verifyCalls, beforeClear + 1);
  await storeMod.fetchSteamUserGameInterestState(500);
  assert.equal(verifyCalls, beforeClear + 1);
  storeMod.clearSteamClientCaches();
  await storeMod.fetchSteamUserGameInterestState(500);
  assert.equal(verifyCalls, beforeClear + 2);
});

test("late wishlist and ignore mutations after an account switch do not corrupt the new account", async (t) => {
  const origDynamicStore = window.dynamicStore;
  const origSteamClient = globalThis.SteamClient;
  const origFetch = globalThis.fetch;
  t.after(() => {
    window.dynamicStore = origDynamicStore;
    globalThis.SteamClient = origSteamClient;
    globalThis.fetch = origFetch;
  });

  let accountId = "76561198000000001";
  const pendingSend = [];
  const pendingIgnore = [];
  const makeDyn = (wishlisted = [], ignored = []) => ({
    m_setWishlistedApps: new Set(wishlisted),
    m_setIgnoredApps: new Set(ignored),
    m_mapIgnoredApps: new Map(ignored.map((id) => [id, 0])),
    UpdateAppIgnore: () => {
      const deferred = Promise.withResolvers();
      pendingIgnore.push(deferred);
      return deferred.promise;
    },
  });

  const storeMod = load("steamClient.ts", {
    "@decky/ui": {
      findModule: () => null,
      findModuleExport: () => null,
      Navigation: {},
    },
    "./steamTransport": {
      detectCurrentSteamId: () => accountId,
      resolveServiceTransport: () => ({
        SendMsg: () => {
          const deferred = Promise.withResolvers();
          pendingSend.push(deferred);
          return deferred.promise;
        },
      }),
      resolveProtoMsgClass: () => ({
        Init: () => ({
          Body: () => ({ set_appid() {} }),
          Serialize: () => new Uint8Array(),
        }),
      }),
      resolveProtoClassByName: () => ({}),
    },
    "./steamFamily": { getAppStoreObject: () => null, isOverviewSharedFromFamily: () => false, collectAppStoreOverviews: () => [] },
    "./steamProtobuf": {
      decodeSteamIgnoreListProtobuf: () => [],
      decodeSteamInterestStateProtobuf: () => null,
      encodeSteamAppIdProtobuf: () => new Uint8Array(),
    },
    "./utils": utils,
  });

  // 1. Add completes after switching from A -> B: B's wishlist & cache stay clean
  accountId = "76561198000000001";
  const dynA1 = makeDyn();
  const dynB1 = makeDyn();
  window.dynamicStore = dynA1;
  const addPromise = storeMod.addAppToSteamWishlist(101);
  assert.equal(pendingSend.length, 1);
  accountId = "76561198000000002";
  window.dynamicStore = dynB1;
  pendingSend.pop().resolve({ GetEResult: () => 1, BSuccess: () => true });
  const addRes = await addPromise;
  assert.equal(addRes.synced, false);
  assert.equal(addRes.method, "account_changed");
  assert.equal(dynB1.m_setWishlistedApps.has(101), false);
  assert.deepEqual(storeMod.readClientWishlistAppIds(), []);

  // 2. Remove completes after switching from B -> C: C's wishlisted app stays intact
  const dynC1 = makeDyn([202]);
  const removePromise = storeMod.removeAppFromSteamWishlist(202);
  assert.equal(pendingSend.length, 1);
  accountId = "76561198000000003";
  window.dynamicStore = dynC1;
  pendingSend.pop().resolve({ GetEResult: () => 1, BSuccess: () => true });
  const removeRes = await removePromise;
  assert.equal(removeRes.synced, false);
  assert.equal(removeRes.method, "account_changed");
  assert.equal(dynC1.m_setWishlistedApps.has(202), true);
  assert.deepEqual(storeMod.readClientWishlistAppIds(), [202]);

  // 3. Ignore completes after switching from C -> D: D's ignore list stays clean
  const dynD1 = makeDyn();
  const ignorePromise = storeMod.ignoreAppInSteamClient(303, "not_interested");
  assert.equal(pendingIgnore.length, 1);
  accountId = "76561198000000004";
  window.dynamicStore = dynD1;
  pendingIgnore.pop().resolve({ success: 1 });
  const ignoreRes = await ignorePromise;
  assert.equal(ignoreRes.synced, false);
  assert.equal(ignoreRes.method, "account_changed");
  assert.equal(dynD1.m_setIgnoredApps.has(303), false);
  assert.equal(storeMod.readClientExcludedAppIds().includes(303), false);

  // 4. Unignore completes after switching from D -> E: E's ignored app stays intact
  const dynE1 = makeDyn([], [404]);
  const unignorePromise = storeMod.unignoreAppInSteamClient(404);
  assert.equal(pendingIgnore.length, 1);
  accountId = "76561198000000005";
  window.dynamicStore = dynE1;
  pendingIgnore.pop().resolve({ success: 1 });
  const unignoreRes = await unignorePromise;
  assert.equal(unignoreRes.synced, false);
  assert.equal(unignoreRes.method, "account_changed");
  assert.equal(dynE1.m_setIgnoredApps.has(404), true);
  assert.equal(storeMod.readClientExcludedAppIds().includes(404), true);
});

test("wishlist mutations abort before sending RPC when account switches during transport.MakeReady", async (t) => {
  const origDynamicStore = window.dynamicStore;
  t.after(() => { window.dynamicStore = origDynamicStore; });

  let accountId = "76561198000000001";
  const makeReadyQueue = [];
  let sendCalls = 0;
  let svcCalls = 0;

  const storeMod = load("steamClient.ts", {
    "@decky/ui": {
      findModule: () => null,
      findModuleExport: (pred) => {
        const svc = {
          AddToWishlist: async () => { svcCalls += 1; return { BSuccess: () => true }; },
          RemoveFromWishlist: async () => { svcCalls += 1; return { BSuccess: () => true }; },
        };
        return pred(svc) ? svc : null;
      },
      Navigation: {},
    },
    "./steamTransport": {
      detectCurrentSteamId: () => accountId,
      resolveServiceTransport: () => ({
        MakeReady: () => {
          const deferred = Promise.withResolvers();
          makeReadyQueue.push(deferred);
          return deferred.promise;
        },
        SendMsg: async () => {
          sendCalls += 1;
          return { BSuccess: () => true };
        },
      }),
      resolveProtoMsgClass: () => ({
        Init: () => ({ Body: () => ({ set_appid() {} }) }),
      }),
      resolveProtoClassByName: () => ({}),
    },
    "./steamFamily": { getAppStoreObject: () => null, isOverviewSharedFromFamily: () => false, collectAppStoreOverviews: () => [] },
    "./steamProtobuf": {
      decodeSteamIgnoreListProtobuf: () => [],
      decodeSteamInterestStateProtobuf: () => null,
      encodeSteamAppIdProtobuf: () => new Uint8Array(),
    },
    "./utils": utils,
  });

  window.dynamicStore = { m_setWishlistedApps: new Set([502]) };

  const addPromise = storeMod.addAppToSteamWishlist(501);
  assert.equal(makeReadyQueue.length, 1);
  accountId = "76561198000000002";
  makeReadyQueue.pop().resolve();
  const addRes = await addPromise;
  assert.equal(addRes.synced, false);
  assert.equal(addRes.method, "account_changed");
  assert.equal(sendCalls, 0);
  assert.equal(svcCalls, 0);

  const removePromise = storeMod.removeAppFromSteamWishlist(502);
  assert.equal(makeReadyQueue.length, 1);
  accountId = "76561198000000003";
  makeReadyQueue.pop().resolve();
  const removeRes = await removePromise;
  assert.equal(removeRes.synced, false);
  assert.equal(removeRes.method, "account_changed");
  assert.equal(sendCalls, 0);
  assert.equal(svcCalls, 0);
});

test("clearSteamClientCaches invalidates in-flight Steam reads without aborting same-account mutations", async (t) => {
  const origDynamicStore = window.dynamicStore;
  const origSteamClient = globalThis.SteamClient;
  t.after(() => {
    window.dynamicStore = origDynamicStore;
    globalThis.SteamClient = origSteamClient;
  });

  const accountId = "76561198000000001";
  const pendingSend = [];
  const pendingCountry = [];
  globalThis.SteamClient = {
    User: {
      GetIPCountry: () => {
        const deferred = Promise.withResolvers();
        pendingCountry.push(deferred);
        return deferred.promise;
      },
    },
  };
  window.dynamicStore = { m_setWishlistedApps: new Set(), m_setIgnoredApps: new Set(), m_mapIgnoredApps: new Map() };

  const storeMod = load("steamClient.ts", {
    "@decky/ui": { findModule: () => null, findModuleExport: () => null, Navigation: {} },
    "./steamTransport": {
      detectCurrentSteamId: () => accountId,
      resolveServiceTransport: () => ({
        SendMsg: (method) => {
          const deferred = Promise.withResolvers();
          pendingSend.push({ method, deferred });
          return deferred.promise;
        },
      }),
      resolveProtoMsgClass: () => ({
        Init: () => ({ Body: () => ({ set_appid() {} }) }),
      }),
      resolveProtoClassByName: () => null,
    },
    "./steamFamily": { getAppStoreObject: () => null, isOverviewSharedFromFamily: () => false, collectAppStoreOverviews: () => [] },
    "./steamProtobuf": {
      decodeSteamIgnoreListProtobuf: () => [],
      decodeSteamInterestStateProtobuf: () => null,
      encodeSteamAppIdProtobuf: () => new Uint8Array(),
    },
    "./utils": utils,
  });

  // 1. Stale ignore-list response completing after clearSteamClientCaches() cannot overwrite fresh cache
  const ignoreR1 = storeMod.fetchSteamIgnoredAppIds();
  assert.equal(pendingSend.length, 1);
  storeMod.clearSteamClientCaches();
  const ignoreR2 = storeMod.fetchSteamIgnoredAppIds(true);
  assert.equal(pendingSend.length, 2);
  pendingSend[1].deferred.resolve({
    BSuccess: () => true,
    Body: () => ({ ignore_list: () => [{ appid: () => 999 }] }),
  });
  assert.deepEqual(await ignoreR2, [999]);
  pendingSend[0].deferred.resolve({
    BSuccess: () => true,
    Body: () => ({ ignore_list: () => [{ appid: () => 111 }] }),
  });
  await ignoreR1;
  assert.deepEqual(await storeMod.fetchSteamIgnoredAppIds(false), [999]);
  assert.equal(pendingSend.length, 2);

  // 2. Stale interest state response completing after clearSteamClientCaches() cannot overwrite fresh entry
  pendingSend.length = 0;
  const interestR1 = storeMod.fetchSteamUserGameInterestState(42);
  storeMod.clearSteamClientCaches();
  const interestR2 = storeMod.fetchSteamUserGameInterestState(42);
  assert.equal(pendingSend.length, 2);
  pendingSend[1].deferred.resolve({
    BSuccess: () => true,
    Body: () => ({ owned: () => false, wishlist: () => true, ignored: () => false, temporarily_owned: () => false }),
  });
  assert.equal((await interestR2)?.wishlist, true);
  pendingSend[0].deferred.resolve({
    BSuccess: () => true,
    Body: () => ({ owned: () => false, wishlist: () => false, ignored: () => false, temporarily_owned: () => false }),
  });
  await interestR1;
  assert.equal((await storeMod.fetchSteamUserGameInterestState(42))?.wishlist, true);
  assert.equal(pendingSend.length, 2);

  // 3. Stale country response completing after clearSteamClientCaches() cannot overwrite fresh country
  const countryR1 = storeMod.detectCountryCode();
  storeMod.clearSteamClientCaches();
  const countryR2 = storeMod.detectCountryCode();
  assert.equal(pendingCountry.length, 2);
  pendingCountry[1].resolve("GB");
  assert.equal(await countryR2, "GB");
  pendingCountry[0].resolve("US");
  await countryR1;
  assert.equal(await storeMod.detectCountryCode(), "GB");
  assert.equal(pendingCountry.length, 2);

  // 4. clearSteamClientCaches() does not falsely abort an in-flight wishlist mutation on the same account
  pendingSend.length = 0;
  const addPromise = storeMod.addAppToSteamWishlist(701);
  assert.equal(pendingSend.length, 1);
  storeMod.clearSteamClientCaches();
  pendingSend[0].deferred.resolve({ BSuccess: () => true, GetEResult: () => 1 });
  const addRes = await addPromise;
  assert.equal(addRes.synced, true);
});

test("wishlist refresh removes personal purchases even with stale Steam IDs and keeps borrowed or unconfirmed games", async t => {
  const original = window.dynamicStore;
  t.after(() => { window.dynamicStore = original; });
  let account = "76561198000000001";
  const other = "76561198000000002";
  const items = [1, 2, 3, 4, 5, 6, 7].map(appId => ({ appId }));
  const library = {
    2: { BIsOwned: () => true, BIsBorrowed: () => false, owner_account_id: 0 },
    3: { BIsOwned: () => true, BIsBorrowed: () => true, owner_account_id: 12 },
    4: { installed: true },
    5: { BIsOwnedByCurrentUser: () => true },
    6: { BIsOwned: () => true, owner_account_id: 42 },
  };
  const staleIds = items.map(g => g.appId);
  window.dynamicStore = { ReadData: () => ({ setOwnedApps: new Set([1, 3]), setWishlist: new Set(staleIds) }) };
  const modules = { "./steamTransport": { detectCurrentSteamId: () => account } };
  modules["./steamFamily"] = { ...load("steamFamily.ts", modules),
    getAppStoreObject: () => ({ GetAppOverviewByAppID: id => library[id] }) };
  modules["./steamClient"] = load("steamClient.ts", modules);
  const response = { status: "ok", steamId: account, source: "merged", totalCount: 7, items };
  modules["@decky/api"] = { call: async (method, ...args) => {
    assert.equal(method, "get_wishlist");
    assert.deepEqual(args, [account, "US", staleIds, true]);
    return response;
  } };
  const { requestWishlist } = load("wishlistRequest.ts", modules);
  const { readClientWishlistAppIds, withoutPurchasedGames } = modules["./steamClient"];
  const refresh = () => requestWishlist(account, "US", readClientWishlistAppIds(), true);
  const result = await refresh();
  assert.deepEqual(result.items.map(g => g.appId), [3, 4, 6, 7]);
  assert.equal(result.totalCount, 4);
  assert.equal(items.length, 7);
  library[7] = { BIsOwned: () => true };
  assert.deepEqual(withoutPurchasedGames(result.items, account).map(g => g.appId), [3, 4, 6]);
  response.steamId = other;
  assert.equal(await refresh(), response);
  const originalAccount = account;
  account = other;
  assert.equal(withoutPurchasedGames(items, originalAccount), items);
});

test("ignore and unignore share confirmation rules and only report a sync Steam accepted", async t => {
  const original = { store: window.dynamicStore, client: globalThis.SteamClient, fetch: globalThis.fetch, warn: console.warn };
  t.after(() => {
    window.dynamicStore = original.store;
    globalThis.SteamClient = original.client;
    globalThis.fetch = original.fetch;
    console.warn = original.warn;
  });
  console.warn = () => {};
  let reply, interest;
  const sent = [];
  globalThis.SteamClient = { URL: { GetWebSessionID: async () => "session" } };
  globalThis.fetch = async (_, { body }) => {
    sent.push(body.get("remove"));
    return { ok: true, json: async () => reply };
  };
  for (const [name, ignored] of [["ignoreAppInSteamClient", true], ["unignoreAppInSteamClient", false]]) {
    const store = load("steamClient.ts", {
      "@decky/ui": { findModule: () => null, findModuleExport: () => null },
      "./steamTransport": {
        detectCurrentSteamId: () => "76561198000000001",
        resolveServiceTransport: () => ({ SendMsg: async () => interest === null ? { GetEResult: () => 2 } : {
          GetEResult: () => 1, Body: () => ({ ignored: () => interest }),
        } }),
        resolveProtoMsgClass: () => ({ Init: () => ({}) }),
        resolveProtoClassByName: () => null,
      },
    });
    window.dynamicStore = { m_setIgnoredApps: new Set(ignored ? [] : [9]) };
    for (const [answer, state, method] of [
      [{ success: false }, null, "none"],
      [{}, null, "none"],
      [{}, !ignored, "none"],
      [{}, ignored, "web_session_verified"],
      [{ success: true }, null, "web_session"],
    ]) {
      reply = answer;
      interest = state;
      const result = await store[name](9);
      assert.equal(result.method, method, name);
      assert.equal(result.synced, method !== "none");
    }
    assert.equal(window.dynamicStore.m_setIgnoredApps.has(9), ignored);
    assert.deepEqual(new Set(sent.splice(0)), new Set([ignored ? "0" : "1"]));
  }
});

test("service status explains failures, recoveries and missing Steam parts", t => {
  const original = window.dynamicStore;
  t.after(() => { window.dynamicStore = original; });
  window.dynamicStore = {};
  const modules = {
    "@decky/ui": { findModule: () => null, findModuleExport: () => null },
    "./steamTransport": {
      detectCurrentSteamId: () => "", resolveServiceTransport: () => null, resolveProtoMsgClass: () => class {},
    },
    "./steamFamily": { getAppStoreObject: () => ({}) },
  };
  modules["./steamClient"] = load("steamClient.ts", modules);
  assert.deepEqual(modules["./steamClient"].findMissingSteamParts(), ["account connection"]);
  const { ServiceStatus, describeService } = load("ServiceStatus.tsx", modules);
  assert.ok(ServiceStatus({ onRefresh() {} }));
  const now = Date.now() / 1000;
  const service = { status: "error", lastSuccessAt: null, lastErrorAt: now, lastError: "HTTP 500" };
  assert.equal(describeService(service).label, "Lookup failed");
  assert.match(describeService(service).detail, /^HTTP 500 .*Hasn’t worked/);
  assert.match(describeService({ ...service, lastSuccessAt: now }).detail, /Last worked/);
  const recovered = describeService({ ...service, status: "ok", lastSuccessAt: now });
  assert.match(recovered.label, /^Working/);
  assert.match(recovered.detail, /^Last problem: HTTP 500/);
  assert.equal(describeService({ ...service, status: "unused", lastErrorAt: null }).label, "Not contacted yet");
});
