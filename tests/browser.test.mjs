import * as session from "../src/browserSession.ts";
import * as types from "../src/types.ts";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as collections from "../src/collections.ts";
import * as ui from "../src/uiStateCache.ts";
import * as utils from "../src/utils.ts";
import { load, mount, deckyUi } from "./harness.mjs";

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
    const badge = card.props.children.props.children[0].props.children.find(child => child?.props?.expiry);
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
  assert.match(standard, /−50%.*\$10.00.*<s>\$20.00<\/s>.*Fanatical/);
  assert.match(render({game:{...game, itad:null, originalPriceCents:5000}}), /<s>\$50.00<\/s>/);
  assert.match(standard, /50%/);
  assert.doesNotMatch(standard, /70%|MC 81/);
  assert.match(standard, /93%/);
  assert.equal(controls.onSecondaryButton, undefined);
  assert.equal(controls.onSecondaryActionDescription, undefined);
  assert.ok(React.isValidElement(controls.onMenuActionDescription));
  controls.onMenuButton();
  assert.ok(!modal.props.actions.some(([label]) => label.startsWith("ITAD Waitlist")));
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

  // Later deadlines stay off the artwork, except in lists ordered by deadline.
  const ends = (hours, extra) => render({ game: { ...game, itad: null, discountEndDate: 1000 + hours * 3600 }, nowEpochSec: 1000, ...extra });
  assert.match(ends(24), /Ends in 1d 0h/);
  assert.doesNotMatch(ends(48), /Ends in/);
  assert.match(ends(48, { showDeadline: true }), /Ends in 2d 0h/);

  // With the All-time low field on, grid artwork shows the deal tier: gold at a record low, mint near it.
  const withLow = (priceCents, layout = "grid") => render({ view: { layout, fields: ["low"] },
    game: { ...game, itad: { ...game.itad, lowest: { priceCents, currency: "USD" } } } });
  const record = withLow(1000);
  assert.match(record, /class="dwb-deal-tier" data-tier="record" data-short="★">★ All-time low</);
  assert.doesNotMatch(record, /Low \$10\.00/, "a record low doesn't repeat its own price");
  const near = withLow(900);
  assert.match(near, /data-tier="near" data-short="≈">Near low<span class="dwb-low-price"> \$9\.00</);
  assert.ok(near.indexOf("dwb-deal-tier") < near.indexOf('class="dwb-title"'), "the tier leaves the title clear");
  const far = withLow(500);
  assert.doesNotMatch(far, /dwb-deal-tier/);
  assert.match(far, /Low \$5\.00/);
  assert.match(withLow(1000, "list"), /data-short="★"/);
  assert.doesNotMatch(render({ view: { layout: "grid", fields: [] },
    game: { ...game, itad: { ...game.itad, lowest: { priceCents: 1000, currency: "USD" } } } }), /dwb-deal-tier/,
    "no tier when the All-time low field is off");
});

test("cards keep the Deck rating in view with every preset, and give a recommendation's reason the details line", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const modules = { react: React, "./utils": utils, "@decky/ui": { ...deckyUi, Focusable: props => props.children } };
  modules["./DeckCompatIcon"] = load("DeckCompatIcon.tsx", modules);
  const { GameCard } = load("GameCard.tsx", modules);
  const game = { appId: 1, name: "Example", priceCents: 1000, discountPct: 0, deckCategory: 3, controllerSupport: "full",
    reviewPercent: 93, reviewCount: 300 };
  const render = (fields, extra = {}) => renderToStaticMarkup(React.createElement(GameCard,
    { game, country: "US", hltbDisplay: "main", view: { layout: "grid", fields }, onOpenDetails() {}, onOpenStore() {}, ...extra }));
  const details = markup => markup.slice(markup.indexOf('<div class="dwb-meta">'));

  assert.match(details(render(["reviews"])), /93%<span> \(300\)<\/span>.*aria-label="[^"]*Verified[^"]*".*>Verified</);
  const compact = render([]);
  assert.equal(details(compact), '<div class="dwb-meta"></div>', "Compact cards have no details line");
  assert.match(compact, /class="dwb-shop".*class="dwb-deck"/, "so the rating sits beside the store");

  const personal = details(render(["reviews"], { reason: "Like Hades · Roguelike" }));
  assert.match(personal, /^<div class="dwb-meta"><span title="Like Hades · Roguelike" class="dwb-match">/);
  assert.match(personal, /93%/);
  assert.doesNotMatch(personal, /\(300\)|>Verified</, "the reason takes the space of the count and label");
  assert.doesNotMatch(render(["reviews"], { game: { ...game, deckCategory: 0 } }), /dwb-deck/, "unrated games show nothing");
});

test("New Deals cards say in words why a game is listed, and leave the price row as it is elsewhere", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const modules = { react: React, "./utils": utils, "@decky/ui": { ...deckyUi, Focusable: props => props.children } };
  const { GameCard } = load("GameCard.tsx", modules);
  const nowEpochSec = new Date(2026, 5, 15, 12).getTime() / 1000;
  const game = { appId: 1, name: "Example", priceCents: 1000, currency: "GBP", country: "GB", discountPct: 60, deckCategory: 3,
    reviewPercent: 93, reviewCount: 300 };
  const change = { at: nowEpochSec * 1000, appId: 1, name: "Example", kind: "Price drops", description: "", currency: "GBP",
    priceCents: 1000, previousPriceCents: 1749, previousLowCents: 1174 };
  const words = (props = {}, fields = ["reviews", "low"]) => renderToStaticMarkup(React.createElement(GameCard,
    { game, country: "GB", hltbDisplay: "main", view: { layout: "grid", fields }, nowEpochSec, onOpenDetails() {}, onOpenStore() {},
      change, ...props })).replace(/<[^>]+>/g, "");
  const low = priceCents => ({ game: { ...game, itad: { lowest: { priceCents, currency: "GBP" } } } });

  assert.match(words(low(1000)), /★ Lowest price ever93%/);
  assert.match(words({ change: { ...change, historicalLow: true } }), /★ Lowest price ever/, "works without price history");
  assert.match(words(low(1000), []), /★ Lowest price ever/, "Compact cards explain the deal too");
  assert.match(words(low(900)), /Close to its lowest ever, £9\.00/);
  assert.match(words({ ...low(500), change: { ...change, historicalLow: true } }), /Price dropped today/, "a record since beaten is no record");
  assert.match(words({ ...low(500), change: { ...change, at: change.at - 86400_000 } }), /Price dropped yesterday/);
  assert.match(words({ ...low(500), change: { ...change, at: change.at - 5 * 86400_000 } }), /Price dropped on \D*10/);
  for (const text of [words(low(1000)), words(low(900)), words(low(500))]) {
    assert.doesNotMatch(text, /17\.49|11\.74|All-time low|Near low|Low £/, "no second set of prices to decode");
  }

  const ended = words({ dealEnded: true, game: { ...game, priceCents: 1749, discountPct: 0 } });
  assert.match(ended, /£17\.49.*Sale ended, was £10\.00/);
  assert.match(words({ dealEnded: true, change: { ...change, priceCents: undefined } }), /Sale ended93%/);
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

test("switching accounts drops previous hydrated pages, collection filters and pending lookups", () => {
  ui.selectBrowserAccount("first");
  const cache = ui.uiStateCache;
  cache.games = [{ appId: 10 }];
  cache.hotDealsItems = [{ appId: 20 }];
  cache.pendingWishlistPrefetch = { requestKey: "previous" };
  session.updateSession({ filters: { ...session.DEFAULT_FILTERS, collectionId: "private" } });
  ui.selectBrowserAccount("first");
  assert.equal(cache.games.length, 1);
  ui.selectBrowserAccount("second");
  assert.equal(session.getSession().filters.collectionId, undefined);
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

test("Settings saves each display and functionality choice as it's made, supports LB/RB tabs, and guards List columns", async t => {
  const view = await mount(t, { ready:true });
  const { ViewModal } = load("ViewModal.tsx", { react:React });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  let tree;
  const saves = [];
  function Settings() {
    tree = ViewModal({ initial:types.DEFAULT_VIEW, settings:types.DEFAULT_SETTINGS, onSave:async patch => { saves.push(patch); } });
    return null;
  }
  await view.render(React.createElement(Settings));
  const choose = data => act(async () => nodes(tree).find(n => n.props.rgOptions?.some(opt => opt.data === data)).props.onChange({data}));
  const click = name => act(async () => nodes(tree).find(n => n.props.onClick && nodes(n).some(c => React.Children.toArray(c.props.children).includes(name))).props.onClick());
  const shell = () => nodes(tree).find(n => n.props.className === "dwb-settings-shell");

  // Display tab: select 4 columns and Main + Extras HLTB style
  await click("4");
  assert.deepEqual(saves, [{ cardsPerRow:4 }], "each choice saves straight away");
  await click("Main + Extras");

  // Switching to List disables Cards per row pills, switching back re-enables them
  await click("List");
  const col4InList = nodes(tree).find(n => n.props.onClick && nodes(n).some(c => React.Children.toArray(c.props.children).includes("4")));
  assert.equal(col4InList.props["aria-disabled"], true);
  await click("Grid");
  assert.deepEqual(saves.slice(-2).map(patch => patch.cardView), [
    { ...types.DEFAULT_VIEW, layout:"list" }, types.DEFAULT_VIEW]);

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
  await clickInGroup("Deal notifications", "All-time low");
  assert.equal(saves.length, 10);
  assert.deepEqual(Object.assign({}, ...saves), { cardView:types.DEFAULT_VIEW, cardsPerRow:4, country:"GB", itadDrmFilter:"steam_gog",
    hltbDisplay:"main_extra", defaultSort:"priority", autoFetchHltb:false,
    newDealsFilter:"any", newDealsNotify:"all_time_low" });
  assert.ok(!nodes(tree).some(n => n.props.children === "Apply"));
});

test("ReleaseCalendarTab paginates large upcoming lists while preserving full section counts", async (t) => {
  const { ReleaseCalendarTab } = load("ReleaseCalendarTab.tsx", {
    react: React,
    "@decky/ui": deckyUi,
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

test("ActionMenu uses compact title styling and inserts dividers between distinct action groups", async () => {
  const { ActionMenu } = load("GameCard.tsx", {
    react: React,
    "./utils": utils,
    "./DeckCompatIcon": { DeckCompatBadge: "span" },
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
