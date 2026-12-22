import * as session from "../src/browserSession.ts";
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
  const { renderToStaticMarkup: renderChart } = await import("react-dom/server");
  const both = renderChart(chart());
  assert.match(both, /<circle r="2.8"/);
  assert.match(both, /<path d="M0 -3.6/);
  assert.match(both, /stroke-dasharray="1 3".*stroke-dasharray="7 3"/);
  assert.match(both, /3 \/ 3/);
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

test("Compact details header, on-screen triggers and independent trailer preferences", async t => {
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
  const position = () => nodes(tree).find(n => n.props.className === "dwb-game-position").props.children.join("");
  await view.render(React.createElement(Details));
  const header = nodes(tree).find(n => n.props.className === "dwb-detail-info");
  const store = nodes(header).find(n => n.props.onOKActionDescription === "Open Fanatical");
  assert.equal(store.props["aria-label"], "Open Fanatical · £10.50");
  assert.equal(nodes(header).find(n => n.props.history).props.best.price, 1050);
  const primary = nodes(header).find(n => n.props.className === "dwb-detail-actions");
  assert.deepEqual(nodes(primary).filter(n => n.props.onClick), [store]);
  assert.ok(!nodes(header).some(n => n.props.children === "Best now"));
  const titleArea = nodes(header).find(n => n.props.className === "dwb-detail-nav");
  assert.equal(nodes(titleArea).find(n => n.props.role === "heading").props.children, "Game 4");
  assert.equal(position(), "4 / 8");
  assert.deepEqual(nodes(titleArea).filter(n => n.props.onClick || n.props.role === "heading" ||
    n.props.className === "dwb-game-position").map(n => n.props["aria-label"] ?? n.props.className),
    ["Previous game", "dwb-detail-name", "Next game", "dwb-game-position"],
    "the counter sits outside the triggers so it cannot push the title off centre");
  assert.ok(!nodes(titleArea).some(n => n.type === "img"), "no game artwork in the header");
  assert.deepEqual(nodes(titleArea).filter(n => n.props.onClick).map(n => n.props["aria-label"]),
    ["Previous game", "Next game"]);
  // As in the browser, the bumpers change the game and the triggers move within it (pricing tabs, media).
  const hints = className => nodes(tree).filter(n => n.type?.name === "ButtonHint" && n.props.className === className)
    .map(n => n.props.button);
  assert.deepEqual(hints("dwb-bumper"), ["LB", "RB"]);
  assert.deepEqual(hints("dwb-bumper dwb-tab-hint"), ["LT", "RT"]);
  assert.ok(!nodes(tree).some(n => n.props.children === "Game actions"));
  assert.equal(find("onMenuButton").onMenuActionDescription, "Game actions");
  assert.ok(!nodes(header).some(n => n.props.className === "dwb-return"));
  assert.equal(find("onCancelButton").onCancelActionDescription, "Back to Discover · For You");
  const facts = nodes(find("facts").facts);
  assert.equal(facts.find(n => n.type === "small").props.children[0], "1.2k");
  assert.ok(facts.some(n => n.type === "strong" && n.props.children === 88));
  await click("Next game");
  await click("Next game");
  assert.equal(position(), "6 / 8");
  await click("Next game");
  assert.equal(find("onCancelButton").onCancelActionDescription, "Back to Discover · For You");
  assert.equal(position(), "7 / 8");
  await click("Previous game");
  assert.equal(position(), "6 / 8");
  assert.equal(find("autoplay").game.appId, 6);
  assert.equal(find("autoplay").autoplay, true);
  assert.equal(find("sound").sound, false, "trailers start muted until sound is turned on");
  await act(async () => find("sound").toggleSound());
  assert.equal(find("sound").sound, true);
  assert.equal(find("autoplay").autoplay, true);
  find("onMenuButton").onMenuButton();
  await act(async () => view.modal.props.actions.find(([label]) => label === "Turn off trailer autoplay")[1]());
  const overviewKey = nodes(tree).find(n => n.props.autoplay !== undefined).key;
  assert.equal(find("listing").tab, "All Deals");
  assert.deepEqual(nodes(tree).filter(n => n.props.className?.startsWith("dwb-detail-tab "))
    .map(n => n.props.children), ["All Deals"]);
  assert.deepEqual(nodes(tree).filter(n => n.props.className?.split(" ").includes("dwb-detail-tab"))
    .map(n => n.props.children), ["All Deals", "Price History", "Steam Reviews", "Metacritic"]);
  const selectTab = label => act(async () => nodes(tree).find(n => n.props.children === label && n.props.onActivate).props.onActivate());
  for (const [source, label] of [["steam", "Steam Reviews"], ["metacritic", "Metacritic"]]) {
    await act(async () => find("onOpenReviews").onOpenReviews(source));
    assert.equal(nodes(tree).find(n => n.props.className === "dwb-detail-tab is-selected").props.children, label);
  }
  await selectTab("Price History");
  assert.equal(find("listing").tab, "Price History");
  assert.equal(nodes(tree).find(n => n.props.autoplay !== undefined).key, overviewKey);
  assert.equal(find("sound").sound, true);
  await selectTab("All Deals");
  assert.equal(find("listing").tab, "All Deals");
  await view.render(React.createElement(Details, { key: "reopen" }));
  assert.equal(find("autoplay").autoplay, false);
  assert.equal(find("sound").sound, true, "a saved choice is kept");
});

test("The primary store opens the displayed offer, preferring Steam on ties and skipping missing links", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  let tree;
  function Details({ price, url }) {
    const game = { ...view.games[0], priceCents: price, country: "GB", itad: {
      current: { shopId: 6, shopName: "Fanatical", priceCents: 1200, currency: "GBP", url },
    } };
    tree = view.GameDetailsPage({ game, country: "GB", returnSection: "Wishlist", onReturn: () => {} });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const link = "https://example.org/";
  for (const [price, url, destination, amount] of [
    [1000, link, 1, 1000], [1200, link, 1, 1200], [1500, link, link, 1200],
    [null, link, link, 1200], [1500, null, 1, 1500], [null, null, 1, undefined],
  ]) {
    await view.render(React.createElement(Details, { price, url, key: String(price) + url }));
    const header = nodes(tree).find(n => n.props.className === "dwb-detail-info");
    const actions = nodes(header).find(n => n.props.className === "dwb-detail-actions");
    const buttons = nodes(actions).filter(n => n.props.onClick);
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].props.onOKActionDescription, destination === 1 ? "Open Steam Store" : "Open Fanatical");
    assert.equal(nodes(header).find(n => n.props.history).props.best?.price, amount);
    buttons[0].props.onClick();
    assert.equal(view.openedStores.at(-1), destination);
    nodes(tree).find(n => n.props.onMenuButton).props.onMenuButton();
    const steam = view.modal.props.actions.filter(([name]) => name === "Open Steam Store");
    assert.equal(steam.length, destination === link ? 1 : 0);
    if (steam.length) {
      steam[0][1]();
      assert.equal(view.openedStores.at(-1), 1);
    }
    const pricePanel = nodes(header).find(n => n.props.history);
    const shortcuts = nodes(pricePanel.type(pricePanel.props)).filter(n => n.props.onClick);
    assert.equal(shortcuts.length, destination === link && price != null ? 1 : 0);
    if (shortcuts.length) {
      const amounts = nodes(pricePanel.type(pricePanel.props)).filter(n => n.type === "s");
      assert.equal(amounts.length, 0, "a full-price Steam shortcut already shows the base");
    }
  }
});

test("Steam shortcut opens the current game on Steam and distinguishes its sale price from the crossed-out base", async t => {
  const view = await mount(t, { ready: true, count: 2 });
  const returned = [];
  let tree;
  const games = view.games.map(game => ({ ...game, country: "GB", priceCents: 874, originalPriceCents: 3499,
    discountPct: 75, itad: { current: { shopId: 6, shopName: "Fanatical", priceCents: 631,
      currency: "GBP", url: "https://example.org/" } } }));
  function Details() {
    tree = view.GameDetailsPage({ game: games[0], games, country: "GB", onReturn: id => returned.push(id) });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  await view.render(React.createElement(Details));
  await act(async () => nodes(tree).find(n => n.props["aria-label"] === "Next game").props.onClick());
  const price = nodes(tree).find(n => n.props.history);
  const shortcut = nodes(price.type(price.props)).find(n => n.props.onClick);
  assert.ok(shortcut);
  assert.equal(nodes(price.type(price.props)).find(n => n.type === "s").props.children, "£34.99");
  assert.equal(nodes(shortcut).some(n => n.type === "s"), false);
  assert.match(React.Children.toArray(shortcut.props.children).filter(c => typeof c === "string").join(""), /Steam £8.74/);
  assert.equal(shortcut.props.onOKActionDescription, "Open Steam Store · £8.74");
  assert.ok(!shortcut.props.preferredFocus);
  shortcut.props.onClick();
  assert.deepEqual(returned, [2]);
  assert.deepEqual(view.openedStores, [2]);
});

test("Refreshed voucher offers update the header link and price together without filtering All Deals", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  let tree;
  function Details() {
    const game = { ...view.games[0], priceCents: 1500, country: "GB" };
    tree = view.GameDetailsPage({ game, country: "GB", onReturn: () => {} });
    return null;
  }
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  await view.render(React.createElement(Details));
  const header = () => nodes(nodes(tree).find(n => n.props.className === "dwb-detail-info"));
  assert.equal(header().find(n => n.props.onClick).props.onOKActionDescription, "Open Steam Store");
  const req = view.pending.find(p => p.method === "get_game_deals");
  const shop = { shopId: 6, shopName: "Fanatical", priceCents: 900, currency: "GBP", url: "https://example.org/", voucher: "SALE" };
  await act(async () => req.resolve({ itadConfigured: true, deals: [
    { ...shop, shopId: 7, shopName: "Unlinked", priceCents: 850, url: null, voucher: null }, shop,
  ] }));
  const button = header().find(n => n.props.onClick);
  assert.equal(button.props["aria-label"], "Open Fanatical · £9.00 · Code · SALE");
  assert.equal(button.props.onSecondaryActionDescription, "Copy voucher");
  assert.equal(header().find(n => n.props.history).props.best.price, 900);
  assert.equal(nodes(tree).filter(n => n.props.className === "dwb-retail-row").length, 3);
  button.props.onClick();
  assert.deepEqual(view.openedStores, [shop.url]);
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
  await press(8);
  await press(8, true);
  await press(7);
  await act(async () => details().onPlayAction("Pause trailer"));
  assert.equal(panel().props.onOptionsActionDescription, "Pause trailer");
  for (const is_repeat of [false, true]) {
    panel().props.onOptionsButton({ detail: { is_repeat }, preventDefault() {}, stopPropagation() {} });
  }
  assert.deepEqual(steps, [1, -1, "toggle"]);
  assert.equal(contentOf(tree).find(n => n.props.listing).props.tab, "All Deals");
  await act(async () => contentOf(tree).find(n => n.props.children === "Price History" && n.props.onActivate).props.onActivate());
  await press(6, true);
  await press(5);
  await press(5);
  assert.deepEqual(requests().map(p => p.args[0]), [1, 3]);
  await press(6);
  await press(6);
  await press(6);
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

test("A deal chosen in Quick Access opens its Deals & Details from New Deals, or from the wishlist", async t => {
  const now = Date.now();
  const drop = (appId, at) => ({ appId, name: "Game " + appId, kind: "Price drops", at, description: "",
    priceCents: 500, currency: "USD", historicalLow: true, notable: true });
  const view = await mount(t, {
    tab: "new_deals", ready: true, count: 6,
    journal: { account: "account", log: { seen: 0, previous: {}, events: [drop(3, now - 1000), drop(5, now - 2000)] }, unseen: 2 },
    editGames: games => games.forEach(game => Object.assign(game, { priceCents: 500, currency: "USD", country: "US" })),
  });
  const previous = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => cb();
  t.after(() => { window.requestAnimationFrame = previous; });
  const nodes = node => React.isValidElement(node)
    ? [node, ...React.Children.toArray(node.props.children).flatMap(nodes)] : [];
  const details = () => nodes(view.page).find(node => node.type === view.GameDetailsPage)?.props;
  assert.equal(details(), undefined);

  await act(async () => session.updateSession({ openDetails: 3 }));
  // Opened from New Deals, so LB / RB page through the deals ChangeLog lists (not rendered here).
  assert.equal(details().game.appId, 3);
  assert.equal(details().returnSection, "New Deals");
  assert.equal(session.getSession().openDetails, null, "it opens once");
  await act(async () => details().onReturn(3));
  assert.equal(details(), undefined);

  // A game New Deals doesn't list yet opens from the wishlist once the deal history has had a moment.
  const realSetTimeout = globalThis.setTimeout;
  let fallback;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => ms === 2000 ? (fallback = fn, 0) : realSetTimeout(fn, ms, ...args));
  await act(async () => session.updateSession({ openDetails: 4 }));
  assert.equal(details(), undefined);
  assert.ok(fallback, "waits for the deal history before falling back");
  await act(async () => fallback());
  assert.equal(details().game.appId, 4);
  assert.equal(session.getSession().openDetails, null);
});

test("Details takes over the browser and reveals a paginated game on return", async t => {
  const view = await mount(t, { ready: true, count: 40 });
  const previous = window.requestAnimationFrame;
  window.requestAnimationFrame = cb => cb();
  t.after(() => { window.requestAnimationFrame = previous; });
  // The cards are inside the Wishlist tab's own components.
  const wishlistParts = ["WishlistTab", "CardRows"];
  const nodes = node => !React.isValidElement(node) ? [] : wishlistParts.includes(node.type.name)
    ? [node, ...nodes(node.type(node.props))]
    : [node, ...React.Children.toArray(node.props.children).flatMap(nodes)];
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
  assert.match(overview, /£10.50.*-58%.*<s[^>]*>£25.00.*data-low="near".*50p above all-time low/);
  assert.doesNotMatch(overview, /Now \+/);
  assert.match(render("Overview", { best: { price: 1151 } }), /data-low="normal".*£1.51 above all-time low/);
  assert.equal(overview.match(/£10.50/g).length, 1);
  assert.match(render("Overview", { game: { country: "US", itad: { lowest: { currency: "USD", priceCents: 1048 } } } }), /\$0.02 above all-time low/);
  assert.doesNotMatch(render("Overview", { game: { country: "GB" } }), /data-low=/);
  assert.match(render("Overview", { best: undefined, game: { isComingSoon: true } }), /Price TBA/);
  assert.match(render("Overview", { best: undefined, loading: false }), /No price available/);
  assert.match(render("Overview", { best: { shop: "Other", price: 500, cut: 50 } }), /£5.00.*-80%.*data-low="record".*★ All-time low/);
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
  assert.match(render("Overview", { listing: { originalPriceCents: null },
    best: { steam: false, price: 1050, regular: 2100 } }), /-50%.*Store base.*£21.00/);
  assert.doesNotMatch(render("Overview", { game: { country: "GB", isFree: true, itad: game.itad },
    listing: { priceCents: 0, discountPct: 0 }, best: { price: 0 } }), /data-low=|dwb-header-saving/);
  assert.doesNotMatch(overview, /Excellent|£21.00/);
  assert.match(render("Price History"), /Excellent/);
  assert.match(render("Price History"), /All-time low.*50p above all-time low/);
  assert.match(render("Price History", { game: { ...game, priceCents: 980 } }), /20p below all-time low/);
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

test("Details keeps the title, position and store controls visible while switching games and moving down", async t => {
  const view = await mount(t, { ready: true, count: 7 });
  let tree;
  function Details() {
    tree = view.GameDetailsPage({ game: view.games[0], games: view.games, country: "US" });
    return null;
  }
  await view.render(React.createElement(Details));
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  const panel = () => nodes(tree).find(n => n.props.onButtonDown).props;
  const check = (number, preferred) => {
    const header = nodes(tree).find(n => n.props.className === "dwb-detail-info");
    const find = label => nodes(header).find(n => n.props["aria-label"] === label).props;
    assert.equal(nodes(header).find(n => n.props.className === "dwb-detail-name").props.children, "Game " + number);
    assert.equal(nodes(header).find(n => n.props.className === "dwb-game-position").props.children.join(""), number + " / 7");
    assert.equal(find("Previous game").disabled, number === 1);
    assert.equal(find("Next game").disabled, number === 7);
    assert.deepEqual(nodes(header).filter(n => n.props.preferredFocus).map(n => n.props["aria-label"]), [preferred]);
    assert.ok(nodes(header).some(n => n.props.onOKActionDescription === "Open Steam Store"));
    assert.ok(!nodes(header).some(n => n.props.className === "dwb-strip"));
  };
  const press = button => act(async () => panel().onButtonDown({ detail: { button }, stopPropagation() {}, preventDefault() {} }));
  check(1, "Open Steam Store");
  await press(6);
  check(2, "Open Steam Store");
  await press(5);
  check(1, "Open Steam Store");
  const click = label => act(async () => nodes(tree).find(n => n.props["aria-label"] === label).props.onClick());
  for (let i = 2; i <= 7; i++) {
    await click("Next game");
    check(i, i === 7 ? "Previous game" : "Next game");
  }
  await press(6);
  check(7, "Previous game");
  await click("Previous game");
  check(6, "Previous game");
  await act(async () => panel().onKeyDown({ key: "ArrowDown" }));
  check(6, "Previous game");
});

test("A single game keeps its full title and the Steam button without inactive navigation", async t => {
  const view = await mount(t, { ready: true, count: 1 });
  const game = { ...view.games[0], name: "A long title with a subtitle and a special edition", priceCents: 12345 };
  let tree;
  const nodes = el => React.isValidElement(el) ? [el, ...React.Children.toArray(el.props.children).flatMap(nodes)] : [];
  function Details() {
    tree = view.GameDetailsPage({ game, games: [game], country: "US" });
    return null;
  }
  await view.render(React.createElement(Details));
  const check = () => {
    const header = nodes(tree).find(n => n.props.className === "dwb-detail-info");
    const title = nodes(header).find(n => n.props.role === "heading");
    assert.equal(title.props.children, game.name);
    assert.equal(title.props.title, game.name);
    assert.ok(!nodes(header).some(n => n.type?.name === "ButtonHint" || n.props.className === "dwb-game-position"));
    const actions = nodes(header).filter(n => n.props.onClick);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].props.onOKActionDescription, "Open Steam Store");
    assert.equal(actions[0].props.preferredFocus, true);
    assert.equal(actions[0].props["aria-label"], "Open Steam Store · $123.45");
    assert.equal(nodes(header).find(n => n.props.history).props.best.price, 12345);
  };
  check();
  for (const button of [7, 8]) {
    await act(async () => nodes(tree).find(n => n.props.onButtonDown).props
      .onButtonDown({ detail: { button }, stopPropagation() {}, preventDefault() {} }));
    check();
  }
});

test("Game Details highlights the discounted price and keeps its store in sync", async (t) => {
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
  const { renderToStaticMarkup } = await import("react-dom/server");
  const checkOffer = (store, price, discounted) => {
    const header = allNodes(tree).find(n => n.props.className === "dwb-detail-info");
    const button = allNodes(header).find(n => n.props.onClick);
    assert.equal(button.props.onOKActionDescription, store);
    const markup = renderToStaticMarkup(allNodes(header).find(n => n.props.history));
    assert.ok(markup.includes(price));
    assert.equal(markup.includes('data-discounted="true"'), discounted);
    assert.equal(markup.includes("dwb-header-saving"), discounted);
  };

  // Discounted tie with retailer
  await view.render(React.createElement(Details, { key: "tie-disc", price: 1000, discountPct: 50, retailerPrice: 1000 }));
  checkOffer("Open Steam Store", "£10.00", true);

  // Discounted Steam-only
  await view.render(React.createElement(Details, { key: "solo-disc", price: 1000, discountPct: 50, retailerPrice: null }));
  checkOffer("Open Steam Store", "£10.00", true);

  // Full-price Steam-only
  await view.render(React.createElement(Details, { key: "solo-full", price: 2000, discountPct: 0, retailerPrice: null }));
  checkOffer("Open Steam Store", "£20.00", false);

  // Discounted Steam beaten by cheaper retailer
  await view.render(React.createElement(Details, { key: "beaten", price: 1200, discountPct: 40, retailerPrice: 900 }));
  checkOffer("Open Fanatical", "£9.00", true);
});

test("Game Details LT/RT switches tabs when focused on tabs or tab content, and steps media otherwise", async (t) => {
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

  // Press RT while on tab -> switches from All Deals to Price History (does not step media)
  await act(async () => {
    panelNode().props.onButtonDown({ target: tabEl, detail: { button: 8, is_repeat: false }, preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(selectedTab(), "Price History");
  assert.deepEqual(mediaSteps, []);

  // Press LT while on tab -> returns to All Deals
  await act(async () => {
    panelNode().props.onButtonDown({ target: tabEl, detail: { button: 7, is_repeat: false }, preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(selectedTab(), "All Deals");
  assert.deepEqual(mediaSteps, []);

  // Press RT while outside tabs -> steps media instead of changing tabs
  await act(async () => {
    panelNode().props.onButtonDown({ target: mediaEl, detail: { button: 8, is_repeat: false }, preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(selectedTab(), "All Deals");
  assert.deepEqual(mediaSteps, [1]);
});
