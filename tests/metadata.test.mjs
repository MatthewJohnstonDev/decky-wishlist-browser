import * as discovery from "../src/discovery.ts";
import { horizontalTarget, isInDetailTabs, verticalTarget, revealControl, scrollLongControl } from "../src/detailNavigation.ts";
import { browserDownOrRight } from "../src/browserNavigation.ts";
import * as types from "../src/types.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import * as priceHistory from "../src/priceHistory.ts";
import * as collections from "../src/collections.ts";
import * as ui from "../src/uiStateCache.ts";
import * as utils from "../src/utils.ts";

// Exercise the actual page effects with React, without mounting Decky's native UI.
globalThis.window = { HTMLIFrameElement: class {}, setTimeout, clearTimeout };
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const defaults = structuredClone(ui.uiStateCache);
const compiled = new Map();
const detailCache = load("detailCache.ts", { react: React });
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
  compiled.get(file)(exports, (key) => modules[key] ?? (key === "./types" ? types :
    key === "./detailCache" ? detailCache : stub));
  return exports;
}

async function mount(t, {
  tab = "wishlist", ready = false, length = "any", stale = false, library = [], count = 30,
  showMc = false, autoFetchHltb = true, order = "default", hasMore = false, failAppend = false,
  failIgnore = false, initialCache = {}, discoverProps = {},
} = {}) {
  const cache = ui.uiStateCache;
  Object.assign(cache, structuredClone(defaults), initialCache);
  const discover = tab === "discover";
  if (!discover) cache.activeTab = tab;
  cache.filters.lengthFilter = length;
  const settings = {
    country: "AUTO", itadApiKey: "example", itadShops: [], itadDrmFilter: "all",
    autoFetchHltb, hltbDisplay: "main", cardsPerRow: 3, defaultSort: "priority",
    cardView: {
      layout: "grid",
      fields: showMc ? [...types.DEFAULT_VIEW.fields, "metacritic"] : [...types.DEFAULT_VIEW.fields],
    },
  };
  const family = { inFamily: false, copiesByAppId: {} };
  const games = Array.from({ length: count }, (_, i) => ({
    appId: i + 1, name: "Game " + (i + 1), priority: i + 1, isComingSoon: false,
    discountPct: 0, developers: [], reviewPercent: null, itad: null, deckCategory: 0,
    hltb: ready ? { status: "ok", mainHours: 12, stale } : null,
    metacriticLoaded: ready, metacriticScore: ready ? 80 : null,
  }));
  const feedCalls = [];
  const pending = [];
  const checked = [];
  let lastModal;
  const modules = {
    react: React,
    "./utils": utils,
    "./gamepadFocus": { focusGamepadElement() {} },
    "./DeckCompatIcon": { DeckCompatIcon: "span", getControllerSupportLabel: () => null },
    "./uiStateCache": ui,
    "./collections": collections,
    "./discovery": discovery,
    "./steamFamily": { getAppStoreObject: () => library, collectAppStoreOverviews: store => store },
    "./steamClient": {
      clearSteamClientCaches: () => {},
      detectCurrentSteamId: () => library.length ? "account" : "",
      detectCountryCode: async () => "US",
      readClientWishlistAppIds: () => games.map((g) => g.appId),
      readClientFamilyLibrary: () => family,
      fetchSteamFamilyLibrary: async () => family,
      fetchSteamIgnoredAppIds: async () => [],
      ignoreAppInSteamClient: async () => ({ synced: !failIgnore, debug: failIgnore ? "offline" : undefined }),
      readClientExcludedAppIds: () => [],
      libraryTitles: () => [],
      createClientExclusionChecker: () => () => false,
      fetchAppFamilyCopyCount: async () => 0,
      fetchSteamUserGameInterestState: async (id) => {
        checked.push(id);
        return { ignored: id === 27 };
      },
    },
    "@decky/api": {
      toaster: { toast() {} },
      call: async (method, ...args) => {
        if (method === "get_hot_deals") {
          feedCalls.push(args);
          if (failAppend && args[3] > 0) return { status: "error", message: "Backend unavailable", items: [] };
        }
        if (method === "ignore_app") return { ok: !failIgnore };
        if (method === "get_settings") return settings;
        if (method === "get_wishlist" || method === "get_hot_deals") {
          return { status: "ok", items: games, country: "US", hasMore, nextOffset: games.length };
        }
        const { promise, resolve, reject } = Promise.withResolvers();
        pending.push({ method, args, resolve, reject });
        return promise;
      },
    },
  };
  modules["@decky/ui"] = new Proxy({ GamepadButton: { BUMPER_LEFT: 5, BUMPER_RIGHT: 6, TRIGGER_LEFT: 7, TRIGGER_RIGHT: 8 }, showModal: element => lastModal = element }, {
    get: (target, key) => target[key] ?? "div",
  });
  modules["./heroic"] = load("heroic.ts", modules);
  modules["./ViewModal"] = load("ViewModal.tsx", modules);
  modules["./metadata"] = load("metadata.ts", modules);
  modules["./HotDealsTab"] = load("HotDealsTab.tsx", modules);
  const { HotDealsTab } = modules["./HotDealsTab"];
  modules["./PriceInsights"] = load("PriceInsights.tsx", { ...modules, "./priceHistory": priceHistory });
  modules["./GameReviews"] = load("GameReviews.tsx", modules);
  modules["./detailArt"] = load("detailArt.ts", modules);
  modules["./detailNavigation"] = { horizontalTarget, isInDetailTabs, verticalTarget, revealControl, scrollLongControl };
  modules["./GameDetailsPage"] = load("GameDetailsPage.tsx", modules);
  const { GameDetailsPage } = modules["./GameDetailsPage"];
  modules["./BrowserToolbar"] = load("BrowserToolbar.tsx", modules);
  modules["./useWishlistData"] = load("useWishlistData.ts", modules);
  modules["./changes"] = load("changes.ts", { "./utils.ts": utils });
  modules["./ChangeLog"] = { ChangeLog: "div", useJournal: () => ({ unseen: 0 }) };
  const { WishlistPage } = load("WishlistPage.tsx", modules);
  const props = {
    settings, filters: cache.filters, sortMode: "hot", order, wishlistAppIds: [], country: "US",
    cardsPerRow: 3, hltbDisplay: "main", refreshNonce: 0, includeFamilyGames: false,
    familyLibrary: family, scrollContainerRef: { current: null },
    ...discoverProps,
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
  let page;
  function Page() {
    if (discover) page = HotDealsTab(props);
    else page = WishlistPage();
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
    feedCalls, get page() { return page; }, get modal() { return lastModal; }, pending, checked, finish, games, render, props, GameDetailsPage, unmount,
    items: () => discover ? cache.hotDealsItems : cache.games,
  };
}

test("Y opens Settings from the browser and bumper hints flank the three tabs", async (t) => {
  const { page } = await mount(t, { ready: true });
  const children = (node) => React.Children.toArray(node.props.children).filter(React.isValidElement);
  const browser = children(page).find(node => node.props.onOptionsButton);
  assert.equal(browser.props.onOptionsActionDescription.props.children, "Settings");
  assert.equal(browser.props.onOptionsButton().type.name, "ViewModal");
  const toolbar = children(browser).find(node => node.type.name === "BrowserToolbar");
  const bar = children(toolbar.type(toolbar.props)).find(node => node.props.className === "dwb-tab-bar");
  const tabs = children(children(bar)[0]);
  assert.deepEqual(tabs.map(node => node.props.onActivate ? "tab" : node.props.children),
    ["LB", "tab", "tab", "tab", "RB"]);
});

for (const first of ["hltb", "metacritic"]) {
  test("keeps both metadata sources when " + first + " resolves first", async (t) => {
    const view = await mount(t, { showMc: true });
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
  const view = await mount(t, { showMc: true });
  await view.finish("hltb", true);
  await view.finish("hltb");
  assert.equal(view.items().filter((g) => g.hltb).length, 15);
  assert.deepEqual(view.pending.map((r) => r.method), ["fetch_metacritic_batch"]);
});

test("transient HLTB failures retry twice per game and reset when Discover refreshes", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = await mount(t, { tab: "discover", count: 1 });
  const fail = async (retryAfter) => {
    const request = view.pending.shift();
    assert.equal(request?.method, "fetch_hltb_batch");
    await act(async () => request.resolve({ results: {
      1: { status: "error", transient: true, retryAfter },
    } }));
    assert.equal(view.pending.length, 0);
  };
  const tick = ms => act(async () => t.mock.timers.tick(ms));
  await fail(5);
  await tick(4999);
  assert.equal(view.pending.length, 0);
  await tick(1);
  await fail();
  await tick(120000);
  await fail();
  await tick(120000);
  assert.equal(view.pending.length, 0);

  view.props.refreshNonce++;
  await view.render();
  await fail();
  await tick(120000);
  assert.equal(await view.finish("hltb"), 1);
});

test("Discover ignores late responses after a refresh replaces the list", async (t) => {
  const view = await mount(t, { tab: "discover", showMc: true });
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
  const view = await mount(t, { count: 60, showMc: true });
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

test("details page joins pending lookups and receives metadata before store prices", async (t) => {
  const view = await mount(t);
  const received = [];
  const modalProps = {
    game: view.games[0], country: "US",
    onHltbLoaded: (id, data) => received.push(data.mainHours),
    onMetacriticLoaded: (id, data) => received.push(data.score),
  };
  function Modal() {
    view.GameDetailsPage(modalProps);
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

test("Menu and Y stay together in native footer rows and reset on blur", () => {
  for (const direction of ["row", "row-reverse"]) {
    const actions = { style: { order: "" } };
    const display = { style: { order: "" }, querySelector: () => ({}) };
    actions.parentElement = {
      children: [display, actions],
      ownerDocument: { defaultView: { getComputedStyle: () => ({
        display: "flex", flexDirection: direction, direction: "ltr",
      }) } },
    };
    let cleanup;
    const modules = {
      react: { ...React, useCallback: fn => fn, useRef: () => ({ current: actions }),
        useLayoutEffect: fn => { cleanup = fn(); } },
      "./utils": utils,
      "@decky/ui": { Focusable: "div" },
    };
    const { GameCard } = load("GameCard.tsx", modules);
    const hint = GameCard.type({ game: { name: "Game", priceCents: null, discountPct: 0 },
      view: { layout: "grid", fields: [] } }).props.onMenuActionDescription;
    assert.equal(hint.type().props.children, "Game actions");
    assert.deepEqual([actions.style.order, display.style.order],
      direction === "row" ? ["1", "2"] : ["-1", "-2"]);
    cleanup();
    assert.equal(actions.style.order, "");
    assert.equal(display.style.order, "");
  }
});

test("expiry badges keep ticking after a long pause even with an old page clock", async t => {
  const start = 1800000000;
  let now = start, tick, label, renders = 0;
  t.mock.method(Date, "now", () => now * 1000 + renders);
  t.mock.method(globalThis, "setInterval", fn => { tick = fn; return 1; });
  t.mock.method(globalThis, "clearInterval", () => { tick = undefined; });
  const { GameCard, setCountdownClockPaused } = load("GameCard.tsx", { react: React, "./utils": utils });
  const game = { appId: 1, name: "Sale", priceCents: 100, discountPct: 50, discountEndDate: start + 14400 };
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(async () => { await act(async () => root.unmount()); });
  function Probe() {
    const card = GameCard.type({ game, country: "US", nowEpochSec: start });
    const badge = card.props.children[0].props.children.find(child => child?.props?.expiry);
    label = badge.type.type(badge.props)?.props.children;
    renders++;
    return null;
  }
  await act(async () => root.render(React.createElement(Probe)));
  assert.equal(label, "Ends in 4h 0m");
  assert.equal(renders, 1);
  setCountdownClockPaused(true);
  assert.equal(tick, undefined);
  now += 7200;
  await act(async () => setCountdownClockPaused(false));
  assert.equal(label, "Ends in 2h 0m");
  now += 60;
  await act(async () => tick());
  assert.equal(label, "Ends in 1h 59m");
});

test("shared cards render the selected fields, preserve calendar dates and keep Steam Store in the menu without an X shortcut", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  let controls, modal;
  const modules = {
    react: React,
    "./utils": utils,
    "./DeckCompatIcon": { DeckCompatBadge: () => null },
    "react-icons/fa": { FaUsers: "span", FaSteam: "span", FaClock: "span" },
    "@decky/ui": {
      Focusable(props) { controls = props; return props.children; },
      showModal(element) { modal = element; },
    },
  };
  modules["./ViewModal"] = load("ViewModal.tsx", modules);
  const { GameCard } = load("GameCard.tsx", modules);
  const game = {
    appId: 123, name: "Example", priceCents: 1500, discountPct: 70, reviewPercent: 93,
    reviewCount: 300, familyCopies: 1, metacriticScore: 81, releaseText: "Spring 2027",
    itad: { current: { priceCents: 1000, regularCents: 2000, currency: "USD",
      shopName: "Fanatical", shopId: 6, cut: 50 } },
  };
  const calls = [];
  const props = {
    game, country: "US", hltbDisplay: "main",
    onOpenDetails: () => calls.push("details"),
    onOpenStore: () => calls.push("store"),
    onRemoveOrIgnore: () => calls.push("options"),
  };
  const render = (extra) => renderToStaticMarkup(React.createElement(GameCard, { ...props, ...extra }));
  assert.match(render({ game: { ...game, itad: null, discountEndDate: 4600 }, nowEpochSec: 1000 }),
    /Ends in 1h 0m/);
  const standard = render({});
  assert.match(render({ game: { ...game, ownedOn: ["Epic", "GOG"] } }), /Owned on Epic, GOG/);
  assert.match(render({ game: { ...game, otherEditions: ["Epic"] } }), /Other edition on Epic/);
  assert.match(standard, /Fanatical/);
  assert.match(standard, /50%/);
  assert.doesNotMatch(standard, /70%|MC 81/);
  assert.match(standard, /93%/);
  assert.equal(controls.onSecondaryButton, undefined);
  assert.equal(controls.onSecondaryActionDescription, undefined);
  assert.ok(React.isValidElement(controls.onMenuActionDescription));
  controls.onMenuButton();
  assert.ok(modal.props.actions.some(([label]) => label.startsWith("ITAD Waitlist")));
  modal.props.actions.find(([label]) => label === "Open Steam Store")[1]();
  assert.ok(modal.props.actions.some(([label]) => label.startsWith("Remove")));
  const reason = "Automation · Base Building · Like Factorio";
  assert.ok(render({ reason, onSimilar: () => {}, onDismiss: () => {} }).includes(reason));
  controls.onMenuButton();
  assert.equal(modal.props.reason, reason);
  assert.ok(modal.props.actions.some(([label]) => label === "Find similar games"));
  assert.ok(modal.props.actions.some(([label]) => label === "Hide from For You"));
  const longShop = "A very long third-party retailer name";
  for (const layout of ["grid", "list"]) {
    const markup = render({
      view: { layout, fields: [] },
      game: { ...game, itad: { current: { ...game.itad.current, shopName: longShop } } },
    });
    assert.ok(markup.includes('class="dwb-shop" title="' + longShop + '"'));
    assert.ok(markup.includes(longShop + "</span>"));
  }
  const compact = render({ view: { layout: "list", fields: [] }, calendar: "upcoming" });
  assert.match(controls.className, /dwb-list/);
  assert.match(compact, /Spring 2027/);
  assert.doesNotMatch(compact, /93%|In Family/);
  const custom = render({ view: { layout: "grid", fields: ["metacritic"] },
    onAdd: () => calls.push("add") });
  assert.match(custom, /MC 81/);
  assert.doesNotMatch(custom, /93%/);
  assert.equal(controls.onSecondaryButton, undefined);
  assert.equal(controls.onSecondaryActionDescription, undefined);
  assert.ok(React.isValidElement(controls.onMenuActionDescription));
  controls.onMenuButton();
  modal.props.actions.find(([label]) => label === "Open Steam Store")[1]();
  assert.deepEqual(calls, ["store", "store"]);
  modal.props.actions.find(([label]) => label === "Add to Wishlist")[1]();
  modal.props.actions.find(([label]) => label.startsWith("Ignore"))[1]();
  assert.deepEqual(calls, ["store", "store", "add", "options"]);
});

test("collection manager saves membership and restores a named selection after reopening", async (t) => {
  const { CollectionsModal } = load("CollectionsModal.tsx", {
    react: React, "./uiStateCache": ui, "./collections": collections, "./utils": utils,
  });
  const key = collections.storageKey("test-account");
  const store = new Map();
  window.localStorage = { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) };
  t.after(() => { delete window.localStorage; });
  const game = { appId: 42, name: "Example" };
  const selection = { mode: "wishlist", sort: "reviews",
    filters: { ...ui.createResetFilters(), deckPlayableOnly: true, searchQuery: "Example" } };
  let tree, applied;
  const root = createRoot({
    nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} },
  });
  t.after(() => act(async () => root.unmount()));
  function Manager({ target }) {
    tree = CollectionsModal({
      initial: collections.readOrganizer(key), current: selection, country: "GB", itad: true,
      games: [game], game: target, sortLabels: [],
      onApply: s => { applied = s; },
      onSave: next => window.localStorage.setItem(key, JSON.stringify(next)),
    });
    return null;
  }
  const open = (key, target) => act(async () =>
    root.render(React.createElement(Manager, { key, target })));
  function nodes(node) {
    return React.isValidElement(node) ? [node, ...React.Children.toArray(node.props.children).flatMap(nodes)] : [];
  }
  function text(node) {
    return React.isValidElement(node)
      ? React.Children.toArray(node.props.children).map(text).join("").trim() : String(node);
  }
  const click = label => act(async () => {
    const button = nodes(tree).find(n => n.props.onClick && text(n).startsWith(label));
    assert.ok(button, "Expected button " + label);
    button.props.onClick();
  });
  const typeName = value => act(async () => {
    nodes(tree).find(n => n.props.label === "Name").props.onChange({ target: { value } });
  });
  await open("card", game);
  await click("New collection");
  await typeName("Next");
  await click("Create and add game");
  assert.deepEqual(collections.readOrganizer(key).groups[0].appIds, [42]);
  await click("Next");
  assert.deepEqual(collections.readOrganizer(key).groups[0].appIds, []);
  await click("Next");
  await open("browser");
  await click("Next");
  selection.filters.collectionId = applied.filters.collectionId;
  assert.ok(selection.filters.collectionId);
  await click("Save current preset");
  await typeName("My preset");
  await click("Save");
  await open("reload");
  await click("My preset");
  assert.deepEqual(applied.filters, selection.filters);
  assert.equal(applied.sort, "reviews");
  await click("Edit");
  await click("Delete…");
  assert.equal(collections.readOrganizer(key).groups.length, 1);
  await click("Delete collection");
  assert.equal(collections.readOrganizer(key).groups.length, 0);
  assert.equal(collections.readOrganizer(key).presets[0].filters.collectionId, undefined);
  assert.equal(game.appId, 42);
});

test("price insights switches ranges and stores without repeating the history request", async (t) => {
  const now = Math.floor(Date.now() / 1000);
  const changes = [200, 10, 1].map((days, i) => ({
    time: now - days * 86400, currency: "GBP", shopId: i === 2 ? 6 : 61,
    shop: i === 2 ? "Shop" : "Steam", price: 1000 + i * 100, cut: 50,
  }));
  const calls = [];
  const { PriceInsights, usePriceHistory } = load("PriceInsights.tsx", {
    react: React, "./priceHistory": priceHistory, "./utils": utils,
    "@decky/ui": { Focusable: ({ children }) => children, DialogButton: "button" },
    "@decky/api": { call: async (...args) => { calls.push(args); return { changes }; } },
  });
  const root = createRoot({
    nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} },
  });
  t.after(() => act(async () => root.unmount()));
  const game = { name: "Example", priceCents: 1200, discountPct: 50, country: "GB", itad: null };
  let tree;
  function Insights() {
    const props = { game, id: "game-id", country: "GB" };
    tree = PriceInsights({ ...props, history: usePriceHistory(props) });
    return null;
  }
  function nodes(node) {
    return React.isValidElement(node) ? [node, ...React.Children.toArray(node.props.children).flatMap(nodes)] : [];
  }
  const chart = () => nodes(tree).find(n => n.props.data?.points);
  const click = label => act(async () => {
    const control = nodes(tree).find(n => n.props.onClick && React.Children.toArray(n.props.children).includes(label));
    assert.ok(control, label);
    control.props.onClick();
  });
  await act(async () => root.render(React.createElement(Insights)));
  assert.equal(chart().props.data.points.length, 3);
  await click("3M");
  assert.equal(chart().props.data.points.length, 2);
  await click("Other stores");
  assert.equal(chart().props.data.points[0].shopId, 6);
  await click("Steam");
  assert.equal(chart().props.data.points.length, 1);
  await click("All");
  assert.equal(chart().props.data.points.length, 2);
  assert.deepEqual(calls, [["get_price_history", "game-id", "GB"]]);
  const { renderToStaticMarkup } = await import("react-dom/server");
  const markup = renderToStaticMarkup(chart());
  assert.match(markup, /<svg/);
  assert.match(markup, /£11.00/);
});

test("Discover ignores scroll clamping while loading and saves scroll again once ready", async t => {
  const view = await mount(t, { ready: true });
  const cache = ui.uiStateCache;
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const scroll = scrollTop => nodes(view.page).find(n => n.props.onScroll).props.onScroll({ currentTarget: { scrollTop } });
  const switchTo = tab => act(async () => nodes(view.page).find(n => n.props.setActiveTab).props.setActiveTab(tab));
  scroll(1200);
  cache.hotDealsScrollTop = 780;
  await switchTo("hot_deals");
  scroll(0);
  await switchTo("wishlist");
  assert.equal(cache.scrollTop, 1200);
  assert.equal(cache.hotDealsScrollTop, 780);
  await switchTo("hot_deals");
  await act(async () => nodes(view.page).find(n => n.props.onSummaryChange).props.onSummaryChange({ loading: false }));
  scroll(950);
  assert.equal(cache.hotDealsScrollTop, 950);
});

test("Bumper entry to Discover does not restore a cached card over the tab", async t => {
  const view = await mount(t, { ready: true });
  ui.uiStateCache.hotDealsLastAppId = 2;
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const press = button => act(async () => nodes(view.page).find(n => n.props.onOptionsButton)
    .props.onButtonDown({ detail: { button }, stopPropagation() {}, preventDefault() {} }));
  for (const button of [6, 6, 5]) {
    await press(button);
    if (ui.uiStateCache.activeTab === "hot_deals") {
      assert.equal(nodes(view.page).find(n => n.props.restoreCardFocus !== undefined).props.restoreCardFocus, false);
    }
  }
  assert.equal(ui.uiStateCache.activeTab, "hot_deals");
});

test("Details gallery, on-screen bumpers and independent trailer preferences", async t => {
  const view = await mount(t, { ready: true, count: 8 });
  const saved = new Map();
  const previous = window.localStorage;
  window.localStorage = { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) };
  t.after(() => { window.localStorage = previous; });
  let tree;
  function Details() {
    tree = view.GameDetailsPage({ game: view.games[3], games: view.games, country: "US", returnSection: "Discover", returnTab: "For You" });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const find = key => nodes(tree).find(n => n.props[key] !== undefined).props;
  const click = label => act(async () => nodes(tree).find(n => n.props["aria-label"] === label).props.onClick());
  Object.assign(view.games[3], { reviewPercent: 95, reviewCount: 1234, metacriticLoaded: true, metacriticScore: 88 });
  Object.assign(view.games[3], { country: "GB", priceCents: 1599, itad: {
    current: { shopId: 6, shopName: "Fanatical", priceCents: 1050, currency: "GBP", url: "https://example.org/" },
  } });
  view.games[3].capsuleImage = "versioned-capsule.jpg";
  view.games[3].headerImage = "header.jpg";
  const heroes = () => nodes(tree).filter(n => n.props.className === "dwb-hero");
  await view.render(React.createElement(Details));
  const header = nodes(tree).find(n => n.props.className === "dwb-detail-info");
  for (const [label, price] of [["Steam Store", "£15.99"], ["Open Fanatical", "£10.50"]]) {
    const button = nodes(header).find(n => n.props["aria-label"] === label + " · " + price + (label === "Steam Store" ? "" : " · Cheapest"));
    assert.equal(nodes(button).find(n => n.type === "strong").props.children, price);
  }
  assert.equal(nodes(header).find(n => n.props.className === "dwb-best-store").props.onOKActionDescription, "Open Fanatical");
  const titleArea = nodes(header).find(n => n.props.className === "dwb-detail-nav");
  assert.equal(React.Children.only(titleArea.props.children).props.className, "dwb-strip");
  assert.deepEqual(nodes(tree).filter(n => n.props.className === "dwb-bumper").map(n => n.props.children), ["LT", "RT"]);
  assert.ok(!nodes(tree).some(n => n.props.children === "Game actions"));
  assert.equal(find("onMenuButton").onMenuActionDescription, "Game actions");
  assert.ok(!nodes(header).some(n => n.props.className === "dwb-return"));
  assert.equal(find("onCancelButton").onCancelActionDescription, "Back to Discover · For You");
  const facts = nodes(find("facts").facts);
  assert.equal(facts.find(n => n.type === "small").props.children[0], "1.2k");
  assert.ok(facts.some(n => n.type === "strong" && n.props.children === 88));
  assert.equal(heroes().length, 5);
  assert.equal(heroes()[0].props["data-edge"], "left");
  assert.equal(heroes().at(-1).props["data-edge"], "right");
  assert.equal(heroes()[2].props["aria-current"], true);
  const art = heroes()[2].props.children.props;
  assert.equal(art.src, "versioned-capsule.jpg");
  assert.match(heroes()[1].props.children.props.src, /apps\/3\/capsule_231x87\.jpg$/);
  const image = { src: art.src, getAttribute(key) { return this[key]; } };
  art.onError({ currentTarget: image });
  assert.equal(image.src, "header.jpg");
  await click("Game 6");
  await click("Game 7");
  assert.equal(find("onCancelButton").onCancelActionDescription, "Back to Discover · For You");
  assert.equal(heroes().at(-1).props["data-edge"], undefined);
  await click("Game 6");
  assert.equal(find("autoplay").game.appId, 6);
  assert.equal(find("autoplay").autoplay, true);
  assert.equal(find("sound").sound, true);
  await act(async () => find("sound").toggleSound());
  assert.equal(find("sound").sound, false);
  assert.equal(find("autoplay").autoplay, true);
  find("onMenuButton").onMenuButton();
  await act(async () => view.modal.props.actions.find(([label]) => label === "Turn off trailer autoplay")[1]());
  const overviewKey = nodes(tree).find(n => n.props.autoplay !== undefined).key;
  assert.equal(find("listing").tab, "All Deals");
  assert.deepEqual(nodes(tree).filter(n => n.props.className?.startsWith("dwb-detail-tab "))
    .map(n => n.props.children), ["All Deals"]);
  assert.deepEqual(nodes(tree).filter(n => n.props.className?.split(" ").includes("dwb-detail-tab"))
    .map(n => n.props.children), ["All Deals", "Price History", "Bundles", "Steam Reviews", "Metacritic"]);
  const selectTab = label => act(async () => nodes(tree).find(n => n.props.children === label && n.props.onActivate).props.onActivate());
  await selectTab("Price History");
  assert.equal(find("listing").tab, "Price History");
  assert.equal(nodes(tree).find(n => n.props.autoplay !== undefined).key, overviewKey);
  assert.equal(find("sound").sound, false);
  await selectTab("All Deals");
  assert.equal(find("listing").tab, "All Deals");
  await view.render(React.createElement(Details, { key: "reopen" }));
  assert.equal(find("autoplay").autoplay, false);
  assert.equal(find("sound").sound, false);
});

test("Details highlights Steam when cheaper and neither store for a tie or a missing price", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  let tree;
  function Details({ price }) {
    const game = { ...view.games[0], priceCents: price, country: "GB", itad: {
      current: { shopId: 6, shopName: "Fanatical", priceCents: 1200, currency: "GBP", url: "https://example.org/" },
    } };
    tree = view.GameDetailsPage({ game, country: "GB", returnSection: "Wishlist" });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  for (const price of [1000, 1200, null]) {
    await view.render(React.createElement(Details, { price, key: String(price) }));
    const buttons = nodes(nodes(tree).find(n => n.props.className === "dwb-detail-actions")).filter(n => n.props.onClick);
    assert.equal(buttons.length, 2);
    assert.deepEqual(buttons.filter(n => n.props.className === "dwb-best-store").map(n => n.props.onOKActionDescription),
      price === 1000 ? ["Open Steam Store"] : []);
  }
});

test("Details follows the supplied order, keeps the tab and returns the last game", async t => {
  const view = await mount(t, { ready: true, count: 3 });
  const previous = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => cb();
  t.after(() => { window.requestAnimationFrame = previous; });
  let tree, returned;
  const games = [view.games[2], view.games[0], { ...view.games[1], publishers: ["Publisher"], developers: ["Developer"], releaseText: "Coming soon" }];
  function Modal() {
    tree = view.GameDetailsPage({ game: games[1], games, country: "US", onReturn: id => { returned = id; } });
    return null;
  }
  await view.render(React.createElement(Modal));
  const panel = () => React.Children.toArray(tree.props.children).find(c => c.props.onButtonDown);
  const press = (button, is_repeat = false) => act(async () => {
    panel().props.onButtonDown({ detail: { button, is_repeat }, preventDefault() {}, stopPropagation() {} });
  });
  const requests = () => view.pending.filter(p => p.method === "get_game_deals");
  const contentOf = node => React.isValidElement(node) ? [node, ...React.Children.toArray(node.props.children).flatMap(contentOf)] : [];
  const details = () => contentOf(tree).find(n => n.props.mediaRef).props;
  const steps = [];
  details().mediaRef.current = { step: direction => steps.push(direction), togglePlayback: () => steps.push("toggle") };
  await press(6);
  await press(6, true);
  await press(5);
  await act(async () => details().onPlayAction("Pause trailer"));
  assert.equal(panel().props.onOptionsActionDescription, "Pause trailer");
  for (const is_repeat of [false, true]) {
    panel().props.onOptionsButton({ detail: { is_repeat }, preventDefault() {}, stopPropagation() {} });
  }
  assert.deepEqual(steps, [1, -1, "toggle"]);
  assert.equal(contentOf(tree).find(n => n.props.listing).props.tab, "All Deals");
  await act(async () => contentOf(tree).find(n => n.props.children === "Price History" && n.props.onActivate).props.onActivate());
  await press(8, true);
  await press(7);
  await press(7);
  assert.deepEqual(requests().map(p => p.args[0]), [1, 3]);
  await press(8);
  await press(8);
  await press(8);
  await act(async () => requests()[0].resolve({ itadConfigured: true, deals: [], itadId: "old" }));
  const child = (parent, name) => React.Children.toArray(parent.props.children).find(c => c.props.className === name);
  const layout = child(panel(), "dwb-detail-layout");
  const info = child(child(layout, "dwb-header-frame"), "dwb-detail-info");
  const pane = child(layout, "dwb-detail-pane");
  assert.ok(child(info, "dwb-detail-nav"));
  assert.equal(React.Children.toArray(info.props.children)[1].props.listing.appId, 2);
  const content = child(pane, "dwb-details-content");
  const [overview, tabs, prices] = React.Children.toArray(content.props.children);
  assert.equal(overview.props.game.appId, 2);
  assert.equal(overview.props.game.publishers[0], "Publisher");
  assert.equal(overview.props.release, "Coming soon");
  assert.equal(tabs.props.className, "dwb-detail-tabs");
  assert.equal(prices.props.className, "dwb-price-panel");
  const insights = React.Children.toArray(prices.props.children)[0].props;
  assert.equal(insights.tab, "Price History");
  assert.equal(insights.game.appId, 2);
  assert.notEqual(insights.id, "old");
  assert.equal(tree.type, "main");
  panel().props.onCancelButton({ preventDefault() {}, stopPropagation() {} });
  assert.equal(returned, 2);
});


test("Details takes over the browser and reveals a paginated game on return", async t => {
  const view = await mount(t, { ready: true, count: 40 });
  const previous = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => cb();
  t.after(() => { window.requestAnimationFrame = previous; });
  const nodes = node => React.isValidElement(node)
    ? [node, ...React.Children.toArray(node.props.children).flatMap(nodes)] : [];
  const browser = () => nodes(view.page).find(node => node.props.onOptionsButton);
  const cards = () => nodes(browser()).filter(node => node.props.game && node.props.onOpenDetails);
  assert.equal(cards().length, 30);
  const first = cards()[0].props;
  await act(async () => first.onOpenDetails(first.game));
  const page = nodes(view.page).find(node => node.type === view.GameDetailsPage);
  assert.equal(browser().props.style.display, "none");
  assert.equal(page.props.returnSection, "Wishlist");
  assert.equal(page.props.returnTab, "All");
  assert.equal(page.props.games.length, 40);
  const last = page.props.games.at(-1);
  await act(async () => page.props.onReturn(last.appId));
  assert.equal(browser().props["aria-hidden"], false);
  assert.ok(cards().some(card => card.props.game.appId === last.appId));
  assert.ok(!nodes(view.page).some(node => node.type === view.GameDetailsPage));
});

test("browser Back has paths to Settings, active tab, filters and game cards", () => {
  const back = { closest: () => back };
  const display = {};
  const tab = { closest: () => tab, matches: selector => selector.includes(".dwb-tab-bar") };
  const card = {};
  const header = { contains: el => el === back, querySelectorAll: () => [back, display] };
  const targets = {
    ".dwb-browser-header": header, ".dwb-card": card,
    ".dwb-tab-bar .dwb-tab-group:first-child .dwb-chip-active": tab,
  };
  const browser = { contains: () => true, querySelector: selector => targets[selector] ?? null };
  assert.equal(browserDownOrRight(browser, back, false), display);
  assert.equal(browserDownOrRight(browser, back, true), tab);
  assert.equal(browserDownOrRight(browser, tab, true), card);
  targets[".dwb-active-tag"] = {};
  assert.equal(browserDownOrRight(browser, tab, true), targets[".dwb-active-tag"]);
  targets[".dwb-subtab-bar .dwb-chip-active"] = {};
  assert.equal(browserDownOrRight(browser, tab, true), targets[".dwb-subtab-bar .dwb-chip-active"]);
  assert.equal(browserDownOrRight(browser, tab, false), null);
});

function navControl(group, left, top, { disabled = false, selected = false, hidden = false } = {}) {
  const item = {
    closest: selector => selector.includes(".dwb-detail-tab,") ? item : group,
    matches: () => disabled,
    classList: { contains: key => selected && key === "is-selected" },
    getClientRects: () => hidden ? [] : [{}],
    getBoundingClientRect: () => ({ left, top, width: 90, height: 40 }),
  };
  return item;
}

test("Details moves one visible row at a time and returns to the active tab across a long list", () => {
  const tab = navControl("tabs", 100, 40, { selected: true });
  const sort = navControl(null, 200, 100);
  const offers = Array.from({ length: 40 }, (_, i) => navControl(null, 100, i * 48 - 900));
  const action = navControl("footer", 100, 650);
  const controls = [navControl("tabs", 0, 40), tab, sort, ...offers, action];
  const panel = { contains: el => controls.includes(el), querySelectorAll: () => controls };
  for (const step of [1, -1]) {
    const path = [tab, sort, ...offers, action];
    if (step < 0) path.reverse();
    for (let i = 1; i < path.length; i++) {
      assert.equal(verticalTarget(panel, path[i - 1], step), path[i]);
    }
  }
  assert.equal(verticalTarget(panel, action, 1), action);
  const content = { scrollTop: 550 };
  let alignment;
  const tabs = { scrollIntoView: opts => { alignment = opts.block; } };
  const root = { querySelector: () => content };
  const tabButton = { closest: selector => selector === ".dwb-detail-tabs" ? tabs : null };
  revealControl(root, tabButton);
  assert.equal(alignment, "nearest");
  revealControl(root, tabButton, true);
  assert.equal(alignment, "nearest");
  // When tabs are already within the visible scroller bounds, do not scroll at all.
  alignment = null;
  const visibleContent = { scrollTop: 550, getBoundingClientRect: () => ({ top: 100, bottom: 600 }) };
  const visibleTabs = {
    getBoundingClientRect: () => ({ top: 200, bottom: 240 }),
    scrollIntoView: opts => { alignment = opts.block; },
  };
  revealControl({ querySelector: () => visibleContent }, { closest: selector => selector === ".dwb-detail-tabs" ? visibleTabs : null }, true);
  assert.equal(alignment, null);
  assert.equal(content.scrollTop, 550);
  content.clientHeight = 450;
  revealControl(root, { closest: selector => selector === ".dwb-showcase" ? { clientHeight: 400 } : null,
    scrollIntoView() {} });
  assert.equal(content.scrollTop, 0);
});

test("Overview keeps vertical focus in its column as trailer controls arrive", () => {
  const tab = navControl("tabs", 0, 0, { selected: true });
  const about = navControl(null, 400, 80);
  const deck = navControl("links", 400, 200);
  const proton = navControl("links", 510, 200);
  const play = navControl("media", 0, 300);
  const next = navControl("media", 220, 300);
  const action = navControl("footer", 0, 420);
  const group = items => ({
    contains: el => items.includes(el), querySelectorAll: () => items,
    querySelector: () => items[0], getClientRects: () => [{}],
  });
  const links = group([deck, proton]);
  for (const el of [deck, proton]) {
    el.closest = selector => selector.includes(".dwb-detail-tab,") ? el : links;
  }
  const media = { ...group([play, next]), getBoundingClientRect: () => ({ right: 350 }) };
  const synopsis = { ...group([about, deck, proton]), getBoundingClientRect: () => ({ left: 400 }) };
  const panel = group([tab, about, deck, proton, action]);
  panel.querySelector = () => null;
  assert.equal(verticalTarget(panel, tab, 1), about);
  const loaded = group([tab, play, next, about, deck, proton, action]);
  loaded.querySelector = selector => selector === ".dwb-media-controls" ? media : synopsis;
  assert.equal(verticalTarget(loaded, tab, 1), about);
  assert.equal(verticalTarget(loaded, about, -1), tab);
  assert.equal(verticalTarget(loaded, about, 1), deck);
  assert.equal(verticalTarget(loaded, play, -1), tab);
  assert.equal(verticalTarget(loaded, play, 1), action);
  assert.equal(horizontalTarget(loaded, about, -1), next);
  assert.equal(horizontalTarget(loaded, next, -1), play);
  assert.equal(horizontalTarget(loaded, next, 1), about);
  assert.equal(horizontalTarget(loaded, proton, -1), deck);
  assert.equal(horizontalTarget(loaded, deck, -1), next);
  synopsis.getBoundingClientRect = () => ({ left: 0 });
  assert.equal(verticalTarget(loaded, tab, 1), play);
  assert.equal(verticalTarget(loaded, about, -1), next);
  assert.equal(horizontalTarget(loaded, about, -1), null);
});

test("history navigation follows wrapped controls and skips unavailable chart buttons", () => {
  const range = navControl("controls", 150, 100);
  const store = navControl("controls", 140, 150);
  const earlier = navControl("cursor", 0, 400);
  const controls = [range, navControl("controls", 0, 150), store, earlier,
    navControl("cursor", 150, 400, { disabled: true }), navControl(null, 0, 0, { hidden: true }),
    navControl("footer", 0, 500)];
  const panel = { contains: el => controls.includes(el), querySelectorAll: () => controls };
  assert.equal(verticalTarget(panel, range, 1), store);
  assert.equal(verticalTarget(panel, store, 1), earlier);
  assert.equal(verticalTarget(panel, earlier, 1), controls.at(-1));
});

test("Details header shows only meaningful Steam discounts and leaves settled ratings in History", async t => {
  const { PriceInsights, usePriceHistory, HeaderPrice } = load("PriceInsights.tsx", {
    react: React, "./utils": utils, "./priceHistory": priceHistory,
    "@decky/ui": { Focusable: ({ children }) => children, DialogButton: "button" },
  });
  const { renderToStaticMarkup } = await import("react-dom/server");
  const game = { country: "GB", priceCents: 1050, discountPct: 50,
    itad: { lowest: { priceCents: 1000, currency: "GBP" } } };
  const props = { game, listing: { country: "GB", originalPriceCents: 2500 }, id: null, country: "GB", best: { price: 1050, regular: 2100, cut: 50, shop: "Steam" } };
  function Prices(input) {
    const history = usePriceHistory(input);
    const Component = input.tab === "Overview" ? HeaderPrice : PriceInsights;
    return React.createElement(Component, { ...input, history });
  }
  const render = (tab, extra = {}) => renderToStaticMarkup(React.createElement(Prices, { ...props, tab, ...extra }));
  const overview = render("Overview");
  assert.match(overview, /data-low="near".*Near low.*£10.00.*<s[^>]*>£25.00.*-58%/);
  assert.doesNotMatch(overview, /£10.50/, "current price belongs in the store button");
  assert.match(render("Overview", { best: { shop: "Other", price: 500, cut: 50 } }), /data-low="record".*★ All-time low.*£5.00.*-80%/);
  assert.match(render("Overview", { best: { price: 1000 } }), /data-low="record"/);
  assert.match(render("Overview", { best: { price: 1150 } }), /data-low="near"/);
  assert.match(render("Overview", { best: { price: 1151 } }), /data-low="normal"/);
  assert.match(render("Overview", { best: { price: 0 } }), /-100%/);
  assert.doesNotMatch(render("Overview", { best: { price: 2500 } }), /dwb-header-saving/);
  assert.doesNotMatch(render("Overview", { best: undefined }), /dwb-header-saving/);
  assert.equal(render("Overview", { loading: true }), overview, "retain known prices during refresh");
  for (const originalPriceCents of [null, 1050, 900]) {
    assert.doesNotMatch(render("Overview", { listing: { originalPriceCents } }), /<s\b/);
  }
  assert.doesNotMatch(render("Overview", { best: undefined }), /<s\b/);
  assert.doesNotMatch(overview, /Excellent|£21.00/);
  assert.match(render("Price History"), /Excellent/);
  for (const wait of [{loading:true}, {id:"pending"}]) {
    const history = render("Price History", wait);
    assert.doesNotMatch(history, /Excellent/);
  }
  assert.doesNotMatch(overview, /Average sale|Price comparison/);
  assert.match(render("Price History"), /Price comparison/);
  assert.equal(render("All Deals"), "");
});

function captureTimers(t) {
  const timers = new Set();
  const original = [window.setTimeout, window.clearTimeout];
  window.setTimeout = (fn, delay) => { timers.add(fn); fn.delay = delay; return fn; };
  window.clearTimeout = fn => timers.delete(fn);
  t.after(() => { [window.setTimeout, window.clearTimeout] = original; });
  return timers;
}

test("Overview ignores old media after switching games and works without ProtonDB", async t => {
  const view = await mount(t, { ready: true, count: 2 });
  const pending = [];
  const timers = captureTimers(t);
  const { GameOverview } = load("GameOverview.tsx", {
    react: React, "./utils": utils, "@decky/api": { call(method, id, country, source) {
      const request = Promise.withResolvers();
      pending.push({ method, id, country, source, ...request });
      return request.promise;
    } },
  });
  const profiles = new detailCache.DetailCache(16, 120000);
  let tree;
  function Overview({ game }) {
    tree = GameOverview.type({ game, country: "GB", cinema: false, autoplay: false, profiles });
    return null;
  }
  const show = async game => {
    await view.render(React.createElement(Overview, { key: game.appId, game }));
    assert.deepEqual(pending.filter(p => p.id === game.appId).map(p => p.source), ["media"]);
    for (const timer of timers) timer();
  };
  await show({ ...view.games[0], tags: ["Action"] });
  const firstTimer = [...timers][0];
  await view.render(React.createElement(Overview, { key: 1, game: { ...view.games[0], tags: ["Action"] } }));
  assert.equal([...timers][0], firstTimer, "cloning tags should not restart the profile timer");
  await show(view.games[1]);
  assert.equal(pending.filter(p => p.source === "media").length, 2);
  assert.equal(pending.filter(p => p.source === "deck").length, 0);
  await act(async () => {
    for (const p of pending.filter(p => p.id === 2)) {
      if (p.source === "proton") p.reject(new Error("offline"));
      else p.resolve(p.source === "media" ? { screenshots: ["second"], genres: ["Indie"] } : {});
    }
  });
  await act(async () => {
    for (const p of pending.filter(p => p.id === 1)) p.resolve({ screenshots: ["first"] });
  });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const gallery = nodes(tree).find(el => el.type.name === "Gallery");
  assert.deepEqual(gallery.props.data.screenshots, ["second"]);
  assert.deepEqual(gallery.props.data.genres, ["Indie"]);
  assert.equal(gallery.props.data.tier, undefined);
  assert.ok(nodes(tree).some(n => n.props["aria-label"]?.includes("ProtonDB Unrated")));
});

test("Overview keeps store information below the player and expands tags independently", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const profiles = new detailCache.DetailCache(4, 60000);
  const game = { ...view.games[0], publishers: ["Studio A"], tags: ["RPG", "Dungeon", "Deckbuilder", "Magic", "Co-op", "Fantasy"] };
  await profiles.load("GB:1:media", async () => ({ description: "Explore", genres: ["RPG"],
    features: ["Steam Cloud", "Steam Achievements", "Controller", "Remote Play", "Workshop"] }));
  let tree;
  function Overview() {
    tree = GameOverview.type({ game, profiles, release: "May 2025", country: "GB", facts: "Verified" });
    return null;
  }
  await view.render(React.createElement(Overview));
  const children = node => React.Children.toArray(node.props.children);
  const text = node => React.isValidElement(node) ? children(node).map(text).join(" ") : String(node);
  const [cards, info] = children(tree);
  assert.equal(cards.props.className, "dwb-showcase");
  assert.equal(info.props.className, "dwb-game-info");
  assert.match(text(cards), /Explore.*Verified/);
  assert.doesNotMatch(text(cards), /Studio A|Steam Cloud|May 2025|Fantasy/);
  assert.match(text(info), /Studio A.*May 2025.*RPG.*Steam Cloud.*Steam Achievements/);
  assert.doesNotMatch(text(info), /Workshop|Fantasy/);
  await act(async () => children(info).at(-1).props.onClick());
  assert.match(text(children(tree)[1]), /Fantasy.*Workshop/);
  assert.doesNotMatch(text(children(tree)[0]), /Read more/);
});

test("Description fits full lines, reserving Read more only on overflow and remeasuring after resize", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const profiles = new detailCache.DetailCache(4, 60000);
  const game = { ...view.games[0], shortDescription: "A game about sailing" };
  await profiles.load("GB:1:media", async () => ({}));
  let resize, tree, available = 160, natural = 160;
  const observed = new Set();
  const previous = [window.ResizeObserver, window.getComputedStyle];
  window.getComputedStyle = () => ({ lineHeight: "20px" });
  window.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe(node) { observed.add(node); }
    disconnect() { observed.clear(); }
  };
  t.after(() => { [window.ResizeObserver, window.getComputedStyle] = previous; });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const find = name => nodes(tree).find(n => n.props.className === name);
  const height = () => find("dwb-copy-clip").props.style.maxHeight;
  function Preview() {
    tree = GameOverview.type({ game, profiles, country: "GB" });
    find("dwb-description").ref.current = { getBoundingClientRect: () => ({ height: available }) };
    find("dwb-copy-clip").props.children.ref.current = { getBoundingClientRect: () => ({ height: natural }) };
    return null;
  }
  await view.render(React.createElement(Preview));
  assert.equal(observed.size, 2);
  assert.equal(find("dwb-about"), undefined, "an exact fit needs no toggle");
  available = 139;
  await act(async () => resize());
  assert.equal(height(), 100, "five whole lines plus one for the toggle");
  assert.equal(find("dwb-about").props.children, "Read more");
  await act(async () => find("dwb-about").props.onActivate());
  assert.equal(height(), undefined);
  assert.equal(find("dwb-about").props.children, "Show less");
  available = 150;
  await act(async () => find("dwb-about").props.onActivate());
  assert.equal(height(), 120);
  natural = 120;
  await act(async () => resize());
  assert.equal(height(), undefined);
  assert.equal(find("dwb-about"), undefined);
  await view.unmount();
  assert.equal(observed.size, 0);
});

test("Details cache shares requests, retries failures and evicts old entries", async () => {
  const cache = new detailCache.DetailCache(2, 60000);
  const pending = Promise.withResolvers();
  const first = cache.load("GB:1", () => pending.promise);
  assert.equal(cache.load("GB:1", () => assert.fail("duplicate lookup")), first);
  pending.resolve(42);
  await first;
  assert.equal(cache.peek("GB:1"), 42);
  await assert.rejects(cache.load("US:1", async () => { throw new Error("offline"); }));
  await cache.load("US:1", async () => 12);
  assert.equal(cache.peek("US:1"), 12);
  await cache.load("GB:2", async () => 10);
  assert.equal(cache.peek("GB:1"), undefined);
  const expired = new detailCache.DetailCache(1, 0);
  await expired.load("key", async () => 1);
  assert.equal(expired.peek("key"), undefined);
});

test("Overview joins adjacent media prefetch, reuses it on return and cancels obsolete work", async t => {
  const view = await mount(t, { ready: true, count: 4 });
  const timers = captureTimers(t);
  const profiles = new detailCache.DetailCache(12, 120000);
  const calls = [];
  const second = Promise.withResolvers();
  const { GameOverview } = load("GameOverview.tsx", {
    react: React, "./utils": utils, "@decky/api": { call: async (_, id, country, source) => {
      calls.push([id, country, source]);
      if (source !== "media") return {};
      if (id === 2) return second.promise;
      return { screenshots: [country + id] };
    } },
  });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const frames = [];
  function Overview({ id, country }) {
    const tree = GameOverview.type({ game: view.games[id - 1], profiles, country,
      nextId: id + 1, previousId: id === 1 ? 4 : id - 1 });
    frames.push(nodes(tree).find(n => n.type.name === "Gallery")?.props.data.screenshots[0]);
    return null;
  }
  const show = (id, country = "GB") => view.render(React.createElement(Overview, { key: country + id, id, country }));
  await show(1);
  assert.deepEqual(calls, [[1, "GB", "media"]]);
  await act(async () => { for (const fn of timers) void fn(); });
  assert.equal(calls.at(-1)[0], 2);
  await show(2);
  assert.equal(frames.at(-1), undefined);
  await act(async () => second.resolve({ screenshots: ["GB2"] }));
  assert.equal(frames.at(-1), "GB2");
  assert.deepEqual(calls.filter(c => c[2] === "media").map(c => c[0]), [1, 2]);
  frames.length = 0;
  await show(1);
  assert.deepEqual(frames, ["GB1"], "no loading frame or extra render on a warm switch");
  await show(1, "US");
  assert.equal(frames.at(-1), "US1");
  await view.unmount();
  assert.equal(timers.size, 0);
});

test("Overview skips offers for games passed over and uses cached deals on return", async t => {
  const view = await mount(t, { ready: true, count: 3 });
  const timers = captureTimers(t);
  let tree;
  function Details() {
    tree = view.GameDetailsPage({ game: view.games[0], games: view.games, country: "GB" });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const click = label => act(async () => nodes(tree).find(n => n.props["aria-label"] === label).props.onClick());
  const requests = () => view.pending.filter(p => p.method === "get_game_deals");
  await view.render(React.createElement(Details));
  await act(async () => requests()[0].resolve({ itadConfigured: false, deals: [] }));
  await click("Next game");
  await click("Next game");
  await act(async () => { for (const fn of timers) fn(); });
  assert.deepEqual(requests().map(p => p.args[0]), [1, 3]);
  await click("Game 1");
  assert.equal(nodes(tree).find(n => n.props.listing).props.loading, false);
  assert.equal(requests().length, 2);
});

test("A stalled DASH trailer falls back, plays at first frame and releases the player", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const timers = captureTimers(t);
  const original = [globalThis.document, window.MediaSource];
  globalThis.document = new EventTarget();
  window.MediaSource = class {};
  t.after(() => { [globalThis.document, window.MediaSource] = original; });
  let plays = 0, destroys = 0, settings, initialized;
  const video = Object.assign(new EventTarget(), {
    play: async () => { plays++; }, pause() {}, load() {}, removeAttribute() { delete this.src; },
  });
  const player = {
    updateSettings(value) { settings = value; }, on() {},
    initialize(_, url) { initialized = url; }, destroy() { destroys++; },
  };
  const MediaPlayer = Object.assign(() => ({ create: () => player }), { events: { ERROR: "error" } });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils, dashjs: { MediaPlayer } });
  const profiles = new detailCache.DetailCache(4, 60000);
  const sources = ["https://example.com/first.mpd", "https://example.com/second.webm"];
  await profiles.load("GB:1:media", async () => ({ trailers: [{ name: "Trailer", sources }] }));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  function Preview() {
    const tree = GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay: true });
    const gallery = nodes(tree).find(n => n.type.name === "Gallery");
    const trailer = nodes(gallery.type(gallery.props)).find(n => n.type.name === "TrailerVideo");
    nodes(trailer.type(trailer.props)).find(n => n.type === "video").ref.current = video;
    return null;
  }
  await view.render(React.createElement(Preview));
  assert.equal(initialized, sources[0]);
  assert.ok(settings.streaming.abr.limitBitrateByPortal);
  const timeout = [...timers].find(fn => fn.delay === 6000);
  await act(async () => timeout());
  assert.equal(destroys, 1);
  assert.equal(video.src, sources[1]);
  await act(async () => { video.dispatchEvent(new Event("loadeddata")); });
  assert.equal(plays, 1);
  assert.ok(![...timers].some(fn => fn.delay === 15000));
  await view.unmount();
  assert.equal(video.src, undefined);
  assert.equal(timers.size, 0);
});

test("Scrolling to prices pauses the video without resetting it or undoing manual pause", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const original = [globalThis.document, window.IntersectionObserver];
  globalThis.document = new EventTarget();
  t.after(() => { [globalThis.document, window.IntersectionObserver] = original; });
  let notify, observed, disconnected = false, playCount = 0;
  window.IntersectionObserver = class {
    constructor(callback, options) {
      notify = callback;
      assert.equal(options.threshold, .5);
    }
    observe(element) { observed = element; }
    disconnect() { disconnected = true; }
  };
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, paused: true,
    play: async () => { playCount++; video.paused = false; },
    pause() { this.paused = true; }, load() {}, removeAttribute() { delete this.src; },
  });
  const profiles = new detailCache.DetailCache(4, 60000);
  const url = "https://example.com/trailer.webm";
  await profiles.load("GB:1:media", async () => ({ trailers: [{ name: "Trailer", sources: [url] }] }));
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  let toggle, ended;
  function Preview() {
    const tree = GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay: true });
    const gallery = nodes(tree).find(n => n.type.name === "Gallery");
    const player = nodes(gallery.type(gallery.props));
    toggle = player.find(n => n.props.className === "dwb-screen").props.onClick;
    const trailer = player.find(n => n.type.name === "TrailerVideo");
    const element = nodes(trailer.type(trailer.props)).find(n => n.type === "video");
    element.ref.current = video;
    ended = element.props.onEnded;
    return null;
  }
  const scroll = ratio => act(async () => notify([{ isIntersecting: ratio > 0, intersectionRatio: ratio }]));
  await view.render(React.createElement(Preview));
  assert.equal(observed, video);
  await scroll(0);
  await act(async () => { video.dispatchEvent(new Event("loadeddata")); });
  assert.equal(playCount, 0);
  await scroll(1);
  assert.equal(playCount, 1);
  video.currentTime = 24;
  await scroll(.4);
  assert.equal(video.paused, true);
  await scroll(.8);
  assert.equal(playCount, 2);
  assert.equal(video.currentTime, 24);
  assert.equal(video.src, url);
  await act(async () => toggle());
  await scroll(0);
  await scroll(1);
  assert.equal(video.paused, true);
  assert.equal(playCount, 2);
  await act(async () => toggle());
  await act(async () => ended());
  await scroll(0);
  await scroll(1);
  assert.equal(playCount, 3);
  await view.unmount();
  assert.equal(disconnected, true);
});

test("organizer migration imports only the current account once, including preset links", async t => {
  const original = window.localStorage;
  t.after(() => { window.localStorage = original; });
  const organizer = { groups: [{ id: "g", name: "Deck", appIds: [42] }],
    presets: [{ id: "p", name: "Co-op", mode: "wishlist", sort: "discount", filters: { searchQuery: "", collectionId: "g" } }] };
  let doc = { revision: 0 };
  const source = () => collections.readOrganizer(collections.storageKey("A"), true);
  window.localStorage = { getItem: key => {
    assert.equal(key, collections.storageKey("A"));
    return JSON.stringify(organizer);
  } };
  const db = load("userData.ts", {
    "./steamClient": { detectCurrentSteamId: () => "A" },
    "@decky/api": { call: async (method, account, kind, rev, data) => {
      if (method === "get_user_data") return doc;
      assert.equal(kind, "organizer");
      assert.equal(rev, 0);
      doc = { data, revision: 1 };
      return { saved: true, revision: 1 };
    } },
  });
  assert.deepEqual((await db.readDocument("A", "organizer", source)).data, organizer);
  window.localStorage = { getItem: () => { throw new Error("storage cleared"); } };
  assert.deepEqual((await db.readDocument("A", "organizer", source)).data, organizer);
  await assert.rejects(db.readDocument("B", "organizer", source));
  await assert.rejects(db.writeDocument("B", "organizer", 1, organizer));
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

test("switching accounts drops previous hydrated pages, collection filters and pending lookups", () => {
  ui.selectBrowserAccount("first");
  const cache = ui.uiStateCache;
  cache.games = [{ appId: 10 }];
  cache.hotDealsItems = [{ appId: 20 }];
  cache.pendingWishlistPrefetch = { requestKey: "previous" };
  cache.filters.collectionId = "private";
  ui.selectBrowserAccount("first");
  assert.equal(cache.games.length, 1);
  ui.selectBrowserAccount("second");
  assert.equal(cache.filters.collectionId, undefined);
  assert.deepEqual(cache.games, []);
  assert.deepEqual(cache.hotDealsItems, []);
  assert.equal(cache.pendingWishlistPrefetch, null);
  ui.selectBrowserAccount("");
});

test("idle cover prefetch is bounded, skips duplicates and cancels when Details opens", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const idle = new Set(), loaded = [];
  const previous = globalThis.Image;
  globalThis.Image = class { set src(value) { loaded.push(value); } };
  window.requestIdleCallback = fn => { idle.add(fn); return fn; };
  window.cancelIdleCallback = fn => idle.delete(fn);
  t.after(() => {
    globalThis.Image = previous;
    delete window.requestIdleCallback;
    delete window.cancelIdleCallback;
  });
  const { useCardMetadata } = load("metadata.ts", { react: React });
  const games = Array.from({ length: 50 }, (_, i) => ({ headerImage: "https://example.org/" + Math.max(i, 1),
    appId: i + 1, metacriticLoaded: true }));
  function Grid({ enabled, nextRow }) {
    useCardMetadata({ generation: React.useRef(1), enabled, visible: [], nextRow, all: [],
      autoHltb: false, scanHltb: false, scanMc: false, mergeHltb() {}, mergeMc() {} });
    return null;
  }
  await view.render(React.createElement(Grid, { enabled: true, nextRow: games }));
  assert.equal(idle.size, 1);
  assert.deepEqual(loaded, []);
  for (const run of idle) run();
  assert.deepEqual(loaded, [1, 2, 3, 4, 5].map(i => "https://example.org/" + i));
  await view.render(React.createElement(Grid, { enabled: true, nextRow: games.slice(8) }));
  await view.render(React.createElement(Grid, { enabled: false, nextRow: games }));
  assert.equal(idle.size, 0);
});

test("Discover hides alternate editions while preserving sequels and subtitles", () => {
  const { titleKey, uniqueEditions } = discovery;
  const blocked = new Set(["Control", "Skyrim Special Edition", "Dying Light: Enhanced Edition"].map(titleKey));
  const games = ["Control™ Ultimate Edition", "Skyrim", "Dying Light", "Control 2",
    "Dying Light 2 Stay Human", "Control: Another Story", "Example Remastered", "Example",
    "Example Game of the Year Edition", "Example II"].map((name, i) => ({ name, appId: i + 1 }));
  assert.deepEqual(uniqueEditions(games, blocked).map(g => g.name),
    ["Control 2", "Dying Light 2 Stay Human", "Control: Another Story", "Example", "Example II"]);
  assert.equal(titleKey("Death Stranding DIRECTOR’S CUT"), titleKey("Death Stranding"));
  assert.notEqual(titleKey("Portal 2"), titleKey("Portal"));
  assert.notEqual(titleKey("DOOM (1993)"), titleKey("DOOM"));
});

test("For You requires shared traits from one game and rejects generic or weak overlaps", () => {
  const game = (appId, name, tags) => ({ appId, name, tags });
  const farm = game(1, "Stardew Valley", ["Farming Sim", "Pixel Graphics", "Multiplayer", "Life Sim",
    "Relaxing", "RPG", "Simulation", "Agriculture", "Crafting", "Sandbox", "Indie", "Building"]);
  const factory = game(2, "Factorio", ["Automation", "Base Building", "Resource Management"]);
  const island = game(3, "Coral Island", ["Farming Sim", "Life Sim", "Dating Sim", "Relaxing"]);
  const satisfactory = game(4, "Satisfactory", ["Base Building", "Automation", "Resource Management"]);
  const irrelevant = [
    game(5, "Rust", ["Survival", "Crafting", "Multiplayer", "Open World", "Building", "Sandbox"]),
    game(6, "Generic", ["Indie", "Simulation", "RPG", "Multiplayer", "Pixel Graphics"]),
    game(7, "Unrelated", ["Farming Sim", "Automation"]),
    game(8, "Factorio Deluxe Edition", factory.tags),
    game(9, "No tags", []),
  ];
  const ranked = discovery.recommend([...irrelevant, island, satisfactory], [farm, factory]);
  assert.deepEqual(ranked.map(m => [m.game.name, m.source.name]),
    [["Satisfactory", "Factorio"], ["Coral Island", "Stardew Valley"]]);
  assert.deepEqual(ranked[1].shared, ["Farming Sim", "Life Sim"]);
  assert.deepEqual(discovery.recommend([island, satisfactory], [farm]).map(m => m.game), [island]);
  assert.deepEqual(discovery.recommend([island], []), []);
});

test("For You uses a larger feed and keeps recommendations, hidden titles and the Details sequence aligned", async t => {
  const view = await mount(t, { ready: true, tab: "discover", count: 4 });
  const tags = ["Automation", "Base Building", "Resource Management"];
  const detailsRef = { current: null };
  view.games[0].tags = tags;
  view.games[1].tags = tags;
  view.games[2].tags = ["RPG", "Singleplayer"];
  Object.assign(view.props, { sortMode: "for_you", detailsRef, hidden: ["game 2"],
    wishlist: [{ appId: 99, name: "Factory", tags }] });
  await view.render();
  assert.deepEqual(detailsRef.current.games.map(g => g.appId), [1]);
  assert.ok(ui.uiStateCache.hotDealsRequestKey.includes("200"));
  view.props.similar = { appId: 100, name: "Farming", tags: ["Farming Sim", "Life Sim"] };
  await view.render();
  assert.deepEqual(detailsRef.current.games, []);
  view.props.sortMode = "hot";
  await view.render();
  assert.equal(detailsRef.current.games.length, 4);
});

test("playtime caps lifetime hours, rewards recent activity and skips tools and brief launches", () => {
  const app = (appid, total, recent = 0) => ({ appid, minutes_playtime_forever: total, minutes_playtime_last_two_weeks: recent });
  const weights = discovery.playtimeWeights([app(1, 6000), app(2, 60000), app(3, 29, 29),
    app(4, 600, 180), { ...app(5, 9999), app_type: 2 }, app(6, 30, 30)]);
  assert.deepEqual([...weights.keys()], [4, 1, 2, 6]);
  assert.equal(weights.get(1), weights.get(2));
  assert.equal(discovery.playtimeWeights(Array.from({ length: 60 }, (_, i) => app(i + 1, 100))).size, 40);
});

test("feedback reinforces or demotes specific interests, replaces votes and keeps rated editions out", () => {
  const tags = ["Automation", "Resource Management"];
  const farm = { appId: 1, name: "Farm", tags: ["Farming Sim", "Life Sim"] };
  const factory = { appId: 2, name: "Factory", tags };
  const vote = { appId: 3, name: "Mill", tags };
  const games = [{ ...farm, appId: 4, name: "Orchard" }, { appId: 5, name: "Plant", tags },
    { appId: 6, name: "Mill Deluxe Edition", tags }];
  const liked = discovery.updateFeedback([], vote, 1);
  const disliked = discovery.updateFeedback(liked, vote, -1);
  assert.equal(disliked.length, 1);
  assert.deepEqual(discovery.recommend(games, [farm], liked).map(m => m.game.appId), [5, 4]);
  assert.deepEqual(discovery.recommend(games, [farm], disliked).map(m => m.game.appId), [4]);
  const results = discovery.recommend(games, [factory, farm], disliked);
  assert.deepEqual(results.map(m => m.game.appId), [4, 5]);
  assert.ok(results[1].score < results[0].score);
  assert.deepEqual(discovery.updateFeedback(disliked, vote, 0), []);
});

test("For You requests only library IDs and country and discards disabled playtime results", async t => {
  const library = [{ appid: 99, minutes_playtime_forever: 1500 }];
  const view = await mount(t, { ready: true, tab: "discover", count: 2,
    library });
  const tags = ["Resource Management", "Automation"];
  const source = { appId: 99, name: "Factory", tags };
  view.games[0].tags = tags;
  const detailsRef = { current: null };
  Object.assign(view.props, { sortMode: "for_you", detailsRef, playtimeAccount: "account" });
  await view.render();
  const request = view.pending.find(r => r.method === "get_discovery_sources");
  assert.deepEqual(request.args, [[99], "US"]);
  view.props.playtimeAccount = "";
  await view.render();
  await act(async () => request.resolve([source]));
  assert.deepEqual(detailsRef.current.games, []);
  view.props.playtimeAccount = "account";
  await view.render();
  await act(async () => view.pending.at(-1).resolve([source]));
  assert.deepEqual(detailsRef.current.games.map(g => g.appId), [1]);
  view.props.playtimeAccount = "";
  await view.render();
  assert.deepEqual(detailsRef.current.games, []);

  // Re-enabling hits the cache. An offline country change must drop the US results.
  const beforeHit = view.pending.length;
  view.props.playtimeAccount = "account";
  await view.render();
  assert.equal(view.pending.length, beforeHit);
  assert.deepEqual(detailsRef.current.games.map(g => g.appId), [1]);
  view.props.country = "GB";
  await view.render();
  const offline = view.pending.find(r => r.method === "get_discovery_sources" && r.args[1] === "GB");
  await act(async () => offline.reject(new Error("offline")));
  assert.deepEqual(detailsRef.current.games, []);
  view.props.country = "US";
  await view.render();
  assert.deepEqual(detailsRef.current.games.map(g => g.appId), [1]);
  library[0].minutes_playtime_forever = 1;
  view.props.refreshNonce++;
  await view.render();
  assert.deepEqual(detailsRef.current.games, []);
});

test("Discover feedback review supports back, individual undo and independent playtime opt-out", async t => {
  const { CollectionsModal } = load("CollectionsModal.tsx", {
    react: React, "./uiStateCache": ui, "./collections": collections, "./utils": utils,
  });
  let tree, saved;
  const initial = { groups: [], presets: [], feedback: [{ appId: 1, direction: 1, name: "Game" }] };
  function Manager() {
    tree = CollectionsModal({ initial, current: { mode: "hot_deals", filters: ui.createResetFilters(), sort: "hot" },
      games: [], sortLabels: [], onSave: next => { saved = next; } });
    return null;
  }
  const root = createRoot({
    nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} },
  });
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(React.createElement(Manager)));
  function find(node, label) {
    if (!React.isValidElement(node)) return;
    const kids = React.Children.toArray(node.props.children);
    if (node.props.onClick && kids.join("").startsWith(label)) return node.props.onClick;
    return kids.map(k => find(k, label)).find(Boolean);
  }
  const click = label => act(async () => find(tree, label)());
  await click("Review For You");
  await click("Back to presets");
  await click("For You · Library");
  assert.equal(saved.usePlaytime, false);
  assert.deepEqual(saved.feedback, initial.feedback);
  await click("Review For You");
  await click("Undo");
  assert.deepEqual(saved.feedback, []);
  assert.equal(saved.usePlaytime, false);
});

test("Discover triggers wrap feeds, preserve order and position, and leave bumpers on main tabs", async t => {
  const view = await mount(t, { ready: true });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const press = (button, is_repeat = false) => act(async () => nodes(view.page).find(n => n.props.onOptionsButton)
    .props.onButtonDown({ detail: { button, is_repeat }, stopPropagation() {}, preventDefault() {} }));
  await press(6);
  const toolbar = () => nodes(view.page).find(n => n.type.name === "BrowserToolbar");
  const bar = toolbar().type(toolbar().props);
  const strip = nodes(bar).find(n => n.props.className?.includes("dwb-feed-bar"));
  assert.deepEqual(nodes(strip).filter(n => n.props.onActivate).map(n => n.props.children),
    ["For You", "Trending", "Popular", "Hottest Deals", "Most Wishlisted", "Ending Soon", "Bundles"]);
  const cache = ui.uiStateCache;
  assert.equal(cache.hotDealsSort, "for_you");
  await act(async () => nodes(bar).find(n => n.props.rgOptions).props.onChange({ data: "price_desc" }));
  cache.hotDealsScrollTop = 780;
  cache.hotDealsLastAppId = 50;
  cache.hotDealsDisplayLimit = 60;
  await press(7);
  assert.equal(cache.hotDealsSort, "bundles");
  await press(7);
  assert.equal(cache.hotDealsSort, "ending_soon");
  assert.equal(cache.hotDealsScrollTop, 0);
  assert.equal(cache.discoverOrder, "default");
  await press(7, true);
  assert.equal(cache.hotDealsSort, "ending_soon");
  await press(8);
  assert.equal(cache.hotDealsSort, "bundles");
  await press(8);
  assert.equal(cache.hotDealsLastAppId, 50);
  assert.equal(cache.hotDealsScrollTop, 780);
  assert.equal(cache.hotDealsDisplayLimit, 60);
  assert.equal(toolbar().props.order, "price_desc");
  await press(8);
  assert.equal(cache.hotDealsSort, "trending");
  await press(6);
  assert.equal(cache.activeTab, "calendar");
  await press(5);
  assert.equal(toolbar().props.hotDealsSort, "trending");
});

test("Discover local sorting preserves chart order, full price entries and Details sequence", async t => {
  const view = await mount(t, { ready: true, tab: "discover", count: 3 });
  const detailsRef = { current: null };
  view.games.forEach((g, i) => Object.assign(g, { priceCents: [2000, 4000, 1000][i], playersNow: 500 - i }));
  Object.assign(view.props, { sortMode: "popular", detailsRef });
  await view.render();
  assert.equal(view.feedCalls.at(-1)[2], "steam_popular");
  const ids = () => detailsRef.current.games.map(g => g.appId);
  const count = view.feedCalls.length;
  for (const [order, expected] of [["price_desc", [2, 1, 3]], ["price_asc", [3, 1, 2]], ["default", [1, 2, 3]]]) {
    view.props.order = order;
    await view.render();
    assert.deepEqual(ids(), expected);
  }
  assert.equal(view.feedCalls.length, count);
  view.props.sortMode = "trending";
  await view.render();
  assert.equal(view.feedCalls.at(-1)[2], "trending");
});

test("Ending Soon only shows active discounts with known future expiries", async t => {
  const view = await mount(t, { ready: true, tab: "discover", count: 4 });
  const now = Math.floor(Date.now() / 1000);
  const detailsRef = { current: null };
  view.games.forEach((g, i) => Object.assign(g, { discountPct: 30, priceCents: 1000,
    discountEndDate: [now + 800, null, now - 300, now + 100][i] }));
  Object.assign(view.props, { sortMode: "ending_soon", nowEpochSec: now, detailsRef });
  await view.render();
  assert.deepEqual(detailsRef.current.games.map(g => g.appId), [4, 1]);
});

test("Discover warms neighbouring feeds after a pause and reuses the requested preview", async t => {
  const original = [window.setTimeout, window.clearTimeout];
  const timers = new Set();
  window.setTimeout = (fn, ms) => {
    if (ms !== 1500) return setTimeout(fn, ms);
    timers.add(fn);
    return fn;
  };
  window.clearTimeout = handle => { if (!timers.delete(handle)) clearTimeout(handle); };
  t.after(() => { [window.setTimeout, window.clearTimeout] = original; });
  const view = await mount(t, { ready: true, tab: "discover", count: 2 });
  view.props.sortMode = "trending";
  await view.render();
  assert.equal(timers.size, 1);
  view.props.detailsOpen = true;
  await view.render();
  assert.equal(timers.size, 0);
  view.props.detailsOpen = false;
  await view.render();
  await act(async () => [...timers][0]());
  assert.deepEqual(view.feedCalls.slice(-2).map(call => [call[2], call[4]]), [["steam_popular", 100], ["hot", 200]]);
  const before = view.feedCalls.length;
  view.props.sortMode = "popular";
  await view.render();
  assert.equal(view.feedCalls.length, before);
  assert.ok(ui.uiStateCache.hotDealsRequestKey.includes("steam_popular"));
});

test("Artwork swaps on load, discards outdated requests and respects text titles", async t => {
  const view = await mount(t, { ready: true, count: 3 });
  const { useDetailArt } = load("detailArt.ts", { react: React });
  const images = [];
  const previousWindow = globalThis.window;
  t.after(() => { globalThis.window = previousWindow; });
  globalThis.window = { ...previousWindow, Image: class {
    constructor() { images.push(this); }
  }, setTimeout: cb => cb(), clearTimeout() {} };
  let result;
  function Art({ id }) {
    result = useDetailArt({ appId: id, headerImage: "header" + id });
    return null;
  }
  const show = id => view.render(React.createElement(Art, { id }));
  await show(1);
  assert.equal(images.length, 1, "only request the backdrop, never a logo");
  await act(async () => images[0].onload());
  await show(2);
  assert.deepEqual(result.scenes, [images[0].src], "keep the previous backdrop until the next loads");
  await show(3);
  assert.equal(images[1].onload, null);
  assert.equal(images.length, 3);
  images[2].onerror();
  assert.equal(images[2].src, "header3");
  await act(async () => images[2].onload());
  assert.deepEqual(result.scenes, [images[0].src, "header3"]);
  await view.unmount();
});

test("Details gallery stays visible while navigating games and moving down", async t => {
  const view = await mount(t, { ready: true, count: 7 });
  let tree;
  function Details() {
    tree = view.GameDetailsPage({ game: view.games[0], games: view.games, country: "US" });
    return null;
  }
  await view.render(React.createElement(Details));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const panel = () => nodes(tree).find(n => n.props.onButtonDown).props;
  const open = () => nodes(tree).some(n => n.props.className === "dwb-strip");
  const next = () => act(async () => panel().onButtonDown({ detail: { button: 8 }, stopPropagation() {}, preventDefault() {} }));
  assert.equal(open(), true);
  await next();
  assert.equal(open(), true);
  const slot = label => nodes(tree).find(n => n.props.className === "dwb-strip-tile" &&
    n.props.children.props["aria-label"] === label)?.props.style.left;
  const width = () => nodes(tree).find(n => n.props.className === "dwb-strip-tile").props.style.width;
  const initialWidth = width();
  const initialX = slot("Game 3");
  await next();
  assert.equal(width(), initialWidth);
  const midX = slot("Game 3");
  assert.ok(midX < initialX);
  await next();
  assert.equal(width(), initialWidth);
  assert.ok(slot("Game 3") < midX);
  await act(async () => panel().onButtonDown({ detail: { button: 7 }, stopPropagation() {}, preventDefault() {} }));
  assert.equal(slot("Game 3"), midX);
  assert.equal(nodes(tree).filter(n => n.props.className === "dwb-hero").length, 5);
  await act(async () => panel().onKeyDown({ key: "ArrowDown" }));
  assert.equal(open(), true);
  assert.equal(nodes(tree).find(n => n.props["aria-current"] === true).props["aria-label"], "Game 3");
});

test("Details places neighbouring capsules in separate slots without transforms", async t => {
  const view = await mount(t, { ready: true, count: 5 });
  const previous = [window.ResizeObserver, window.getComputedStyle];
  let resize, tree;
  window.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  };
  window.getComputedStyle = () => ({ fontSize: "16px" });
  t.after(() => { [window.ResizeObserver, window.getComputedStyle] = previous; });
  const track = { clientWidth: 240, clientHeight: 48 };
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const find = name => nodes(tree).find(n => n.props.className === name);
  function Details() {
    tree = view.GameDetailsPage({ game: view.games[2], games: view.games, country: "US" });
    find("dwb-strip-track").ref.current = track;
    return null;
  }
  await view.render(React.createElement(Details));
  const check = selected => {
    const tiles = nodes(tree).filter(n => n.props.className === "dwb-strip-tile");
    const slots = tiles.map(n => n.props.style);
    for (let i = 1; i < slots.length; i++) {
      assert.ok(slots[i].left >= slots[i - 1].left + slots[i - 1].width);
    }
    const visible = tiles.filter(({ props: { style } }) =>
      style.left >= -0.01 && style.left + style.width <= track.clientWidth + 0.01);
    assert.ok(visible.length >= 3);
    const current = visible.find(n => n.props.children.props["aria-current"]);
    assert.equal(current.props.children.props["aria-label"], selected);
    assert.deepEqual(find("dwb-strip-selection").props.style, current.props.style);
  };
  check("Game 3");
  const press = button => act(async () => nodes(tree).find(n => n.props.onButtonDown).props
    .onButtonDown({ detail: { button }, stopPropagation() {}, preventDefault() {} }));
  await press(8);
  await press(8);
  check("Game 5");
  track.clientWidth = 520;
  await act(async () => resize());
  await press(7);
  check("Game 4");
});

test("Status buttons show Valve and ProtonDB ratings and still open checks and reports", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const profiles = new detailCache.DetailCache(8, 60000);
  await profiles.load("GB:1:media", async () => ({}));
  await profiles.load("GB:1:proton", async () => ({ tier: "Gold" }));
  let tree, report;
  const { GameOverview } = load("GameOverview.tsx", {
    react: React, "./utils": utils, "./steamClient": { openWebUrl: url => { report = url; } },
    "@decky/api": { call: async () => ({ category: 3, checks: [{ text: "Works", passed: true }] }) },
  });
  const game = { ...view.games[0], deckCategory: 2, tags: ["Puzzle"] };
  function Overview() {
    tree = GameOverview.type({ game, country: "GB", profiles });
    return null;
  }
  await view.render(React.createElement(Overview));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const buttons = () => React.Children.toArray(nodes(tree).find(n => n.props.className === "dwb-deck-links").props.children);
  const [deck, proton] = buttons();
  assert.equal(React.Children.toArray(deck.props.children).at(-1), "Playable");
  assert.equal(React.Children.toArray(proton.props.children).at(-1), "Gold");
  assert.notEqual(deck.props.style["--status"], proton.props.style["--status"]);
  proton.props.onClick();
  assert.equal(report, "https://www.protondb.com/app/1?device=steamDeck");
  await act(async () => deck.props.onClick());
  assert.ok(nodes(tree).some(n => n.props.className === "dwb-checks"));
  assert.equal(buttons()[0].props["aria-expanded"], true);
  await act(async () => buttons()[0].props.onClick());
  assert.equal(buttons()[0].props["aria-expanded"], false);
  assert.equal(React.Children.toArray(buttons()[0].props.children).at(-1), "Verified");
});

test("Heroic distinguishes editions, sequels and multiple stores in both filters", () => {
  const { indexHeroic } = load("heroic.ts", { react: React, "./discovery": discovery });
  const index = indexHeroic({ Epic: { titles: ["Control™", "Hades"] },
    GOG: { titles: ["Control", "Hades: Deluxe Edition"] }, Amazon: { titles: ["Control Ultimate Edition"] } });
  const games = ["Control", "Hades II", "Hades Ultimate Edition"].map((name, i) =>
    index.annotate({ appId: i + 1, name, priceCents: 1000, discountPct: 0, developers: [] }));
  assert.deepEqual(games[0].ownedOn, ["Epic", "GOG"]);
  assert.deepEqual(games[0].otherEditions, ["Amazon"]);
  assert.equal(games[1].otherEditions, undefined);
  assert.deepEqual(games[2].otherEditions, ["Epic", "GOG"]);
  assert.equal(index.owns(games[2].name), false);
  const filters = { ...defaults.filters, externalFilter: "only" };
  assert.deepEqual(utils.filterHotDeals(games, filters, 100), [games[0]]);
  assert.deepEqual(utils.filterAndSortWishlist(games, filters, "priority", 100), [games[0]]);
  assert.deepEqual(utils.filterHotDeals(games, { ...filters, externalFilter: "hide" }, 100), games.slice(1));
  assert.equal(utils.clearSingleFilter(filters, "externalFilter").externalFilter, "all");
});

test("Heroic recommendation exclusion leaves other feeds and edition matches available", async t => {
  const view = await mount(t, { ready: true, tab: "discover", count: 2 });
  const tags = ["Automation", "Base Building", "Resource Management"];
  const detailsRef = { current: null };
  const { indexHeroic } = load("heroic.ts", { react: React, "./discovery": discovery });
  for (const g of view.games) g.tags = tags;
  Object.assign(view.props, { sortMode: "for_you", detailsRef, wishlist: [{ appId: 99, name: "Factory", tags }],
    heroic: indexHeroic({ Epic: { titles: ["Game 1", "Game 2 Deluxe Edition"] } }),
    settings: { ...view.props.settings, heroicHideRecommendations: true } });
  await view.render();
  assert.deepEqual(detailsRef.current.games.map(g => g.appId), [2]);
  view.props.sortMode = "hot";
  await view.render();
  assert.equal(detailsRef.current.games.length, 2);
});

test("Media focus previews full screenshots and respects trailer autoplay and pause", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const { GameOverview } = load("GameOverview.tsx", { react: React, "./utils": utils });
  const profiles = new detailCache.DetailCache(4, 60000);
  await profiles.load("GB:1:media", async () => ({
    trailers: [{ name: "Launch", poster: "poster", sources: ["movie"] }],
    screenshots: ["full1", "full2"], thumbnails: ["small1", "small2"], description: "Explore",
  }));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const mediaRef = { current: null };
  let overview, player, action;
  const onPlayAction = label => { action = label; };
  function Preview({ autoplay = false }) {
    overview = nodes(GameOverview.type({ game: view.games[0], profiles, country: "GB", autoplay, mediaRef, onPlayAction }));
    const gallery = overview.find(n => n.type.name === "Gallery");
    player = nodes(gallery.type(gallery.props));
    return null;
  }
  await view.render(React.createElement(Preview));
  const thumbs = () => player.filter(n => n.props.className === "dwb-media-thumb");
  assert.equal(overview.find(n => n.props.className === "dwb-detail-name").props.children, "Game 1");
  assert.deepEqual(thumbs().map(n => nodes(n).find(c => c.type === "img").props.src), ["poster", "small1", "small2"]);
  await act(async () => thumbs()[1].props.onGamepadFocus());
  assert.ok(player.some(n => n.props.src === "full1"));
  await act(async () => thumbs()[2].props.onGamepadFocus());
  assert.ok(player.some(n => n.props.src === "full2"));
  assert.equal(thumbs()[2].props["aria-current"], true);
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.ok(player.some(n => n.props.src === "poster"));
  const trailer = () => player.find(n => n.type.name === "TrailerVideo");
  assert.equal(trailer(), undefined);
  await act(async () => thumbs()[0].props.onClick());
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.equal(trailer().props.playing, true);
  await view.render(React.createElement(Preview, { autoplay: true }));
  await act(async () => thumbs()[1].props.onGamepadFocus());
  assert.equal(trailer(), undefined);
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.equal(trailer().props.playing, true);
  await act(async () => trailer().props.onPlaying(false));
  await act(async () => thumbs()[0].props.onGamepadFocus());
  assert.equal(trailer().props.playing, false);
  assert.deepEqual(player.filter(n => n.props.className === "dwb-bumper").map(n => n.props.children), ["LB", "RB"]);
  assert.equal(action, "Play trailer");
  await act(async () => mediaRef.current.togglePlayback());
  assert.equal(action, "Pause trailer");
  await act(async () => mediaRef.current.togglePlayback());
  assert.equal(trailer().props.playing, false);
  await act(async () => mediaRef.current.step(-1));
  assert.equal(action, undefined);
  assert.ok(player.some(n => n.props.src === "full2"));
  await act(async () => mediaRef.current.step(1));
  assert.equal(trailer().props.playing, true);
});

test("Calendar triggers switch sections and collection tabs keep All available", async t => {
  const view = await mount(t, { ready: true });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const toolbar = () => nodes(view.page).find(n => n.type.name === "BrowserToolbar");
  const press = button => act(async () => nodes(view.page).find(n => n.props.onOptionsButton)
    .props.onButtonDown({ detail: { button }, stopPropagation() {}, preventDefault() {} }));
  const bar = extra => nodes(toolbar().type({ ...toolbar().props, ...extra })).find(n => n.props.className?.includes("dwb-feed-bar"));
  let selected;
  let openedNewDeals = false;
  const items = nodes(bar({ collections: [{ id: "abc", name: "RPGs" }], chooseCollection: id => { selected = id; }, chooseNewDeals: () => { openedNewDeals = true; } })).filter(n => n.props.onActivate);
  assert.deepEqual(items.map(n => n.props.children), ["All", "New Deals", "RPGs"]);
  items[1].props.onClick();
  assert.equal(openedNewDeals, true);
  items[2].props.onClick();
  assert.equal(selected, "abc");
  items[0].props.onActivate();
  assert.equal(selected, undefined);
  await press(8);
  assert.equal(toolbar().props.wishlistSubTab, "new_deals");
  await press(7);
  assert.equal(toolbar().props.wishlistSubTab, "all");
  await press(5);
  assert.equal(toolbar().props.activeTab, "calendar");
  assert.deepEqual(nodes(bar()).filter(n => n.props.className === "dwb-bumper").map(n => n.props.children), ["LT","RT"]);
  await press(8);
  assert.equal(toolbar().props.calendarSubTab, "recent");
  await press(7);
  assert.equal(toolbar().props.calendarSubTab, "upcoming");
  const upcoming = () => nodes(view.page).find(n => n.props.onLoadMore).props;
  const { onLoadMore, visibleLimit } = upcoming();
  await view.render();
  assert.equal(upcoming().onLoadMore, onLoadMore);
  await act(async () => onLoadMore());
  assert.equal(upcoming().visibleLimit, visibleLimit + 30);
});

test("Settings applies display and functionality choices together, supports LB/RB tabs, and guards List columns", async t => {
  const view = await mount(t, { ready:true });
  const { ViewModal } = load("ViewModal.tsx", { react:React });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  let tree, saved;
  function Settings() {
    tree = ViewModal({ initial:types.DEFAULT_VIEW, settings:types.DEFAULT_SETTINGS, onSave:async patch => { saved = patch; } });
    return null;
  }
  await view.render(React.createElement(Settings));
  const choose = data => act(async () => nodes(tree).find(n => n.props.rgOptions?.some(opt => opt.data === data)).props.onChange({data}));
  const click = name => act(async () => nodes(tree).find(n => n.props.onClick && nodes(n).some(c => React.Children.toArray(c.props.children).includes(name))).props.onClick());
  const shell = () => nodes(tree).find(n => n.props.className === "dwb-settings-shell");

  // Display tab: select 4 columns and Main + Extras HLTB style
  await click("4");
  await click("Main + Extras");

  // Switching to List disables Cards per row pills, switching back re-enables them
  await click("List");
  const col4InList = nodes(tree).find(n => n.props.onClick && nodes(n).some(c => React.Children.toArray(c.props.children).includes("4")));
  assert.equal(col4InList.props["aria-disabled"], true);
  await click("Grid");

  // Switch to Functionality tab via RB bumper
  await act(async () => {
    shell().props.onButtonDown({ detail: { button: 6, is_repeat: false }, preventDefault() {}, stopPropagation() {} });
  });
  await choose("GB");
  await click("Steam & GOG");
  await choose("priority");
  await click("Auto-fetch HLTB times");
  const clickInGroup = (groupLabel, optionLabel) => act(async () => {
    const group = nodes(tree).find(n => n.props["aria-label"] === groupLabel);
    assert.ok(group, "Missing settings group " + groupLabel);
    const pill = nodes(group).find(n => n.props.onClick && nodes(n).some(c => React.Children.toArray(c.props.children).includes(optionLabel)));
    assert.ok(pill, "Missing pill " + optionLabel + " in " + groupLabel);
    pill.props.onClick();
  });
  await clickInGroup("Show in New Deals", "Any price drop");
  await clickInGroup("Notify on open", "All-time low");
  assert.equal(saved, undefined);
  await click("Apply");
  assert.deepEqual(saved, { cardView:types.DEFAULT_VIEW, cardsPerRow:4, country:"GB", itadDrmFilter:"steam_gog",
    hltbDisplay:"main_extra", defaultSort:"priority", autoFetchHltb:false,
    newDealsFilter:"any", newDealsNotify:"all_time_low" });
});

test("skips hidden Metacritic requests on Wishlist and Discover when field and filter are off", async (t) => {
  const wishlist = await mount(t, { tab: "wishlist", showMc: false });
  assert.deepEqual(wishlist.pending.map((r) => r.method), ["fetch_hltb_batch"]);
  const discover = await mount(t, { tab: "discover", showMc: false });
  assert.deepEqual(discover.pending.map((r) => r.method), ["fetch_hltb_batch"]);
});

test("Discover respects disabled autoFetchHltb even when sorted by Shortest to Beat", async (t) => {
  const view = await mount(t, { tab: "discover", autoFetchHltb: false, order: "hltb_asc", showMc: false });
  assert.equal(view.pending.length, 0);
});

test("Discover Load More failure preserves existing cards and shows inline Retry", async (t) => {
  const view = await mount(t, { tab: "discover", ready: true, hasMore: true, failAppend: true });
  const nodes = (el) => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const loadMoreBtn = () => nodes(view.page).find((n) => n.props?.onClick &&
    React.Children.toArray(n.props.children).some((c) => typeof c === "string" && (c.includes("Load More") || c.includes("Retry Load More"))));
  assert.equal(view.items().length, 29);
  await act(async () => loadMoreBtn().props.onClick());
  assert.equal(view.items().length, 29);
  assert.ok(nodes(view.page).some((n) => React.Children.toArray(n.props.children).includes("Backend unavailable")));
  assert.ok(loadMoreBtn().props.children.includes("Retry Load More"));
});

test("Discover ignore restores card when both local DB and Steam fail", async (t) => {
  const view = await mount(t, { tab: "discover", ready: true, failIgnore: true });
  const nodes = (el) => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const firstCard = nodes(view.page).find((n) => n.props?.onRemoveOrIgnore);
  assert.equal(view.items().length, 29);
  await act(async () => firstCard.props.onRemoveOrIgnore(firstCard.props.game));
  await act(async () => view.modal.props.onSelect("not_interested"));
  assert.equal(view.items().length, 29);
  assert.ok(view.items().some((g) => g.appId === firstCard.props.game.appId));
});

test("Discover keeps onRate stable across renders and disables onAdd in readOnly mode", async (t) => {
  const view = await mount(t, { tab: "discover", ready: true });
  const nodes = (el) => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  view.props.onRate = async () => true;
  view.props.readOnly = true;
  await view.render();
  const card1 = nodes(view.page).find((n) => n.props?.game);
  assert.equal(card1.props.onAdd, undefined);
  assert.equal(card1.props.discover, true);
  const firstOnRate = card1.props.onRate;
  assert.equal(typeof firstOnRate, "function");
  await view.render();
  const card2 = nodes(view.page).find((n) => n.props?.game);
  assert.equal(card2.props.onRate, firstOnRate);
});

test("indexHeroic caches annotated game references via WeakMap", () => {
  const { indexHeroic } = load("heroic.ts", { "./discovery": discovery, "@decky/api": { call: async () => ({}) } });
  const index = indexHeroic({ Epic: { status: "ready", titles: ["Sample Game"] } });
  const game = { appId: 1, name: "Sample Game" };
  const first = index.annotate(game);
  const second = index.annotate(game);
  assert.equal(first, second);
  assert.deepEqual(first.ownedOn, ["Epic"]);
});

test("library titles refresh the dynamic store when called first after an account switch", t => {
  let account = "76561198000000001";
  const original = window.dynamicStore;
  t.after(() => { window.dynamicStore = original; });
  const store = load("steamStore.ts", {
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
  const store = load("steamStore.ts", { "./steamTransport": { detectCurrentSteamId: () => account } });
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
  const store = load("steamStore.ts", { "./steamTransport": { detectCurrentSteamId: () => account } });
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
    const store = load("steamStore.ts", { "./steamTransport": { detectCurrentSteamId: () => account } });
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
  const storeMod = load("steamStore.ts", {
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

test("Discover filter count shares For You, Ending Soon, and Heroic Owned-only eligibility", () => {
  const { selectDiscoverFeedGames } = load("HotDealsTab.tsx", {
    react: React,
    "@decky/api": { call: async () => ({}), toaster: { toast() {} } },
    "@decky/ui": new Proxy({}, { get: () => "div" }),
    "./discovery": discovery,
    "./utils": utils,
    "./uiStateCache": ui,
    "./metadata": { useBatchQueue: () => false, useCardMetadata: () => ({}), useMetadataUpdates: () => ({}) },
    "./GameCard": { GameCard: "div" },
    "./IgnoreReasonModal": { IgnoreReasonModal: "div" },
    "./gamepadFocus": { focusGamepadElement: () => {} },
    "./steamFamily": { collectAppStoreOverviews: () => [], getAppStoreObject: () => null },
    "./steamClient": {},
  });
  const now = 1800000000;
  const source = { appId: 1, name: "Hades", tags: ["Roguelike", "Hack and Slash", "Isometric"], priority: 1 };
  const matchUnowned = {
    appId: 10, name: "Dead Cells", tags: ["Roguelike", "Hack and Slash", "Isometric"],
    country: "US", priceCents: 999, originalPriceCents: 1999, discountPct: 50,
    discountEndDate: now + 3600, isFree: false, isComingSoon: false, deckCategory: 3,
    developers: [], publishers: [], reviewPercent: 95, reviewCount: 5000, itad: null,
  };
  const matchHeroicOwned = { ...matchUnowned, appId: 11, name: "Curse of the Dead Gods", ownedOn: ["Epic"] };
  const unrelatedNoExpiry = {
    ...matchUnowned, appId: 12, name: "Tractor Sim", tags: ["Farming", "Driving"], discountEndDate: null,
  };
  const pool = [matchUnowned, matchHeroicOwned, unrelatedNoExpiry];
  const baseFilters = ui.createResetFilters();

  // For You with heroicHideRecommendations hides Epic-owned match unless externalFilter === "only"
  const forYouDefault = selectDiscoverFeedGames(pool, baseFilters, now, {
    sortMode: "for_you", personal: true, sources: [source], heroicHideRecommendations: true,
  });
  assert.deepEqual(forYouDefault.orderedBase.map((g) => g.appId), [10]);

  const forYouHeroicOnly = selectDiscoverFeedGames(pool, { ...baseFilters, externalFilter: "only" }, now, {
    sortMode: "for_you", personal: true, sources: [source], heroicHideRecommendations: true,
  });
  assert.deepEqual(forYouHeroicOnly.orderedBase.map((g) => g.appId), [11]);

  // Ending Soon excludes games without a future expiry
  const endingSoon = selectDiscoverFeedGames(pool, baseFilters, now, {
    sortMode: "ending_soon", personal: false, sources: [],
  });
  assert.deepEqual(endingSoon.orderedBase.map((g) => g.appId), [10, 11]);
});

test("ReleaseCalendarTab paginates large upcoming lists while preserving full section counts", async (t) => {
  const { ReleaseCalendarTab } = load("ReleaseCalendarTab.tsx", {
    react: React,
    "@decky/ui": new Proxy({}, { get: () => "div" }),
    "./gamepadFocus": { focusGamepadElement: () => {} },
    "./GameCard": { GameCard: "article" },
    "./steamClient": { openSteamStorePage: () => {} },
    "./uiStateCache": ui,
    "./utils": utils,
  });
  const items = Array.from({ length: 45 }, (_, i) => ({
    appId: 1000 + i, name: `Upcoming ${i + 1}`, country: "US", isComingSoon: true,
  }));
  const sections = [{ key: "2027-01", title: "January 2027", kind: "month", items }];
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(async () => { await act(async () => root.unmount()); });

  let limit = 30;
  let rendered;
  const Harness = () => {
    rendered = ReleaseCalendarTab.type({
      sections, nowEpochSec: 1800000000, country: "US", hltbDisplay: "main",
      view: types.DEFAULT_VIEW, cardsPerRow: 3, visibleLimit: limit,
      onLoadMore: () => { limit += 30; },
      onOpenDetails: () => {},
    });
    return null;
  };
  await act(async () => root.render(React.createElement(Harness)));
  const walk = (el) => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(walk)] : [];
  const allNodes = walk(rendered);
  const cards = allNodes.filter((n) => n.type === "article");
  assert.equal(cards.length, 30);
  // Full section count badge (45) and Load More (30 of 45) are preserved
  assert.ok(allNodes.some((n) => n.props?.children === 45));
  assert.ok(allNodes.some((n) => Array.isArray(n.props?.children) && n.props.children.join("").includes("Load More (30 of 45)")));
  // Clicking Load More reveals the remaining 15 cards
  const loadMoreBtn = allNodes.find((n) => Array.isArray(n.props?.children) && n.props.children.join("").includes("Load More"));
  await act(async () => {
    loadMoreBtn.props.onClick();
    root.render(React.createElement(Harness));
  });
  assert.equal(walk(rendered).filter((n) => n.type === "article").length, 45);
});

test("boundary clock catches up after Details and wake, then reschedules for Discover", async (t) => {
  let clock = new Date(2026, 11, 13, 10).getTime();
  t.mock.method(Date, "now", () => clock);
  let wake;
  const original = globalThis.SteamClient;
  globalThis.SteamClient = { System: { RegisterForOnResumeFromSuspend(fn) {
    wake = fn;
    return { unregister() { wake = undefined; } };
  } } };
  t.after(() => { globalThis.SteamClient = original; });
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  let nextId = 1;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextId++;
    scheduled.push({ id, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduled.find((e) => e.id === id);
    if (entry) entry.cleared = true;
  };
  t.after(() => {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  });

  Object.assign(ui.uiStateCache, structuredClone(defaults));
  const { useWishlistData } = load("useWishlistData.ts", {
    react: React,
    "@decky/api": { call: async () => ({ status: "ok", items: [], country: "US" }) },
    "./steamClient": {
      clearSteamClientCaches: () => {},
      detectCountryCode: async () => "US",
      detectCurrentSteamId: () => "",
      fetchSteamFamilyLibrary: async () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientFamilyLibrary: () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientWishlistAppIds: () => [],
    },
    "./uiStateCache": ui,
    "./utils": utils,
  });

  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(async () => { await act(async () => root.unmount()); });
  let pageTime;
  const Probe = ({ paused }) => { pageTime = useWishlistData(paused).nowEpochSec; return null; };
  const render = paused => act(async () => root.render(React.createElement(Probe, { paused })));
  await render(false);
  await render(true);
  assert.equal(wake, undefined);
  clock += 7200000;
  await render(false);
  assert.equal(pageTime, clock / 1000);
  clock += 7200000;
  await act(async () => wake());
  assert.equal(pageTime, clock / 1000);

  const activeBefore = scheduled.filter((e) => !e.cleared);
  assert.ok(activeBefore.length >= 1);
  assert.ok(activeBefore.at(-1).ms > 10 * 60 * 1000);

  // Discover loads a deal expiring in 2 minutes -> timer reschedules immediately
  const soon = Math.floor(Date.now() / 1000) + 120;
  ui.uiStateCache.hotDealsItems = [{
    appId: 777, name: "Flash Deal", discountPct: 50, discountEndDate: soon,
  }];
  ui.notifyHotDealsItemsChanged();

  const activeAfter = scheduled.filter((e) => !e.cleared);
  assert.equal(activeAfter.length, 1);
  assert.ok(activeAfter[0].ms <= 125_000 && activeAfter[0].ms >= 100_000);

  // A newly discovered expiry may already be behind wall time without a pause.
  clock += 60000;
  ui.uiStateCache.hotDealsItems = [{ discountPct: 50, discountEndDate: pageTime + 30 }];
  await act(async () => ui.notifyHotDealsItemsChanged());
  assert.equal(pageTime, clock / 1000);
  assert.ok(scheduled.filter(e => !e.cleared).at(-1).ms > 1000);
});

test("Discover defers scroll restoration until stale cached cards have refreshed", async t => {
  const previous = [window.requestAnimationFrame, window.cancelAnimationFrame];
  window.requestAnimationFrame = () => 1;
  window.cancelAnimationFrame = () => {};
  t.after(() => { [window.requestAnimationFrame, window.cancelAnimationFrame] = previous; });
  const container = { scrollTop: 1200 };
  const view = await mount(t, {
    tab: "discover", ready: true,
    initialCache: {
      hotDealsItems: [{ appId: 99, name: "Stale deal", discountPct: 50 }],
      hotDealsRequestKey: JSON.stringify(["US", "hot", 100, false, "key", [], "all"]),
      hotDealsFetchedAt: Date.now() - 600000, hotDealsScrollTop: 780,
    },
    discoverProps: {
      scrollContainerRef: { current: container },
      onSummaryChange: ({ loading }) => { if (loading) container.scrollTop = 0; },
    },
  });
  assert.equal(view.feedCalls.length, 1);
  assert.equal(container.scrollTop, 780);
  await view.unmount();
});

test("Discover does not reset scroll position to 0 after subsequent HLTB batch updates", async (t) => {
  const view = await mount(t, { tab: "discover", ready: false, showMc: false });
  const container = { scrollTop: 950 };
  view.props.scrollContainerRef.current = container;
  await view.render();
  // Initial restore already ran during mount; user scrolled to 950
  container.scrollTop = 950;
  // Trigger a length filter / HLTB update that changes visibleDeals.length
  view.props.filters = { ...view.props.filters, lengthFilter: "short" };
  await view.render();
  await view.finish("hltb");
  assert.equal(container.scrollTop, 950);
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

  const storeMod = load("steamStore.ts", {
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

test("Discover recalculates owned edition exclusions once library hydration completes", async (t) => {
  Object.assign(ui.uiStateCache, structuredClone(defaults));
  let hydratedLibrary = [];
  let dealsDeferred = Promise.withResolvers();
  const modules = {
    react: React,
    "@decky/api": {
      toaster: { toast() {} },
      call: async (method) => {
        if (method === "get_hot_deals") return dealsDeferred.promise;
        return { results: {} };
      },
    },
    "@decky/ui": new Proxy({}, { get: () => "div" }),
    "./utils": utils,
    "./uiStateCache": ui,
    "./discovery": discovery,
    "./gamepadFocus": { focusGamepadElement: () => {} },
    "./GameCard": { GameCard: "article" },
    "./IgnoreReasonModal": { IgnoreReasonModal: "div" },
    "./metadata": {
      useBatchQueue: () => false,
      useCardMetadata: () => ({ hltbRunning: false, mcRunning: false }),
      useMetadataUpdates: () => ({ mergeHltbUpdates: () => {}, mergeMetacriticUpdates: () => {} }),
    },
    "./steamFamily": { getAppStoreObject: () => null, collectAppStoreOverviews: () => [] },
    "./steamClient": {
      clearSteamClientCaches: () => {},
      detectCurrentSteamId: () => "76561198000000001",
      fetchSteamIgnoredAppIds: async () => [],
      fetchSteamUserGameInterestState: async () => null,
      addAppToSteamWishlist: async () => ({ synced: true, method: "cm" }),
      ignoreAppInSteamClient: async () => ({ synced: true, method: "dyn" }),
      openSteamStorePage: () => {},
      readClientExcludedAppIds: () => [],
      libraryTitles: () => hydratedLibrary,
      createClientExclusionChecker: () => () => false,
    },
  };
  const { HotDealsTab } = load("HotDealsTab.tsx", modules);
  const unexcludedItemsRef = { current: [] };
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(async () => { await act(async () => root.unmount()); });

  const props = {
    wishlistAppIds: [],
    wishlist: [],
    familyLibrary: { inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} },
    country: "US",
    settings: {
      ...types.DEFAULT_SETTINGS,
      itadApiKey: "example",
    },
    hltbDisplay: "main",
    cardsPerRow: 3,
    refreshNonce: 0,
    sortMode: "hot",
    order: "default",
    nowEpochSec: 1800000000,
    filters: ui.createResetFilters(),
    includeFamilyGames: false,
    hasActiveFilters: false,
    onResetFilters: () => {},
    unexcludedItemsRef,
    scrollContainerRef: { current: { scrollTop: 0 } },
    onOpenDetails: () => {},
    onGameWishlisted: () => {},
  };

  const Harness = () => {
    HotDealsTab(props);
    return null;
  };

  // Mount while Steam library has not hydrated yet (`loading` is true)
  await act(async () => root.render(React.createElement(Harness)));
  // Library hydrates before deals response completes (`loading` transitions true -> false)
  hydratedLibrary = ["Control"];
  await act(async () => {
    dealsDeferred.resolve({
      status: "ok",
      items: [
        { appId: 10, name: "Control Ultimate Edition", country: "US", discountPct: 50, priceCents: 999, originalPriceCents: 1999, isComingSoon: false, deckCategory: 3, developers: [], reviewPercent: 90, reviewCount: 1000, itad: null },
        { appId: 11, name: "Hades", country: "US", discountPct: 50, priceCents: 999, originalPriceCents: 1999, isComingSoon: false, deckCategory: 3, developers: [], reviewPercent: 98, reviewCount: 5000, itad: null },
      ],
      hasMore: false,
      nextOffset: 2,
      excludedCount: 0,
    });
    await Promise.resolve();
  });

  assert.deepEqual(unexcludedItemsRef.current.map((g) => g.appId), [11]);
});

test("boundary clock schedules 30-, 90-, and 365-day release-date filter thresholds", async (t) => {
  let clock = new Date(2026, 11, 13, 10, 0, 0).getTime();
  t.mock.method(Date, "now", () => clock);
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  let nextId = 1;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextId++;
    scheduled.push({ id, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduled.find((e) => e.id === id);
    if (entry) entry.cleared = true;
  };
  t.after(() => {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  });

  const nowSec = clock / 1000;
  const DAY = 86400;
  const leavingRecentGame = { appId: 1, name: "Leaving Recent", discountPct: 0, releaseDate: nowSec - (30 * DAY - 61) };

  Object.assign(ui.uiStateCache, structuredClone(defaults));
  const { computeNextClockBoundary, useWishlistData } = load("useWishlistData.ts", {
    react: React,
    "@decky/api": {
      call: async (method) =>
        method === "get_settings"
          ? types.DEFAULT_SETTINGS
          : { status: "ok", items: [leavingRecentGame], country: "US" },
    },
    "./steamClient": {
      clearSteamClientCaches: () => {},
      detectCountryCode: async () => "US",
      detectCurrentSteamId: () => "",
      fetchSteamFamilyLibrary: async () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientFamilyLibrary: () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientWishlistAppIds: () => [],
    },
    "./uiStateCache": ui,
    "./utils": utils,
  });

  // Direct checks for 30-, 90-, and 365-day release-age boundaries
  assert.equal(computeNextClockBoundary([leavingRecentGame], [], nowSec), nowSec + 61);
  assert.equal(computeNextClockBoundary([{ appId: 2, releaseDate: nowSec - (90 * DAY - 120) }], [], nowSec), nowSec + 120);
  assert.equal(computeNextClockBoundary([{ appId: 3, releaseDate: nowSec - (365 * DAY - 180) }], [], nowSec), nowSec + 180);

  // Hook schedules ~61.25s instead of waiting an hour for a game leaving the 30-day Recent window
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(async () => { await act(async () => root.unmount()); });
  const Probe = () => { useWishlistData(false); return null; };
  await act(async () => root.render(React.createElement(Probe)));

  const active = scheduled.filter((e) => !e.cleared);
  assert.equal(active.length, 1);
  assert.ok(active[0].ms >= 61_000 && active[0].ms <= 62_000, `expected ~61.25s delay, got ${active[0].ms}ms`);
});

test("wishlist mutations abort before sending RPC when account switches during transport.MakeReady", async (t) => {
  const origDynamicStore = window.dynamicStore;
  t.after(() => { window.dynamicStore = origDynamicStore; });

  let accountId = "76561198000000001";
  const makeReadyQueue = [];
  let sendCalls = 0;
  let svcCalls = 0;

  const storeMod = load("steamStore.ts", {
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

  const storeMod = load("steamStore.ts", {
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

test("Bumper tab switches and Calendar triggers keep focused toolbar controls visible instead of scrolling off-screen", async (t) => {
  const view = await mount(t, { ready: true });
  const cache = ui.uiStateCache;
  const nodes = (el) => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const rootNode = () => nodes(view.page).find((n) => n.props.onOptionsButton);
  const tabChips = [{ isConnected: true, focus() {} }, { isConnected: true, focus() {} }, { isConnected: true, focus() {} }];
  const feedChips = [{ isConnected: true, focus() {} }, { isConnected: true, focus() {} }];
  const container = {
    scrollTop: 900,
    querySelectorAll: (sel) => (sel.includes("dwb-feed-bar") ? feedChips : tabChips),
  };
  rootNode().ref.current = container;

  cache.scrollTop = 1200;
  cache.calendarScrollTop = 800;
  cache.recentScrollTop = 650;
  cache.hotDealsScrollTop = 780;

  const press = (button) => act(async () => rootNode().props.onButtonDown({
    detail: { button, is_repeat: false },
    stopPropagation() {},
    preventDefault() {},
  }));

  // Wishlist -> Discover via RB keeps toolbar visible (scrollTop = 0)
  await press(6);
  assert.equal(cache.activeTab, "hot_deals");
  assert.equal(container.scrollTop, 0);

  // Discover -> Calendar via RB keeps toolbar visible even with saved calendarScrollTop
  container.scrollTop = 400;
  await press(6);
  assert.equal(cache.activeTab, "calendar");
  assert.equal(container.scrollTop, 0);

  // Calendar Upcoming -> Recent via RT keeps focused subtab chip visible even with saved recentScrollTop
  container.scrollTop = 500;
  await press(8);
  assert.equal(cache.calendarSubTab, "recent");
  assert.equal(container.scrollTop, 0);

  // Calendar -> Wishlist via RB keeps toolbar visible even with saved scrollTop
  container.scrollTop = 450;
  await press(6);
  assert.equal(cache.activeTab, "wishlist");
  assert.equal(container.scrollTop, 0);

  // Wishlist All -> New Deals via RT keeps focused subtab chip visible
  container.scrollTop = 300;
  await press(8);
  assert.equal(cache.wishlistSubTab, "new_deals");
  assert.equal(container.scrollTop, 0);
});

async function renderV2(t, file, component, props, api, client = {}) {
  const modules = { react: React, "./utils": utils, "@decky/api": { call: api },
    "./steamClient": { detectCurrentSteamId: () => "76561198000000001", ownedSteamIds: () => new Set([2]), ...client } };
  const render = load(file, modules)[component];
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => root.unmount()));
  let tree;
  function Page() { tree = render(props); return null; }
  await act(async () => root.render(React.createElement(Page)));
  const nodes = e => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(nodes)] : [];
  const text = e => React.isValidElement(e) ? React.Children.toArray(e.props.children).map(text).join("") : String(e);
  return { content: () => text(tree), click: async label => {
    const item = nodes(tree).find(n => n.props.onClick && text(n).includes(label));
    assert.ok(item, "Missing " + label + " in " + text(tree));
    await act(async () => { await item.props.onClick(); });
  } };
}

test("Waitlist reviews only unique unowned additions, with explicit confirmation in each direction", async t => {
  const writes = [];
  const api = async (method, account, action, values) => {
    assert.equal(method, "waitlist");
    if (action !== "list") { writes.push([action, values]); return { saved: true }; }
    return { matches: { 1: "a", 5: "e" }, items: [
      { id: "a", title: "Both", apps: [1] }, { id: "b", title: "Owned", apps: [2] },
      { id: "c", title: "Only ITAD", apps: [3] }, { id: "d", title: "Ambiguous", apps: [4, 6] },
    ] };
  };
  const ui = await renderV2(t, "Waitlist.tsx", "Waitlist", {
    games: [{ appId: 1, name: "Both" }, { appId: 5, name: "Export" }]
  }, api, { addAppToSteamWishlist: async i => { writes.push(["Steam", i]); return { synced: true }; } });
  await ui.click("Add to Steam · 1");
  assert.deepEqual(writes, []);
  await ui.click("Confirm add to steam");
  assert.deepEqual(writes, [["Steam", 3]]);
  await ui.click("Add to ITAD · 1");
  await ui.click("Confirm add to itad");
  assert.deepEqual(writes[1], ["add", [5]]);
});

test("bundle view separates set pricing and identifies matches within a tier", async t => {
  const game = { appId: 5, steamOptions: [{ bundle: true, set: false, id: 50, name: "Set", price: "£99" }] };
  const ui = await renderV2(t, "Bundles.tsx", "Bundles", { game, country: "GB", configured: true, games: [] },
    async () => [{ id: 1, title: "Bundle", page: { name: "Shop" }, url: "https://example.org/",
      tiers: [{ games: [{ id: "x", title: "Target", selected: true, appIds: [5] }],
        price: { amountInt: 1200, currency: "GBP" } }] }]);
  assert.match(ui.content(), /Check your price on Steam/);
  assert.doesNotMatch(ui.content(), /£99/);
  assert.match(ui.content(), /£12.00/);
  assert.match(ui.content(), /♥ Target/);
});

test("Steam search marks owned and wishlisted games and opens details for DLC on request", async t => {
  let opened;
  const ui = await renderV2(t, "StoreSearch.tsx", "StoreSearch", {
    initial: "game", country: "GB", games: [{ appId: 1 }], open: g => { opened = g.appId; }
  }, async () => [{ appId: 1, name: "Game" }, { appId: 2, name: "Owned game" }, { appId: 3, name: "Extra", isDlc: true }]);
  assert.match(ui.content(), /Wishlisted/);
  assert.match(ui.content(), /Owned/);
  assert.doesNotMatch(ui.content(), /Extra/);
  await ui.click("DLC · Off");
  await ui.click("Extra");
  assert.equal(opened, 3);
});

test("Game Details Steam Reviews and Metacritic tabs load, filter, paginate, and reveal spoilers", async (t) => {
  const calls = [];
  const openedUrls = [];
  const detailCacheMod = load("detailCache.ts", { react: React });
  const api = async (method, ...args) => {
    calls.push([method, ...args]);
    if (method === "get_steam_reviews") {
      const [, sort, sentiment, deckOnly, cursor] = args;
      if (cursor === "cur-2") {
        return {
          status: "ok",
          summary: { label: "Very Positive", totalPositive: 95, totalNegative: 5, totalReviews: 100, percentPositive: 95 },
          reviews: [{
            id: "rev-2", recommended: false, text: "Second page review.", createdAt: 1700000100,
            playtimeHours: 4.5, playtimeAtReviewHours: 4.5, votesUp: 1, votesFunny: 0,
            earlyAccess: false, receivedFree: false, steamDeck: deckOnly,
          }],
          cursor: null,
          hasMore: false,
        };
      }
      return {
        status: "ok",
        summary: { label: "Very Positive", totalPositive: 95, totalNegative: 5, totalReviews: 100, percentPositive: 95 },
        reviews: [{
          id: "rev-1", recommended: true,
          text: deckOnly ? "Locked 60fps on Steam Deck." : `Steam review (${sort}/${sentiment}).`,
          createdAt: 1700000000, playtimeHours: 32.4, playtimeAtReviewHours: 20.0,
          votesUp: 12, votesFunny: 2, earlyAccess: false, receivedFree: false, steamDeck: deckOnly,
        }],
        cursor: "cur-2",
        hasMore: true,
      };
    }
    if (method === "get_metacritic_reviews") {
      const [, , kind] = args;
      if (kind === "user") {
        return {
          status: "ok",
          kind: "user",
          pageUrl: "https://www.metacritic.com/game/hades/user-reviews/?platform=pc",
          summary: { score: 8.9, sentiment: "Generally favorable", positiveCount: 400, mixedCount: 20, negativeCount: 10, reviewCount: 430 },
          reviews: [{
            id: "u1", source: "PlayerOne", author: null, score: 9, quote: "Hidden ending twist!",
            date: "2026-02-01", url: null, spoiler: true, platform: "PC",
          }],
        };
      }
      return {
        status: "ok",
        kind: "critic",
        pageUrl: "https://www.metacritic.com/game/hades/critic-reviews/?platform=pc",
        summary: { score: 93, sentiment: "Universal acclaim", positiveCount: 40, mixedCount: 0, negativeCount: 0, reviewCount: 40 },
        reviews: [{
          id: "c1", source: "IGN", author: "Critic Name", score: 90, quote: "An instant roguelike classic.",
          date: "2020-09-17", url: "https://ign.example/hades", spoiler: false, platform: "PC",
        }],
      };
    }
    return {};
  };

  const renderPanel = async (component, props) => {
    const mods = {
      react: React,
      "./utils": utils,
      "./detailCache": detailCacheMod,
      "@decky/api": { call: api },
      "./steamClient": { openWebUrl: (url) => openedUrls.push(url) },
    };
    const render = load("GameReviews.tsx", mods)[component];
    const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
    t.after(() => act(async () => root.unmount()));
    let tree;
    function Host() { tree = render(props); return null; }
    await act(async () => root.render(React.createElement(Host)));
    const allNodes = (e) => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(allNodes)] : [];
    const text = (e) => React.isValidElement(e) ? React.Children.toArray(e.props.children).map(text).join("") : String(e ?? "");
    return {
      content: () => text(tree),
      click: async (label) => {
        const item = allNodes(tree).find((n) => n.props.onClick && text(n).includes(label));
        assert.ok(item, "Missing " + label + " in " + text(tree));
        await act(async () => { await item.props.onClick(); });
      },
    };
  };

  // Steam Reviews panel: loads page 1, filters to Steam Deck, paginates page 2
  const steamCache = new detailCacheMod.DetailCache(8, 60_000, (r) => r.status === "ok");
  const steamUi = await renderPanel("SteamReviewsPanel", {
    appId: 1145360, cache: steamCache, reviewPercent: 98, reviewCount: 250000, reviewLabel: "Overwhelmingly Positive",
  });
  assert.match(steamUi.content(), /Steam review \(helpful\/all\)/);
  await steamUi.click("Steam Deck");
  assert.match(steamUi.content(), /Locked 60fps on Steam Deck/);
  await steamUi.click("Load more reviews");
  assert.match(steamUi.content(), /Second page review/);

  // Metacritic panel: shows critic review, opens article URL, switches to Users and reveals spoiler
  const mcCache = new detailCacheMod.DetailCache(8, 60_000, (r) => r.status !== "error");
  const mcUi = await renderPanel("MetacriticReviewsPanel", {
    appId: 1145360, mcScore: 93, mcUrl: "https://www.metacritic.com/game/pc/hades", cache: mcCache,
  });
  assert.match(mcUi.content(), /An instant roguelike classic/);
  await mcUi.click("IGN");
  assert.equal(openedUrls[0], "https://ign.example/hades");
  await mcUi.click("Users");
  assert.match(mcUi.content(), /Spoiler warning/);
  assert.doesNotMatch(mcUi.content(), /Hidden ending twist/);
  await mcUi.click("PlayerOne");
  assert.match(mcUi.content(), /Hidden ending twist/);
  assert.ok(calls.some(([m]) => m === "get_steam_reviews"));
  assert.ok(calls.some(([m]) => m === "get_metacritic_reviews"));
});

test("New Deals uses Unseen/24h/7d/30d LB/RB tabs, auto-marks seen on Unseen, filters by setting, and hides ended deals", async (t) => {
  const changesMod = load("changes.ts", { "./utils.ts": utils });
  const typesMod = load("types.ts", {});
  function FakeGameCard(props) {
    return React.createElement(
      "div",
      { "data-testid": `card-${props.game.appId}`, onClick: () => props.onOpenDetails(props.game) },
      props.game.name
    );
  }

  const toasts = [];
  const { ChangeLog, useJournal } = load("ChangeLog.tsx", {
    react: React,
    "./GameCard": { GameCard: FakeGameCard },
    "./gamepadFocus": { focusGamepadElement() {} },
    "./types": typesMod,
    "./userData": { readDocument: async () => ({ revision: 1, data: changesMod.emptyJournal() }), writeDocument: async () => {} },
    "./changes": changesMod,
    "./utils": utils,
    "@decky/api": { toaster: { toast(msg) { toasts.push(msg); } } },
  });

  const now = Date.now();
  const DAY_MS = 86400_000;
  const games = [
    { appId: 10, name: "Hades", country: "US", priceCents: 999, discountPct: 60, releaseDate: 1600000000, isComingSoon: false },
    { appId: 20, name: "Celeste", country: "US", priceCents: 499, discountPct: 75, releaseDate: 1516838400, isComingSoon: false },
    { appId: 30, name: "Last 7d Deal", country: "US", priceCents: 1499, discountPct: 50, releaseDate: 1500000000, isComingSoon: false },
    { appId: 40, name: "Last 30d Deal", country: "US", priceCents: 1999, discountPct: 50, releaseDate: 1500000000, isComingSoon: false },
    { appId: 50, name: "Ended Sale", country: "US", priceCents: 2999, discountPct: 0, releaseDate: 1500000000, isComingSoon: false },
  ];
  let logState = {
    seen: now - 3600_000,
    previous: {},
    events: [
      { appId: 10, name: "Hades", kind: "Price drops", at: now - 1000, description: "$19.99 → $9.99 · Steam", priceCents: 999, currency: "USD", historicalLow: true, notable: true },
      { appId: 10, name: "Hades", kind: "Price drops", at: now - 2000, description: "Older duplicate event", priceCents: 1199, currency: "USD" },
      { appId: 999, name: "Removed Game", kind: "Price drops", at: now - 1500, description: "No longer wishlisted", priceCents: 999, currency: "USD", historicalLow: true, notable: true },
      { appId: 50, name: "Ended Sale", kind: "Price drops", at: now - 1800, description: "$29.99 → $14.99 · Steam", priceCents: 1499, currency: "USD", historicalLow: true, notable: true },
      { appId: 20, name: "Celeste", kind: "Price drops", at: now - 3000, description: "$19.99 → $4.99 · Steam", priceCents: 499, currency: "USD" },
      { appId: 30, name: "Last 7d Deal", kind: "Releases", at: now - 500, description: "Non-price event ignored" },
      { appId: 30, name: "Last 7d Deal", kind: "Price drops", at: now - 3 * DAY_MS, description: "3 days ago", priceCents: 1499, currency: "USD", nearLow: true, notable: true },
      { appId: 40, name: "Last 30d Deal", kind: "Price drops", at: now - 15 * DAY_MS, description: "15 days ago", priceCents: 1999, currency: "USD", nearLow: true, notable: true },
    ],
  };

  let seenUpdates = 0;
  let rerender;
  const gamesRef = { current: [] };
  const opened = [];
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => root.unmount()));

  let captured;
  function Capture({ filterMode = "any" }) {
    const [, bump] = React.useState(0);
    rerender = () => bump(n => n + 1);
    const journal = {
      log: logState,
      error: false,
      update: (fn) => {
        seenUpdates += 1;
        logState = fn(logState);
        bump(n => n + 1);
      },
      unseen: 0,
    };
    captured = ChangeLog({
      journal,
      games,
      filterMode,
      country: "GB",
      hltbDisplay: "main",
      cardsPerRow: 2,
      nowEpochSec: Math.floor(now / 1000),
      open: (g) => opened.push(g.appId),
      gamesRef,
    });
    return null;
  }
  await act(async () => root.render(React.createElement(Capture, { filterMode: "any" })));

  const allNodes = (e) => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(allNodes)] : [];
  const text = (e) => React.isValidElement(e) ? React.Children.toArray(e.props.children).map(text).join("") : String(e ?? "");
  const cardProps = () => allNodes(captured).filter((n) => n.type === FakeGameCard).map((n) => n.props);
  const tabLabels = () => allNodes(captured).filter((n) => typeof n.props?.className === "string" && n.props.className.includes("dwb-deals-tab") && !n.props.className.includes("dwb-deals-tabs") && !n.props.className.includes("dwb-deals-tab-list")).map((n) => text(n));
  const shellNode = () => allNodes(captured).find((n) => n.props?.className === "dwb-new-deals-shell");

  // Opening Unseen automatically marks everything as seen once while keeping unseen deals visible for this visit
  assert.equal(seenUpdates, 1);
  assert.equal(logState.seen, now - 1000);
  // Deduplicates Hades, skips removed appId 999 and ended sale appId 50, omits 3-day/15-day deals from Unseen
  assert.deepEqual(cardProps().map((c) => c.game.appId), [10, 20]);
  assert.deepEqual(gamesRef.current.map((g) => g.appId), [10, 20]);
  assert.equal(cardProps()[0].country, "GB");
  assert.ok(allNodes(captured).some((n) => n.props?.style?.gridTemplateColumns === "repeat(2, minmax(0, 1fr))"));
  assert.deepEqual(tabLabels(), ["Unseen (2)", "Last 24 hours (2)", "Last 7 days (3)", "Last 30 days (4)"]);
  // Notify, Good deals, and Mark all as seen chips are gone from New Deals
  assert.equal(text(captured).includes("Notify on open"), false);
  assert.equal(text(captured).includes("Mark all as seen"), false);
  assert.equal(text(captured).includes("Good deals"), false);

  // Clicking a card invokes open(game)
  cardProps()[0].onOpenDetails(cardProps()[0].game);
  assert.deepEqual(opened, [10]);

  // Pressing RB cycles Unseen -> Last 24 hours -> Last 7 days -> Last 30 days and stops propagation
  let stopped = 0;
  const pressBumper = async (button) => {
    await act(async () => {
      shellNode().props.onButtonDown({
        detail: { button, is_repeat: false },
        stopPropagation() { stopped += 1; },
        preventDefault() {},
      });
    });
  };
  await pressBumper(6); // -> Last 24 hours
  assert.equal(stopped, 1);
  assert.deepEqual(cardProps().map((c) => c.game.appId), [10, 20]);

  await pressBumper(6); // -> Last 7 days
  assert.deepEqual(cardProps().map((c) => c.game.appId), [10, 20, 30]);

  await pressBumper(6); // -> Last 30 days
  assert.deepEqual(cardProps().map((c) => c.game.appId), [10, 20, 30, 40]);

  // Wrapping back to Unseen via RB now shows 0 unseen deals because opening Unseen already marked everything seen
  await pressBumper(6); // -> Unseen
  assert.deepEqual(cardProps().map((c) => c.game.appId), []);

  // Pressing LB wraps from Unseen -> Last 30 days, and changing filterMode to all_time_low narrows to Hades only
  await pressBumper(5); // -> Last 30 days
  await act(async () => root.render(React.createElement(Capture, { filterMode: "all_time_low" })));
  assert.deepEqual(cardProps().map((c) => c.game.appId), [10]);
  await act(async () => root.render(React.createElement(Capture, { filterMode: "near_low" })));
  assert.deepEqual(cardProps().map((c) => c.game.appId), [10, 30, 40]);

  // Verify useJournal counts unseen with filterMode independently of notifyMode
  let journalHook;
  const docs = {
    data: {
      seen: now - 3600_000,
      region: "US",
      prices: "scope",
      previous: { 20: { amount: 1999, currency: "USD" } },
      events: [
        { appId: 20, name: "Celeste", kind: "Price drops", at: now - 1000, description: "$19.99 → $9.99 · Steam", priceCents: 999, currency: "USD" },
      ],
    },
  };
  const { useJournal: useIsolatedJournal } = load("ChangeLog.tsx", {
    react: React,
    "./GameCard": { GameCard: FakeGameCard },
    "./gamepadFocus": { focusGamepadElement() {} },
    "./types": typesMod,
    "./userData": { readDocument: async () => ({ revision: 1, data: docs.data }), writeDocument: async (_a, _k, _r, next) => { docs.data = next; } },
    "./changes": changesMod,
    "./utils": utils,
    "@decky/api": { toaster: { toast(msg) { toasts.push(msg); } } },
  });
  function HookHarness({ filterMode, notifyMode }) {
    journalHook = useIsolatedJournal("76561198000000001", true, [
      { appId: 20, name: "Celeste", country: "US", priceCents: 999, discountPct: 50 },
    ], "US", "scope", true, filterMode, notifyMode, Math.floor(now / 1000));
    return null;
  }
  const hookRoot = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => hookRoot.unmount()));
  await act(async () => hookRoot.render(React.createElement(HookHarness, { filterMode: "any", notifyMode: "all_time_low" })));
  await act(async () => new Promise(r => setTimeout(r, 20)));
  // Regular price drop appears in New Deals unseen count ("any"), while all_time_low notify does NOT toast
  assert.equal(journalHook.unseen, 1);
  assert.equal(toasts.length, 0);
});

test("Game Details highlights Steam green when discounted and tied or solo lowest price", async (t) => {
  const view = await mount(t, { ready: true, count: 1 });
  let tree;
  function Details({ price, discountPct, retailerPrice }) {
    const game = {
      ...view.games[0],
      priceCents: price,
      originalPriceCents: discountPct > 0 ? Math.round(price / (1 - discountPct / 100)) : price,
      discountPct,
      country: "GB",
      itad: retailerPrice == null ? null : {
        current: { shopId: 6, shopName: "Fanatical", priceCents: retailerPrice, currency: "GBP", url: "https://example.org/" },
      },
    };
    tree = view.GameDetailsPage({ game, country: "GB", returnSection: "Wishlist" });
    return null;
  }
  const allNodes = (el) => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(allNodes)] : [];
  const greenLabels = () => allNodes(allNodes(tree).find((n) => n.props.className === "dwb-detail-actions"))
    .filter((n) => n.props.className === "dwb-best-store")
    .map((n) => n.props.onOKActionDescription);

  // Discounted tie with retailer -> Steam highlighted green
  await view.render(React.createElement(Details, { key: "tie-disc", price: 1000, discountPct: 50, retailerPrice: 1000 }));
  assert.deepEqual(greenLabels(), ["Open Steam Store"]);

  // Discounted Steam-only -> Steam highlighted green
  await view.render(React.createElement(Details, { key: "solo-disc", price: 1000, discountPct: 50, retailerPrice: null }));
  assert.deepEqual(greenLabels(), ["Open Steam Store"]);

  // Full-price Steam-only -> not highlighted green
  await view.render(React.createElement(Details, { key: "solo-full", price: 2000, discountPct: 0, retailerPrice: null }));
  assert.deepEqual(greenLabels(), []);

  // Discounted Steam beaten by cheaper retailer -> retailer highlighted green
  await view.render(React.createElement(Details, { key: "beaten", price: 1200, discountPct: 40, retailerPrice: 900 }));
  assert.deepEqual(greenLabels(), ["Open Fanatical"]);
});

test("Game Details LB/RB switches tabs when focused on tabs or tab content, and steps media otherwise", async (t) => {
  const view = await mount(t, { ready: true, count: 1 });
  let tree;
  const mediaSteps = [];
  function Details() {
    tree = view.GameDetailsPage({ game: view.games[0], games: view.games, country: "US" });
    return null;
  }
  await view.render(React.createElement(Details));
  const allNodes = (el) => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(allNodes)] : [];
  const panelNode = () => allNodes(tree).find((n) => n.props.onButtonDown);
  const overviewProps = () => allNodes(tree).find((n) => n.props.mediaRef).props;
  overviewProps().mediaRef.current = { step: (dir) => mediaSteps.push(dir), togglePlayback() {} };

  const selectedTab = () => allNodes(tree).find((n) => n.props.className === "dwb-detail-tab is-selected")?.props.children;
  assert.equal(selectedTab(), "All Deals");

  const makeTarget = (inTabs) => ({
    closest: (sel) => {
      if (sel.includes(".dwb-detail-tab") && inTabs) return { closest: () => (inTabs ? {} : null) };
      if (sel.includes(".dwb-detail-tabs") && inTabs) return {};
      return null;
    },
  });
  const tabEl = { closest: (sel) => (sel.includes(".dwb-detail-tabs") ? {} : null) };
  tabEl.closest = (sel) => (sel.includes(".dwb-detail-tab") || sel.includes(".dwb-price-panel") ? tabEl : null);
  const mediaEl = { closest: (sel) => (sel.includes("button") ? mediaEl : null) };
  panelNode().ref.current = {
    contains: (el) => el === tabEl || el === mediaEl,
    querySelector: () => null,
    ownerDocument: { activeElement: null },
  };
  assert.equal(isInDetailTabs(panelNode().ref.current, tabEl), true);
  assert.equal(isInDetailTabs(panelNode().ref.current, mediaEl), false);

  // Press RB while on tab -> switches from All Deals to Price History (does not step media)
  await act(async () => {
    panelNode().props.onButtonDown({ target: tabEl, detail: { button: 6, is_repeat: false }, preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(selectedTab(), "Price History");
  assert.deepEqual(mediaSteps, []);

  // Press LB while on tab -> returns to All Deals
  await act(async () => {
    panelNode().props.onButtonDown({ target: tabEl, detail: { button: 5, is_repeat: false }, preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(selectedTab(), "All Deals");
  assert.deepEqual(mediaSteps, []);

  // Press RB while outside tabs -> steps media instead of changing tabs
  await act(async () => {
    panelNode().props.onButtonDown({ target: mediaEl, detail: { button: 6, is_repeat: false }, preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(selectedTab(), "All Deals");
  assert.deepEqual(mediaSteps, [1]);
});

test("Review cards remain focusable when short and tall cards scroll smoothly before advancing", async (t) => {
  const mods = {
    react: React,
    "./utils": utils,
    "./detailCache": detailCache,
    "@decky/api": {
      call: async () => ({
        status: "ok",
        summary: { label: "Very Positive", totalPositive: 90, totalNegative: 10, totalReviews: 100, percentPositive: 90 },
        reviews: [
          {
            id: "short-1",
            recommended: true,
            text: "Short great game.",
            createdAt: 1700000000,
            playtimeHours: 12,
            playtimeAtReviewHours: 10,
            votesUp: 5,
            votesFunny: 0,
            earlyAccess: false,
            receivedFree: false,
            steamDeck: true,
          },
        ],
        cursor: null,
        hasMore: false,
      }),
    },
    "./steamClient": { openWebUrl() {} },
  };
  const { SteamReviewsPanel, buildSpotlightQuotes } = load("GameReviews.tsx", mods);
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => root.unmount()));
  const cache = new detailCache.DetailCache(4, 60_000, (r) => r.status === "ok");
  let tree;
  function Host() {
    tree = SteamReviewsPanel({ appId: 42, cache, reviewPercent: 90, reviewCount: 100, reviewLabel: "Very Positive" });
    return null;
  }
  await act(async () => root.render(React.createElement(Host)));
  const allNodes = (e) => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(allNodes)] : [];
  const card = allNodes(tree).find((n) => n.props.className === "dwb-review-card");
  assert.ok(card);
  assert.equal(typeof card.props.onActivate, "function");
  assert.equal(card.props.tabIndex, -1);
  assert.equal(card.props.onOKActionDescription, undefined);

  // Tall review card scrolls inside content before moving to the next card
  const content = {
    scrollTop: 100,
    scrollHeight: 1200,
    clientHeight: 400,
    getBoundingClientRect: () => ({ top: 0, bottom: 400, height: 400 }),
  };
  const tallCard = {
    matches: (s) => s.includes(".dwb-review-card"),
    closest: (s) => (s.includes(".dwb-review-card") ? tallCard : null),
    getBoundingClientRect: () => ({ top: 0, bottom: 720, height: 720 }),
  };
  const navRoot = {
    contains: (el) => el === tallCard,
    querySelector: (s) => (s === ".dwb-details-content" ? content : null),
    ownerDocument: { activeElement: null },
  };
  assert.equal(scrollLongControl(navRoot, tallCard, 1), true);
  assert.ok(content.scrollTop > 100);

  // Spotlight quotes filter spam/short noise and interleave Steam & Metacritic
  const quotes = buildSpotlightQuotes(
    {
      status: "ok",
      summary: null,
      cursor: null,
      hasMore: false,
      reviews: [
        { id: "ascii", recommended: true, text: "███████████████████████", createdAt: 1, playtimeHours: 5, playtimeAtReviewHours: null, votesUp: 99, votesFunny: 0, earlyAccess: false, receivedFree: false, steamDeck: false },
        { id: "s1", recommended: true, text: "Tight combat loop and crisp 60fps performance throughout the whole campaign.", createdAt: 1, playtimeHours: 34.5, playtimeAtReviewHours: null, votesUp: 40, votesFunny: 0, earlyAccess: false, receivedFree: false, steamDeck: true },
        { id: "s2", recommended: false, text: "Great art direction, though the pacing slows down noticeably in the final third.", createdAt: 1, playtimeHours: 18, playtimeAtReviewHours: null, votesUp: 12, votesFunny: 0, earlyAccess: false, receivedFree: false, steamDeck: false },
      ],
    },
    {
      status: "ok",
      kind: "critic",
      pageUrl: "https://www.metacritic.com/game/example",
      summary: null,
      reviews: [
        { id: "m1", source: "PC Gamer", author: null, score: 92, quote: "A benchmark action roguelike with relentless style.", date: null, url: null, spoiler: false, platform: "PC" },
        { id: "m2", source: "IGN", author: null, score: 90, quote: "Impossible to put down on handheld or desktop.", date: null, url: null, spoiler: false, platform: "PC" },
      ],
    }
  );
  assert.deepEqual(quotes.map((q) => q.id), ["steam:s1", "mc:m1", "steam:s2", "mc:m2"]);
});

test("ActionMenu uses compact title styling and inserts dividers between distinct action groups", async () => {
  const { ActionMenu } = load("GameCard.tsx", {
    react: React,
    "./utils": utils,
    "./DeckCompatIcon": { DeckCompatBadge: "span" },
    "./Waitlist": { openWaitlistGame() {} },
  });
  const tree = ActionMenu({
    title: "Long Game Title Example",
    actions: [
      ["Deals & Details", () => {}, "open"],
      ["Open Steam Store", () => {}, "open"],
      ["Add to Wishlist", () => {}, "wishlist"],
      ["Ignore…", () => {}, "wishlist"],
      ["Find similar games", () => {}, "discover"],
    ],
  });
  const allNodes = (e) => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(allNodes)] : [];
  const header = allNodes(tree).find((n) => n.props.className === "dwb-action-title");
  assert.ok(header);
  const dividers = allNodes(tree).filter((n) => n.props.className === "dwb-action-divider");
  assert.equal(dividers.length, 2);
});
