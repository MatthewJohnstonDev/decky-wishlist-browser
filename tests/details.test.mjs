import { isInDetailTabs } from "../src/detailNavigation.ts";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as priceHistory from "../src/priceHistory.ts";
import * as utils from "../src/utils.ts";
import { load, mount } from "./harness.mjs";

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
