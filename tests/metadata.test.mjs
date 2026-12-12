import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import * as ui from "../src/uiStateCache.ts";
import * as utils from "../src/utils.ts";

// Exercise the actual page effects with React, without mounting Decky's native UI.
globalThis.window = { HTMLIFrameElement: class {} };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const defaults = structuredClone(ui.uiStateCache);
const compiled = new Map();
function load(file, modules) {
  if (!compiled.has(file)) {
    const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    });
    compiled.set(file, new Function("exports", "require", outputText));
  }
  const exports = {};
  const stub = new Proxy({}, { get: () => "div" });
  compiled.get(file)(exports, (key) => modules[key] ?? stub);
  return exports;
}

async function mount(t, { tab = "wishlist", ready = false, length = "any", stale = false, count = 30 } = {}) {
  const cache = ui.uiStateCache;
  Object.assign(cache, structuredClone(defaults));
  const discover = tab === "discover";
  if (!discover) cache.activeTab = tab;
  cache.filters.lengthFilter = length;
  const settings = {
    country: "AUTO", itadApiKey: "example", itadShops: [], itadDrmFilter: "all",
    autoFetchHltb: true, hltbDisplay: "main", cardsPerRow: 3, defaultSort: "priority",
  };
  const family = { inFamily: false, copiesByAppId: {} };
  const games = Array.from({ length: count }, (_, i) => ({
    appId: i + 1, name: "Game " + (i + 1), priority: i + 1, isComingSoon: false,
    discountPct: 0, developers: [], reviewPercent: null, itad: null, deckCategory: 0,
    hltb: ready ? { status: "ok", mainHours: 12, stale } : null,
    metacriticLoaded: ready, metacriticScore: ready ? 80 : null,
  }));
  const pending = [];
  const checked = [];
  const modules = {
    react: React,
    "./utils": utils,
    "./DeckCompatIcon": { DeckCompatIcon: "span", getControllerSupportLabel: () => null },
    "./uiStateCache": ui,
    "./steamClient": {
      detectCurrentSteamId: () => "",
      detectCountryCode: async () => "US",
      readClientWishlistAppIds: () => games.map((g) => g.appId),
      readClientFamilyLibrary: () => family,
      fetchSteamFamilyLibrary: async () => family,
      fetchSteamIgnoredAppIds: async () => [],
      readClientExcludedAppIds: () => [],
      createClientExclusionChecker: () => () => false,
      fetchAppFamilyCopyCount: async () => 0,
      fetchSteamUserGameInterestState: async (id) => {
        checked.push(id);
        return { ignored: id === 27 };
      },
    },
    "@decky/api": {
      call: async (method, ...args) => {
        if (method === "get_settings") return settings;
        if (method === "get_wishlist" || method === "get_hot_deals") {
          return { status: "ok", items: games, country: "US", hasMore: false, nextOffset: 30 };
        }
        const { promise, resolve, reject } = Promise.withResolvers();
        pending.push({ method, args, resolve, reject });
        return promise;
      },
    },
  };
  modules["./metadata"] = load("metadata.ts", modules);
  modules["./HotDealsTab"] = load("HotDealsTab.tsx", modules);
  const { HotDealsTab } = modules["./HotDealsTab"];
  const { WishlistPage } = load("WishlistPage.tsx", modules);
  const { GameDetailModal } = load("GameDetailModal.tsx", modules);
  const props = {
    settings, filters: cache.filters, sortMode: "hot", wishlistAppIds: [], country: "US",
    cardsPerRow: 3, hltbDisplay: "main", refreshNonce: 0, includeFamilyGames: false,
    familyLibrary: family, scrollContainerRef: { current: null },
  };
  const root = createRoot({
    nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} },
  });
  let mounted = true;
  const unmount = async () => {
    if (mounted) await act(async () => root.unmount());
    mounted = false;
  };
  t.after(unmount);
  function Page() {
    if (discover) HotDealsTab(props);
    else WishlistPage();
    return null;
  }
  const render = (modal = null) => act(async () => root.render(
    React.createElement(React.Fragment, null, React.createElement(Page), modal)
  ));
  await render();

  async function finish(source, fail = false) {
    const index = pending.findIndex((req) => req.method === "fetch_" + source + "_batch");
    assert.notEqual(index, -1, source + " should have a pending request");
    const [request] = pending.splice(index, 1);
    const ids = request.args[0].map((g) => g.appId ?? g);
    const entry = source === "hltb" ? { status: "ok", mainHours: 5 } : { loaded: true, score: 95 };
    await act(async () => {
      if (fail) request.reject(new Error("offline"));
      else request.resolve({ results: Object.fromEntries(ids.map((id) => [id, entry])) });
    });
    return ids.length;
  }
  return {
    pending, checked, finish, games, render, props, GameDetailModal, unmount,
    items: () => discover ? cache.hotDealsItems : cache.games,
  };
}

for (const first of ["hltb", "metacritic"]) {
  test("keeps both metadata sources when " + first + " resolves first", async (t) => {
    const view = await mount(t);
    for (const source of [first, first === "hltb" ? "metacritic" : "hltb"]) {
      assert.equal(await view.finish(source) + await view.finish(source), 30);
    }
    assert.equal(view.pending.length, 0);
    assert.equal(view.items().filter((g) => g.hltb?.mainHours === 5 && g.metacriticScore === 95).length, 30);
  });
}

test("Discover verifies every displayed card even if the first batches exclude nothing", async (t) => {
  const view = await mount(t, { tab: "discover", ready: true });
  assert.equal(new Set(view.checked).size, 30);
  assert.equal(view.items().length, 29);
  assert.ok(!view.items().some((g) => g.appId === 27));
  assert.equal(view.pending.length, 0);
});

for (const tab of ["hot_deals", "calendar"]) {
  test("skips hidden wishlist enrichment on " + tab, async (t) => {
    const view = await mount(t, { tab });
    assert.equal(view.pending.length, 0);
  });
}

test("a length filter scans beyond the empty result set and refreshes stale times", async (t) => {
  const view = await mount(t, { ready: true, stale: true, length: "short" });
  assert.equal(view.items()[0].hltb.mainHours, 12);
  await view.finish("hltb");
  await view.finish("hltb");
  assert.equal(view.items().filter((g) => g.hltb.mainHours === 5).length, 30);
  assert.equal(view.pending.length, 0);
});

test("failed metadata batches advance without a retry loop", async (t) => {
  const view = await mount(t);
  await view.finish("hltb", true);
  await view.finish("hltb");
  assert.equal(view.items().filter((g) => g.hltb).length, 15);
  assert.deepEqual(view.pending.map((r) => r.method), ["fetch_metacritic_batch"]);
});

test("Discover ignores late responses after a refresh replaces the list", async (t) => {
  const view = await mount(t, { tab: "discover" });
  view.games.splice(0, view.games.length, {
    ...view.games[0], hltb: { status: "ok", mainHours: 12 },
    metacriticLoaded: true, metacriticScore: 82,
  });
  view.props.refreshNonce++;
  await view.render();
  await view.finish("hltb");
  await view.finish("metacritic");
  assert.equal(view.items().length, 1);
  assert.equal(view.items()[0].hltb.mainHours, 12);
  assert.equal(view.items()[0].metacriticScore, 82);
  assert.equal(view.pending.length, 0);
});

test("only one extra row is prefetched on idle and pending callbacks cancel on unmount", async (t) => {
  const idle = new Set();
  window.requestIdleCallback = (fn) => { idle.add(fn); return fn; };
  window.cancelIdleCallback = (fn) => idle.delete(fn);
  t.after(() => {
    delete window.requestIdleCallback;
    delete window.cancelIdleCallback;
  });
  const view = await mount(t, { count: 60 });
  for (const source of ["hltb", "metacritic"]) {
    await view.finish(source);
    await view.finish(source);
  }
  assert.equal(view.pending.length, 0);
  assert.equal(idle.size, 2);
  await act(async () => {
    const [start] = idle;
    idle.delete(start);
    start();
  });
  const [prefetch] = view.pending;
  assert.deepEqual(prefetch.args[0].map((g) => g.appId ?? g), [31, 32, 33]);
  assert.equal(idle.size, 1);
  await view.unmount();
  assert.equal(idle.size, 0);
});

test("modal joins pending lookups and receives metadata before store prices", async (t) => {
  const view = await mount(t);
  const received = [];
  const modalProps = {
    game: view.games[0], country: "US",
    onHltbLoaded: (id, data) => received.push(data.mainHours),
    onMetacriticLoaded: (id, data) => received.push(data.score),
  };
  function Modal() {
    view.GameDetailModal(modalProps);
    return null;
  }
  await view.render(React.createElement(Modal));
  assert.equal(view.pending.length, 3);
  const price = view.pending.find((req) => req.method === "get_game_deals");
  assert.equal(price.args[3], false);
  await view.finish("metacritic");
  await view.finish("hltb");
  assert.deepEqual(received, [95, 5]);
  await act(async () => price.resolve({ deals: [], itadConfigured: true }));
});
