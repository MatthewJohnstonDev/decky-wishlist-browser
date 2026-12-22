import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import * as session from "../src/browserSession.ts";
import * as utils from "../src/utils.ts";
import { makeGame } from "./gameFixture.mjs";
import { deckyUi, load } from "./harness.mjs";

const BUTTON = { ...deckyUi.GamepadButton, DIR_DOWN: 10, DIR_RIGHT: 12, SECONDARY: 3, LSTICK_CLICK: 20, RSTICK_CLICK: 21 };
const root = () => createRoot({
  nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} },
});

test("the browser takes only the buttons the open tab uses and ignores repeats except for paging", () => {
  const { handleBrowserButton } = load("browserButtons.ts", { "@decky/ui": { GamepadButton: BUTTON } });
  const calls = [];
  const log = name => (...args) => { calls.push([name, ...args]); };
  const all = {
    moveDownOrRight: (source, down) => { calls.push(["move", source, down]); return down; },
    stepTab: log("tab"), stepSection: log("section"), jumpToTop: log("top"), openSearch: log("search"),
    openFilters: log("filters"), secondary: log("secondary"),
  };
  const press = (button, { actions = all, is_repeat = false, defaultPrevented = false } = {}) => {
    calls.length = 0;
    let taken = 0;
    handleBrowserButton({ detail: { button, is_repeat }, target: "card", defaultPrevented,
      stopPropagation() { taken++; }, preventDefault() { taken++; } }, actions);
    return [taken === 2, ...calls];
  };
  assert.deepEqual(press(BUTTON.BUMPER_LEFT), [true, ["tab", -1]]);
  assert.deepEqual(press(BUTTON.BUMPER_RIGHT), [true, ["tab", 1]]);
  assert.deepEqual(press(BUTTON.BUMPER_RIGHT, { is_repeat: true }), [true], "a held bumper does nothing but stays ours");
  assert.deepEqual(press(BUTTON.TRIGGER_LEFT), [true, ["section", -1, false]]);
  assert.deepEqual(press(BUTTON.TRIGGER_RIGHT, { is_repeat: true }), [true, ["section", 1, true]]);
  assert.deepEqual(press(BUTTON.SELECT), [true, ["top"]]);
  assert.deepEqual(press(BUTTON.LSTICK_CLICK), [true, ["search"]]);
  assert.deepEqual(press(BUTTON.RSTICK_CLICK), [true, ["filters"]]);
  assert.deepEqual(press(BUTTON.SECONDARY), [true, ["secondary"]]);
  assert.deepEqual(press(BUTTON.DIR_DOWN), [true, ["move", "card", true]]);
  assert.deepEqual(press(BUTTON.DIR_RIGHT), [false, ["move", "card", false]], "Steam keeps a move we have no target for");

  const calendar = { ...all, openFilters: undefined, secondary: undefined };
  assert.deepEqual(press(BUTTON.RSTICK_CLICK, { actions: calendar }), [false]);
  assert.deepEqual(press(BUTTON.SECONDARY, { actions: calendar }), [false]);
  assert.deepEqual(press(99), [false]);
  assert.deepEqual(press(BUTTON.SELECT, { defaultPrevented: true }), [false]);
});

test("Wishlist shows its cards, or says why there are none", () => {
  const element = tag => ({ children, onClick }) => React.createElement(tag, { onClick }, children);
  const { WishlistTab } = load("WishlistTab.tsx", {
    "@decky/ui": { ...deckyUi, Focusable: element("div"), DialogButton: element("button"), Spinner: () => "spinner" },
    "./GameCard": { GameCard: ({ game, calendar }) => React.createElement("article", null, game.name, calendar && " upcoming") },
  });
  const games = [makeGame({ appId: 1, name: "One" }), makeGame({ appId: 2, name: "Two", isComingSoon: true, releaseDate: null })];
  const show = props => renderToStaticMarkup(React.createElement(WishlistTab, {
    loading: false, hasGames: true, itadConfigured: true, itadError: null, statusMessage: null,
    filteredGames: games, visibleGames: games, releasedCount: 1, unreleasedCount: 1, checking: false,
    emptyCollection: false, searchQuery: "", columns: 3, sortMode: "discount", nowEpochSec: 1760000000, ...props,
  }));
  const none = { filteredGames: [], visibleGames: [] };
  assert.match(show(), /<article>One<\/article><article>Two upcoming<\/article>/);
  assert.doesNotMatch(show(), /Load More|Tip:/);
  assert.match(show({ visibleGames: games.slice(0, 1) }), /Load More \(1 of 2\)/);
  assert.match(show({ itadConfigured: false }), /Tip: Add a free IsThereAnyDeal API key/);
  assert.match(show({ itadError: "ITAD is down" }), /role="alert">ITAD is down/);
  assert.match(show({ loading: true, itadConfigured: false }), /^<div class="dwb-loading">/);
  assert.match(show({ ...none, hasGames: false, statusMessage: "Profile is private" }), /Wishlist Unavailable.*Profile is private.*Retry/);
  assert.match(show({ ...none, releasedCount: 0 }), /No released games.*Open Release Calendar/);
  assert.match(show(none), /No games match the current filters.*1 released games.*\(1 upcoming.*Reset Filters/);
  assert.match(show({ ...none, checking: true }), /Checking games against your filters/);
  assert.match(show({ ...none, emptyCollection: true }), /This collection has no released wishlist games/);
});

test("removing a game asks first, runs once, focuses its neighbour and stops after an account switch", async t => {
  let account = "one", modal, finish;
  const requests = [];
  const { useWishlistRemoval } = load("useWishlistRemoval.tsx", {
    "@decky/ui": { ...deckyUi, showModal: element => { modal = element; } },
    "@decky/api": { toaster: { toast() {} } },
    "./steamClient": { detectCurrentSteamId: () => account,
      removeAppFromSteamWishlist: id => { requests.push(id); return new Promise(resolve => { finish = resolve; }); } },
  });
  let games = [1, 2, 3].map(appId => makeGame({ appId }));
  const pending = { current: null };
  let remove;
  const Probe = props => {
    remove = useWishlistRemoval({ account: "one", readOnly: false, visibleGames: games,
      setGames: change => { games = change(games); }, pendingRemoveFocusAppIdRef: pending, ...props });
    return null;
  };
  const view = root();
  t.after(() => act(async () => view.unmount()));
  await act(async () => view.render(React.createElement(Probe)));
  remove(games[2]);
  assert.deepEqual(requests, [], "nothing is sent before the confirmation");
  modal.props.onOK();
  modal.props.onOK();
  assert.deepEqual(requests, [3], "a second confirmation is ignored while the first runs");
  await act(async () => finish({ synced: true }));
  assert.deepEqual(games.map(g => g.appId), [1, 2]);
  assert.equal(pending.current, 2, "the last card's focus moves to the one before it");

  await act(async () => view.render(React.createElement(Probe)));
  remove(games[0]);
  modal.props.onOK();
  account = "two";
  await act(async () => finish({ synced: true }));
  assert.deepEqual(games.map(g => g.appId), [1, 2], "a late answer leaves the new account's list alone");

  await act(async () => view.render(React.createElement(Probe, { readOnly: true })));
  assert.equal(remove, undefined, "another account's wishlist can't be changed");
});

test("Discover keeps price history filters while a Steam chart is open and starts on Trending without a key", async t => {
  session.resetSession();
  const { useDiscoverControls } = load("useDiscoverControls.ts", {
    "./uiStateCache": await import("../src/uiStateCache.ts"), "./utils": utils,
  });
  let discover;
  const Probe = ({ ready }) => {
    discover = useDiscoverControls({ itadApiKey: "" }, "US", ready);
    return null;
  };
  const view = root();
  t.after(async () => {
    await act(async () => view.unmount());
    session.resetSession();
  });
  session.updateSession({ hotDealsFilters: { ...session.DEFAULT_FILTERS, historicalLowOnly: true } });
  await act(async () => view.render(React.createElement(Probe, { ready: false })));
  assert.equal(discover.sort, "for_you", "the choice waits for the saved settings");
  assert.equal(discover.filters.historicalLowOnly, true);
  await act(async () => view.render(React.createElement(Probe, { ready: true })));
  assert.equal(discover.sort, "trending");
  assert.equal(discover.filters.historicalLowOnly, false, "Steam charts have no price history");
  await act(async () => discover.applyFilters({ ...discover.filters, onSaleOnly: true }, true));
  assert.equal(discover.includeFamily, true);
  assert.equal(discover.filters.onSaleOnly, true);
  await act(async () => discover.chooseFeed("hot"));
  assert.equal(discover.filters.historicalLowOnly, true, "the filter returns with an ITAD feed");
});

test("the triggers page to the card about a screen away in the same column", () => {
  const focused = [];
  const { pageCards } = load("browserCards.ts", { "./gamepadFocus": { focusGamepadElement: (_, card) => focused.push(card.id) } });
  let selected = "0-1";
  // Two columns of cards, 200 px tall, in a 600 px list.
  const cards = Array.from({ length: 12 }, (_, i) => {
    const row = Math.floor(i / 2), id = `${row}-${i % 2}`;
    return { id, matches: () => id === selected, getBoundingClientRect: () => ({ top: row * 200, left: (i % 2) * 300, height: 200 }) };
  });
  const list = { clientHeight: 600, querySelectorAll: () => cards };
  const page = direction => { pageCards(list, direction); return focused.splice(0); };
  assert.deepEqual(page(1), ["2-1"]);
  assert.deepEqual(page(-1), [], "nothing is above the first row");
  selected = "5-1";
  assert.deepEqual(page(-1), ["3-1"]);
  assert.deepEqual(page(1), [], "nothing is below the last row");
  selected = "";
  assert.deepEqual(page(1), ["0-0"], "paging down from the toolbar enters the list");
  assert.deepEqual(page(-1), []);
});

test("a New Deals filter that can't be saved goes back, unless another was chosen meanwhile", async t => {
  session.resetSession();
  const saves = [], toasts = [];
  const { useNewDeals } = load("useNewDeals.ts", {
    "@decky/api": { toaster: { toast: message => toasts.push(message.body) },
      call: (_, change) => new Promise((resolve, reject) => saves.push({ change, reject })) },
    "./changes": load("changes.ts", { "./utils.ts": utils }),
    "./ChangeLog": { useJournal: () => ({ account: "one", unseen: 0 }), useNewDealsSince: () => 0, markNewDealsSeen() {} },
  });
  let deals;
  const Probe = () => {
    deals = useNewDeals({ account: "one", open: true, ready: true, games: [], country: "US",
      settings: session.getSession().settings, itadConfigured: false, itadError: null, nowEpochSec: 0 });
    return null;
  };
  const view = root();
  t.after(async () => {
    await act(async () => view.unmount());
    session.resetSession();
  });
  await act(async () => view.render(React.createElement(Probe)));
  const filter = () => session.getSession().settings.newDealsFilter;
  const before = filter();
  await act(async () => deals.showAllDrops());
  assert.equal(deals.filter, "any");
  assert.equal(filter(), before);
  assert.equal(saves.length, 0);
  await act(async () => deals.chooseFilter(before));
  assert.equal(deals.filter, before);
  const failed = deals.chooseFilter("any");
  assert.equal(filter(), "any", "the list changes straight away");
  saves[0].reject(new Error("offline"));
  await failed;
  assert.equal(filter(), before);
  assert.equal(toasts.length, 1);

  const older = deals.chooseFilter("any");
  void deals.chooseFilter("all_time_low");
  saves[1].reject(new Error("offline"));
  await older;
  assert.equal(filter(), "all_time_low", "a late failure leaves the newer choice alone");
});
