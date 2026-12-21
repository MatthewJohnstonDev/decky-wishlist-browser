import * as session from "../src/browserSession.ts";
import { horizontalTarget, verticalTarget, revealControl, pagingFocus, primaryStore, nextGame } from "../src/detailNavigation.ts";
import { browserDownOrRight } from "../src/browserNavigation.ts";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import * as ui from "../src/uiStateCache.ts";
import * as utils from "../src/utils.ts";
import { inputMode, load, mount } from "./harness.mjs";

test("Y opens Settings from the browser and bumper hints flank the four tabs beside Back", async (t) => {
  const { page } = await mount(t, { ready: true });
  const children = (node) => React.Children.toArray(node.props.children).filter(React.isValidElement);
  const browser = children(page).find(node => node.props.onOptionsButton);
  assert.equal(browser.props.onOptionsActionDescription.props.children, "Settings");
  assert.equal(browser.props.onOptionsButton().type.name, "ViewModal");
  const toolbar = children(browser).find(node => node.type.name === "BrowserToolbar");
  const bar = children(toolbar.type(toolbar.props)).find(node => node.props.className === "dwb-tab-bar");
  const [back, tabs, actions] = children(bar);
  assert.equal(back.props["aria-label"], "Back");
  assert.deepEqual(children(tabs).map(node => node.props.onActivate ? "tab" : node.props.button),
    ["LB", "tab", "tab", "tab", "tab", "RB"]);
  assert.deepEqual(children(actions).map(node => node.props["aria-label"] ?? "Settings"), ["Settings", "Refresh"]);
});

test("the list bar folds extra filters into a shortcut to Filters and disappears when a tab has nothing to put in it", async t => {
  const { page } = await mount(t, { ready: true });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const toolbar = nodes(page).find(n => n.type.name === "BrowserToolbar");
  let opened = 0;
  const bar = props => nodes(toolbar.type({ ...toolbar.props, handleOpenFilters: () => { opened++; }, ...props }))
    .find(n => n.props.className === "dwb-list-bar");
  const labels = count => {
    const currentActiveTags = Array.from({ length: count }, (_, i) => ({ key: "k" + i, label: "Filter " + (i + 1) }));
    return nodes(bar({ currentActiveTags, currentHasAnyFilters: true })).filter(n => n.props.className?.startsWith("dwb-active-tag"));
  };
  assert.deepEqual(labels(3).map(n => n.props["aria-label"] ?? n.props.children),
    ["Remove filter Filter 1", "Remove filter Filter 2", "Remove filter Filter 3", "Clear All"]);
  const folded = labels(5);
  assert.deepEqual(folded.map(n => n.props["aria-label"] ?? n.props.children),
    ["Remove filter Filter 1", "Remove filter Filter 2", "3 more filters. Open Filters", "Clear All"]);
  folded[2].props.onActivate();
  assert.equal(opened, 1);

  const removed = [];
  const tags = [{ key: "includeTags", label: "Action", value: "Action" }, { key: "includeTags", label: "Indie", value: "Indie" },
    { key: "excludeTags", label: "Not Horror", value: "Horror", excluded: true }];
  const chips = nodes(bar({ currentActiveTags: tags, currentHasAnyFilters: true, handleRemoveFilterTag: tag => removed.push(tag) }))
    .filter(n => n.props["aria-label"]?.startsWith("Remove filter"));
  assert.equal(new Set(chips.map(n => n.key)).size, 3, "chips of one filter are told apart");
  assert.deepEqual(chips.map(n => n.props.className.includes("is-excluded")), [false, false, true]);
  chips[1].props.onActivate();
  assert.deepEqual(removed, [tags[1]]);

  for (const activeTab of ["new_deals", "calendar"]) {
    assert.equal(bar({ activeTab, summary: null }), undefined);
    assert.ok(bar({ activeTab, summary: "Another account · Read only" }), "a read-only wishlist still says so");
  }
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

test("View and the floating button jump back to the top once the list scrolls past a screen", async t => {
  const view = await mount(t, { ready: true });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const browser = () => nodes(view.page).find(n => n.props.onOptionsButton);
  const card = { dataset: { dwbAppid: "1" } };
  const container = { scrollTop: 0, clientHeight: 700,
    querySelector: selector => selector === ".dwb-card" ? card : null };
  browser().ref.current = container;
  const scroll = top => act(async () => {
    container.scrollTop = top;
    browser().props.onScroll({ currentTarget: container });
  });
  const button = () => nodes(view.page).find(n => n.props.className === "dwb-back-to-top");
  const press = (is_repeat = false) => act(async () => browser().props.onButtonDown(
    { detail: { button: 13, is_repeat }, stopPropagation() {}, preventDefault() {} }));

  // The floating button is for the mouse and touch. Controllers and keyboards get the View / F8 hint.
  t.after(() => inputMode().setInputMode("controller"));
  await scroll(600);
  assert.equal(button(), undefined, "no button within the first screen");
  assert.equal(browser().props.actionDescriptionMap, undefined);
  await scroll(2400);
  assert.equal(button(), undefined, "no floating button for a controller");
  assert.equal(browser().props.actionDescriptionMap[13], "Back to top");
  await act(async () => inputMode().setInputMode("pointer"));
  assert.ok(button(), "button appears for the pointer after scrolling past a screen");
  await press(true);
  assert.equal(container.scrollTop, 2400, "a held View button does not repeat");
  await press();
  assert.equal(container.scrollTop, 0);
  assert.equal(ui.uiStateCache.scrollTop, 2400, "the saved position updates from the scroll event, not the jump");
  await scroll(0);
  assert.equal(ui.uiStateCache.scrollTop, 0);
  assert.equal(button(), undefined);
  await scroll(3000);
  await act(async () => button().props.onClick());
  assert.equal(container.scrollTop, 0);
});

test("Bumper entry to Discover does not restore a cached card over the tab", async t => {
  const view = await mount(t, { ready: true });
  ui.uiStateCache.hotDealsLastAppId = 2;
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const press = button => act(async () => nodes(view.page).find(n => n.props.onOptionsButton)
    .props.onButtonDown({ detail: { button }, stopPropagation() {}, preventDefault() {} }));
  for (const button of [6, 6, 6, 5]) {
    await press(button);
    if (session.getSession().activeTab === "hot_deals") {
      assert.equal(nodes(view.page).find(n => n.props.restoreCardFocus !== undefined).props.restoreCardFocus, false);
    }
  }
  assert.equal(session.getSession().activeTab, "hot_deals");
});

test("browser Down from Back or a tab goes to the selected section, then filters, then games", () => {
  const control = () => { const el = { closest: () => el }; return el; };
  const back = control(), tab = control(), settings = control();
  const card = {};
  const bar = { contains: el => [back, tab, settings].includes(el), querySelector: () => back };
  const targets = { ".dwb-tab-bar": bar, ".dwb-main-tabs": { contains: el => el === tab }, ".dwb-card": card };
  const browser = { contains: () => true, querySelector: selector => targets[selector] ?? null };
  assert.equal(browserDownOrRight(browser, back, false), null, "Right keeps Steam's choice");
  assert.equal(browserDownOrRight(browser, back, true), card);
  assert.equal(browserDownOrRight(browser, tab, true), card);
  assert.equal(browserDownOrRight(browser, settings, true), null, "Settings and Refresh keep Steam's choice");
  targets[".dwb-active-tag"] = {};
  assert.equal(browserDownOrRight(browser, tab, true), targets[".dwb-active-tag"]);
  targets[".dwb-subtab-bar .dwb-chip-active"] = {};
  assert.equal(browserDownOrRight(browser, back, true), targets[".dwb-subtab-bar .dwb-chip-active"]);
  assert.equal(browserDownOrRight(browser, tab, false), null);
});

function navControl(group, left, top, { disabled = false, selected = false, hidden = false } = {}) {
  const item = {
    closest: selector => selector.includes(".dwb-detail-tab,") ? item : selector === ".dwb-detail-info" ? null : group,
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
    el.closest = selector => selector.includes(".dwb-detail-tab,") ? el : selector === ".dwb-detail-info" ? null : links;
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

test("Triggers switch Calendar views and New Deals filters, and collection tabs keep All available", async t => {
  const view = await mount(t, { ready: true });
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const toolbar = () => nodes(view.page).find(n => n.type.name === "BrowserToolbar");
  const press = button => act(async () => nodes(view.page).find(n => n.props.onOptionsButton)
    .props.onButtonDown({ detail: { button }, stopPropagation() {}, preventDefault() {} }));
  const bar = extra => nodes(toolbar().type({ ...toolbar().props, ...extra })).find(n => n.props.className?.includes("dwb-feed-bar"));
  let selected;
  const items = nodes(bar({ collections: [{ id: "abc", name: "RPGs" }], chooseCollection: id => { selected = id; } })).filter(n => n.props.onActivate);
  assert.deepEqual(items.map(n => n.props.children), ["All", "RPGs"]);
  items[1].props.onClick();
  assert.equal(selected, "abc");
  items[0].props.onActivate();
  assert.equal(selected, undefined);
  assert.equal(bar(), undefined, "Wishlist without collections has no section bar");
  await press(5);
  assert.equal(toolbar().props.activeTab, "calendar");
  assert.deepEqual(nodes(bar()).filter(n => n.type?.name === "ButtonHint").map(n => n.props.button), ["LT", "RT"]);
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

  // New Deals is a tab of its own. Its sections are the deal filters, the same setting as in Settings.
  await press(6);
  await press(6);
  assert.equal(toolbar().props.activeTab, "new_deals");
  const filters = () => nodes(bar()).filter(n => n.props.onActivate);
  // No deal history has loaded here, so the filters show no counts.
  assert.deepEqual(filters().map(n => n.props.children), ["Any price drop", "Great deals", "All-time low"]);
  assert.equal(filters().find(n => n.props["aria-pressed"]).props.children, "Great deals");
  await press(8);
  assert.equal(session.getSession().settings.newDealsFilter, "all_time_low");
  await press(8);
  assert.equal(session.getSession().settings.newDealsFilter, "any", "the filters wrap");
  await press(7);
  assert.equal(session.getSession().settings.newDealsFilter, "all_time_low");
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

  // Wishlist -> New Deals -> Discover via RB keeps toolbar visible (scrollTop = 0)
  await press(6);
  assert.equal(session.getSession().activeTab, "new_deals");
  container.scrollTop = 600;
  await press(6);
  assert.equal(session.getSession().activeTab, "hot_deals");
  assert.equal(container.scrollTop, 0);

  // Discover -> Calendar via RB keeps toolbar visible even with saved calendarScrollTop
  container.scrollTop = 400;
  await press(6);
  assert.equal(session.getSession().activeTab, "calendar");
  assert.equal(container.scrollTop, 0);

  // Calendar Upcoming -> Recent via RT keeps focused subtab chip visible even with saved recentScrollTop
  container.scrollTop = 500;
  await press(8);
  assert.equal(session.getSession().calendarSubTab, "recent");
  assert.equal(container.scrollTop, 0);

  // Calendar -> Wishlist via RB keeps toolbar visible even with saved scrollTop
  container.scrollTop = 450;
  await press(6);
  assert.equal(session.getSession().activeTab, "wishlist");
  assert.equal(container.scrollTop, 0);

  // New Deals filter via RT keeps the focused section chip visible
  await press(6);
  assert.equal(session.getSession().activeTab, "new_deals");
  container.scrollTop = 300;
  await press(8);
  assert.equal(session.getSession().settings.newDealsFilter, "all_time_low");
  assert.equal(container.scrollTop, 0);
});

test("Details moves directly between game controls and stores, skipping disabled, hidden and unlinked offers", () => {
  const previous = navControl(null, 120, 5);
  const next = navControl(null, 210, 15);
  const shortcut = navControl(null, 870, 0);
  const primary = navControl(null, 1000, 0);
  let buttons = [navControl(null, 0, 0, { disabled: true }), previous, next,
    navControl(null, 750, 0, { hidden: true }), shortcut, primary];
  const header = { querySelectorAll: () => buttons };
  const root = { contains: el => buttons.includes(el) };
  for (const button of buttons) {
    button.closest = selector => selector === ".dwb-detail-info" ? header : button;
  }
  assert.equal(horizontalTarget(root, previous, -1), previous);
  assert.equal(horizontalTarget(root, previous, 1), next);
  assert.equal(horizontalTarget(root, next, 1), shortcut);
  assert.equal(horizontalTarget(root, shortcut, -1), next);
  assert.equal(horizontalTarget(root, shortcut, 1), primary);
  assert.equal(horizontalTarget(root, primary, 1), primary);
  assert.equal(horizontalTarget(root, primary, -1), shortcut);
  const content = { scrollTop: 120 };
  revealControl({ querySelector: () => content }, { closest: selector => selector === ".dwb-detail-info" ? header : null });
  assert.equal(content.scrollTop, 0);
  next.matches = () => true;
  buttons = buttons.filter(button => button !== shortcut);
  assert.equal(horizontalTarget(root, previous, 1), primary);
  assert.equal(horizontalTarget(root, primary, -1), previous);
});

test("Hardware triggers retain the focused control or fall back to the selected tab for game-specific rows", () => {
  const root = { contains: () => true };
  const focused = (name, group) => {
    const control = {
      matches: selector => selector === name,
      closest: selector => selector.includes(".DialogButton") ? control :
        selector === group ? { children: [{}, control] } : null,
    };
    return pagingFocus(root, control);
  };
  assert.equal(focused(primaryStore), primaryStore);
  assert.equal(focused(nextGame), nextGame);
  assert.equal(focused(".dwb-steam-shortcut"), ".dwb-steam-shortcut");
  assert.equal(focused(".dwb-expand"), ".dwb-expand");
  assert.equal(focused(".dwb-detail-tab", ".dwb-detail-tabs"), ".dwb-detail-tab:nth-child(2)");
  assert.equal(focused(".dwb-retail-row", ".dwb-price-panel"), ".dwb-detail-tabs .is-selected");
  assert.equal(focused(".dwb-media-thumb", ".dwb-media-controls"), ".dwb-media-thumb[aria-current=true]");
});
