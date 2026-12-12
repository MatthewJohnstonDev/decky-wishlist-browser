import { horizontalTarget, verticalTarget, revealControl } from "../src/detailNavigation.ts";
import { browserDownOrRight } from "../src/browserNavigation.ts";
import * as types from "../src/types.ts";
import * as alerts from "../src/alerts.ts";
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
  let lastModal;
  const modules = {
    react: React,
    "./utils": utils,
    "./DeckCompatIcon": { DeckCompatIcon: "span", getControllerSupportLabel: () => null },
    "./uiStateCache": ui,
    "./collections": collections,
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
  modules["@decky/ui"] = new Proxy({ GamepadButton: { BUMPER_LEFT: 5, BUMPER_RIGHT: 6, TRIGGER_LEFT: 7, TRIGGER_RIGHT: 8 }, showModal: element => lastModal = element }, {
    get: (target, key) => target[key] ?? "div",
  });
  modules["./ViewModal"] = load("ViewModal.tsx", modules);
  modules["./metadata"] = load("metadata.ts", modules);
  modules["./HotDealsTab"] = load("HotDealsTab.tsx", modules);
  const { HotDealsTab } = modules["./HotDealsTab"];
  modules["./PriceInsights"] = load("PriceInsights.tsx", { ...modules, "./priceHistory": priceHistory });
  modules["./GameDetailsPage"] = load("GameDetailsPage.tsx", modules);
  const { GameDetailsPage } = modules["./GameDetailsPage"];
  const { WishlistPage } = load("WishlistPage.tsx", modules);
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
  let page;
  function Page() {
    if (discover) HotDealsTab(props);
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
    get page() { return page; }, get modal() { return lastModal; }, pending, checked, finish, games, render, props, GameDetailsPage, unmount,
    items: () => discover ? cache.hotDealsItems : cache.games,
  };
}

test("Y opens Display settings from the browser and bumper hints flank the three tabs", async (t) => {
  const { page } = await mount(t, { ready: true });
  const children = (node) => React.Children.toArray(node.props.children).filter(React.isValidElement);
  const browser = children(page).find(node => node.props.onOptionsButton);
  assert.equal(browser.props.onOptionsActionDescription.props.children, "Display settings");
  assert.equal(browser.props.onOptionsButton().type.name, "ViewModal");
  const bar = children(browser).find(node => node.props.className === "dwb-tab-bar");
  const tabs = children(children(bar)[0]);
  assert.deepEqual(tabs.map(node => node.props.onActivate ? "tab" : node.props.children),
    ["LB", "tab", "tab", "tab", "RB"]);
});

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
  const standard = render({});
  assert.match(standard, /Fanatical/);
  assert.match(standard, /50%/);
  assert.doesNotMatch(standard, /70%|MC 81/);
  assert.match(standard, /93%/);
  assert.equal(controls.onSecondaryButton, undefined);
  assert.equal(controls.onSecondaryActionDescription, undefined);
  assert.ok(React.isValidElement(controls.onMenuActionDescription));
  controls.onMenuButton();
  assert.ok(modal.props.actions.some(([label]) => label.startsWith("Price alert")));
  modal.props.actions.find(([label]) => label === "Open Steam Store")[1]();
  assert.ok(modal.props.actions.some(([label]) => label.startsWith("Remove")));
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
    tree = view.GameDetailsPage({ game: view.games[3], games: view.games, country: "US" });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const find = key => nodes(tree).find(n => n.props[key] !== undefined).props;
  const click = label => act(async () => nodes(tree).find(n => n.props["aria-label"] === label).props.onClick());
  const heroes = () => nodes(tree).filter(n => n.props.className === "dwb-hero");
  await view.render(React.createElement(Details));
  assert.equal(heroes().length, 5);
  assert.equal(heroes()[2].props["aria-current"], true);
  await click("Game 6");
  assert.equal(find("autoplay").game.appId, 6);
  assert.equal(find("autoplay").autoplay, true);
  assert.equal(find("sound").sound, true);
  await act(async () => find("sound").toggleSound());
  assert.equal(find("sound").sound, false);
  assert.equal(find("autoplay").autoplay, true);
  find("onMenuButton").onMenuButton();
  await act(async () => view.modal.props.actions.find(([label]) => label === "Turn off trailer autoplay")[1]());
  await click("Next tab");
  assert.equal(find("listing").tab, "All Deals");
  await click("Next tab");
  assert.equal(find("listing").tab, "Price History");
  await click("Previous tab");
  await click("Previous tab");
  await view.render(React.createElement(Details, { key: "reopen" }));
  assert.equal(find("autoplay").autoplay, false);
  assert.equal(find("sound").sound, false);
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
  await press(6);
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
  const info = child(layout, "dwb-detail-info");
  const pane = child(layout, "dwb-detail-pane");
  const heading = child(child(info, "dwb-detail-copy"), "dwb-heading");
  assert.ok(child(heading, "dwb-detail-name"));
  assert.deepEqual(React.Children.toArray(heading.props.children).map(n => n.props.children), ["Game 2", "Publisher", "Coming soon"]);
  assert.equal(React.Children.toArray(info.props.children)[1].props.listing.appId, 2);
  assert.ok(child(pane, "dwb-detail-tabs"));
  const content = child(pane, "dwb-details-content");
  const insights = React.Children.toArray(content.props.children)[0].props;
  assert.equal(insights.tab, "All Deals");
  assert.equal(insights.game.appId, 2);
  assert.notEqual(insights.id, "old");
  assert.equal(tree.type, "main");
  panel().props.onCancelButton({ preventDefault() {}, stopPropagation() {} });
  assert.equal(returned, 2);
});

const watch = { appId: 42, name: "Game", mode: "price", target: 500, currency: "GBP", steamOnly: false };

test("price alerts validate decimal prices and discounts, including free offers", () => {
  assert.equal(alerts.parseTarget("price", " 4,99 "), 499);
  assert.equal(alerts.parseTarget("price", "0"), 0);
  for (const input of ["", "1.111", "-1", "1e3", "£10"]) assert.equal(alerts.parseTarget("price", input), null);
  for (const input of ["0", "101", "50.5"]) assert.equal(alerts.parseTarget("discount", input), null);
  assert.equal(alerts.parseTarget("discount", "75"), 75);
  assert.throws(() => alerts.readAlerts('[{"appId":42}]'));
});

test("historical low and discount alerts reject expired, missing and cross-currency observations", () => {
  const offer = { price: 500, currency: "GBP", expiry: 101, shop: "Steam", low: 500, discount: 65 };
  const low = { ...watch, mode: "low" };
  assert.equal(alerts.observe(low, offer, 100).notify, true);
  assert.equal(alerts.observe({ ...watch, mode: "discount", target: 65 }, offer, 100).notify, true);
  for (const patch of [{ price: null }, { expiry: 100 }, { low: null }, { currency: "USD" }, { price: 501 }]) {
    assert.equal(alerts.observe(low, { ...offer, ...patch }, 100).notify, false);
  }
  assert.equal(alerts.observe({ ...watch, paused: true }, offer, 100).notify, false);
  assert.equal(alerts.observe({ ...watch, matched: true }, { ...offer, incomplete: true, price: 700 }, 100).next.matched, true);
});

test("alert checks survive reloads, rearm after a sale, and isolate accounts and pending deletes", async t => {
  const storage = new Map();
  const previous = window.localStorage;
  window.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v) };
  t.after(() => { window.localStorage = previous; });
  let account = "A", price = 500, delay;
  const messages = [];
  const modules = {
    "./alerts": alerts, "./utils": utils,
    "./steamClient": { detectCurrentSteamId: () => account, detectCountryCode: async () => "GB" },
    "@decky/api": {
      toaster: { toast: msg => messages.push(msg) },
      call: async (method, ids, region, steamOnly) => {
        assert.equal(method, "get_alert_prices");
        assert.deepEqual(ids, [42]);
        assert.equal(region, "GB");
        assert.equal(steamOnly, false);
        if (delay) await delay.promise;
        return { items: [{ appId: 42, country: "GB", priceCents: price, discountPct: 50 }] };
      },
    },
  };
  const service = load("alertService.ts", modules);
  service.updateAlert(account, 42, watch);
  await service.checkAlerts(account);
  assert.equal(messages.length, 1);
  const restarted = load("alertService.ts", modules);
  await restarted.checkAlerts(account);
  assert.equal(messages.length, 1);
  price = 800;
  await restarted.checkAlerts(account);
  price = 499;
  await restarted.checkAlerts(account);
  assert.equal(messages.length, 2);
  account = "B";
  assert.deepEqual(restarted.loadAlerts(account), []);
  assert.throws(() => restarted.loadAlerts("A"));
  account = "A";
  delay = Promise.withResolvers();
  const pending = restarted.checkAlerts(account);
  await new Promise(resolve => setImmediate(resolve));
  restarted.updateAlert(account, 42);
  delay.resolve();
  await pending;
  assert.deepEqual(restarted.loadAlerts(account), []);
});

test("price alert editor saves a controller preset, pauses and confirms removal from Quick Access", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const game = { ...view.games[0], country: "GB", priceCents: 2000 };
  let tree, data = [], refresh;
  const { PriceAlertsModal } = load("PriceAlertsModal.tsx", {
    react: React, "./alerts": alerts, "./utils": utils,
    "./steamClient": { detectCurrentSteamId: () => "A" },
    "@decky/api": { toaster: { toast() {} } },
    "./alertService": {
      loadAlerts: () => data,
      subscribeAlerts(fn) { refresh = fn; return () => {}; },
      updateAlert(account, id, next) { data = next ? [next] : []; refresh(); },
      checkAlerts: async () => {},
    },
  });
  function Panel({ game }) {
    tree = PriceAlertsModal({ game });
    return null;
  }
  const nodes = n => React.isValidElement(n) ? [n, ...React.Children.toArray(n.props.children).flatMap(nodes)] : [];
  const label = n => React.isValidElement(n) ? React.Children.toArray(n.props.children).map(label).join("") : String(n);
  const click = prefix => act(async () => {
    const button = nodes(tree).find(n => n.props.onClick && label(n).startsWith(prefix));
    assert.ok(button && !button.props.disabled, prefix);
    button.props.onClick();
  });
  await view.render(React.createElement(Panel, { game }));
  await click("25% lower");
  await click("Best price across");
  await click("Save alert");
  assert.equal(data[0].target, 1500);
  assert.equal(data[0].steamOnly, true);
  await view.render(React.createElement(Panel, { key: "manager" }));
  await click(game.name);
  await click("Pause alert");
  assert.equal(data[0].paused, true);
  await click(game.name);
  await click("Remove alert…");
  assert.equal(data.length, 1);
  await click("Remove alert");
  assert.equal(data.length, 0);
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
  assert.equal(page.props.games.length, 40);
  const last = page.props.games.at(-1);
  await act(async () => page.props.onReturn(last.appId));
  assert.equal(browser().props["aria-hidden"], false);
  assert.ok(cards().some(card => card.props.game.appId === last.appId));
  assert.ok(!nodes(view.page).some(node => node.type === view.GameDetailsPage));
});

test("browser Back has paths to Display settings, active tab, filters and game cards", () => {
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
  revealControl({ querySelector: () => content }, tab);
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
  assert.match(overview, /£10.50.*<s[^>]*>£25.00.*All-time low.*£10.00/);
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
