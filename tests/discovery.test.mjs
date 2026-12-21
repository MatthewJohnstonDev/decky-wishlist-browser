import * as session from "../src/browserSession.ts";
import * as discovery from "../src/discovery.ts";
import * as types from "../src/types.ts";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as collections from "../src/collections.ts";
import * as ui from "../src/uiStateCache.ts";
import * as utils from "../src/utils.ts";
import { defaults, load, mount, deckyUi } from "./harness.mjs";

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
  assert.equal(find(tree, "Review For You"), undefined);
  await click("Recommendations");
  await click("Review For You");
  await click("Back to recommendations");
  await click("Library playtime");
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
  await press(6); // Wishlist -> New Deals
  await press(6); // New Deals -> Discover
  const toolbar = () => nodes(view.page).find(n => n.type.name === "BrowserToolbar");
  const bar = toolbar().type(toolbar().props);
  const strip = nodes(bar).find(n => n.props.className?.includes("dwb-feed-bar"));
  assert.deepEqual(nodes(strip).filter(n => n.props.onActivate).map(n => n.props.children),
    ["For You", "Trending", "Popular", "Hottest Deals", "Most Wishlisted", "Ending Soon"]);
  const locked = toolbar().type({ ...toolbar().props, itadConfigured: false });
  assert.equal(nodes(locked).filter(n => n.props["aria-label"] === "Requires IsThereAnyDeal").length, 4);
  assert.equal(nodes(strip).filter(n => n.props["aria-label"] === "Requires IsThereAnyDeal").length, 0);
  const activeTab = nodes(bar).find(n => n.props.className === "dwb-chip dwb-chip-active");
  assert.ok(React.Children.toArray(activeTab.props.children).includes("Discover"));
  const cache = ui.uiStateCache;
  assert.equal(session.getSession().hotDealsSort, "for_you");
  await act(async () => nodes(bar).find(n => n.props.rgOptions).props.onChange({ data: "price_desc" }));
  cache.hotDealsScrollTop = 780;
  cache.hotDealsLastAppId = 50;
  cache.hotDealsDisplayLimit = 60;
  await press(7);
  assert.equal(session.getSession().hotDealsSort, "ending_soon");
  await press(7);
  assert.equal(session.getSession().hotDealsSort, "waitlisted");
  assert.equal(cache.hotDealsScrollTop, 0);
  assert.equal(session.getSession().discoverOrder, "default");
  await press(7, true);
  assert.equal(session.getSession().hotDealsSort, "waitlisted");
  await press(8);
  assert.equal(session.getSession().hotDealsSort, "ending_soon");
  await press(8);
  assert.equal(cache.hotDealsLastAppId, 50);
  assert.equal(cache.hotDealsScrollTop, 780);
  assert.equal(cache.hotDealsDisplayLimit, 60);
  assert.equal(toolbar().props.order, "price_desc");
  await press(8);
  assert.equal(session.getSession().hotDealsSort, "trending");
  await press(6);
  assert.equal(session.getSession().activeTab, "calendar");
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
  const filters = { ...session.DEFAULT_FILTERS, externalFilter: "only" };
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

test("Discover filter count shares For You, Ending Soon, and Heroic Owned-only eligibility", () => {
  const { selectDiscoverFeedGames } = load("HotDealsTab.tsx", {
    react: React,
    "@decky/api": { call: async () => ({}), toaster: { toast() {} } },
    "@decky/ui": deckyUi,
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
  assert.match(forYouDefault.reasons.get(10), /^Like Hades · /);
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
    "@decky/ui": deckyUi,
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

test("Discover offers direct setup on locked feeds", async t => {
  let opened = false;
  const view = await mount(t, { tab: "discover", noKey: true, discoverProps: { onSetup: () => { opened = true; } } });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const setup = nodes(view.page).find(n => n.props.children === "Set up IsThereAnyDeal");
  assert.ok(setup);
  setup.props.onClick();
  assert.ok(opened);
});
