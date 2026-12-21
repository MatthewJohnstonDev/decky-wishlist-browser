import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as filtering from "../src/filtering.ts";
import * as ui from "../src/uiStateCache.ts";
import { makeGame } from "./gameFixture.mjs";
import { load } from "./harness.mjs";

const nodes = element => React.isValidElement(element)
  ? [element, ...React.Children.toArray(element.props.children).flatMap(nodes)] : [];
const text = element => React.isValidElement(element)
  ? React.Children.toArray(element.props.children).map(text).join("") : typeof element === "object" ? "" : String(element ?? "");

const GAMES = [
  makeGame({ appId: 1, tags: ["Action", "Roguelike"], priceCents: 999, discountPct: 50, categories: [2] }),
  makeGame({ appId: 2, tags: ["Action", "Horror"], priceCents: 1999, categories: [2, 9] }),
  makeGame({ appId: 3, tags: ["Horror"], priceCents: 2999, familyCopies: 1 }),
];

async function open(t, props = {}) {
  const focused = [];
  const applied = [];
  let closed = 0, tree;
  const { FiltersModal } = load("FiltersModal.tsx", {
    "./filtering": filtering, "./uiStateCache": ui,
    "./gamepadFocus": { focusGamepadElement: (_, element) => focused.push(element) },
  });
  const all = {
    mode: "wishlist", initialFilters: ui.createResetFilters(), country: "US", gamesForCount: GAMES,
    onApply: (...args) => applied.push(args), closeModal: () => { closed += 1; }, ...props,
  };
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => root.unmount()));
  await act(async () => root.render(React.createElement(() => { tree = FiltersModal(all); return null; })));
  const find = match => nodes(tree).find(match);
  const byClass = name => find(n => n.props.className?.split(" ").includes(name));
  const categories = () => nodes(tree).filter(n => n.props.className?.startsWith("dwb-filters-category"));
  const pills = () => nodes(tree).filter(n => n.props.className?.startsWith("dwb-filter-pill"));
  const pill = label => pills().find(n => nodes(n).some(c => c.type === "span" && c.props.children === label));
  const shell = () => byClass("dwb-filters-shell");
  return {
    focused, applied, get closed() { return closed; }, find, byClass, categories, pills, pill, shell,
    labels: () => pills().map(text),
    current: () => text(nodes(byClass("is-active")).find(n => n.type === "strong")),
    summary: name => text(nodes(categories().find(n => text(n).startsWith(name))).find(n => n.type === "span")),
    go: name => act(async () => categories().find(n => text(n).startsWith(name)).props.onGamepadFocus()),
    press: (label) => act(async () => pill(label).props.onActivate()),
    bumper: (button, detail = {}) => act(async () => shell().props.onButtonDown({ detail: { button, ...detail } })),
    apply: () => text(byClass("dwb-filters-apply")).trim(),
  };
}

test("Filters steps through its categories with LB / RB and keeps the selection in the same area", async t => {
  const modal = await open(t, { showFamilyOption: true });
  assert.deepEqual(modal.categories().map(n => text(nodes(n).find(c => c.type === "strong"))),
    ["Price & deals", "Genres & tags", "Features", "Reviews & scores", "Steam Deck", "Length & release", "Ownership"]);
  assert.equal(modal.current(), "Price & deals");

  const main = nodes(modal.shell()).find(n => n.props.className === "dwb-filters-main");
  const pane = modal.byClass("dwb-filters-pane");
  const refOf = element => element.props.ref ?? element.ref;
  const doc = { activeElement: "chip" };
  refOf(main).current = { ownerDocument: doc, contains: x => x !== "footer", querySelector: () => "category" };
  refOf(pane).current = { contains: x => x === "chip", querySelector: () => "first chip" };

  await modal.bumper(6);
  assert.equal(modal.current(), "Genres & tags");
  doc.activeElement = "nav";
  await modal.bumper(6, { is_repeat: true });
  assert.equal(modal.current(), "Genres & tags", "holding the button does not race through them");
  await modal.bumper(5);
  await modal.bumper(5);
  assert.equal(modal.current(), "Ownership", "wraps");
  doc.activeElement = "footer";
  await modal.bumper(6);
  assert.deepEqual(modal.focused, ["first chip", "category", "category"], "the footer keeps its selection");
  await modal.bumper(1);
  assert.equal(modal.current(), "Price & deals");
  assert.equal(modal.focused.length, 3);
});

test("Filters lists what is picked under each category, counts matches live and applies with X from anywhere", async t => {
  const modal = await open(t, { initialFilters: { ...ui.createResetFilters(), searchQuery: "sample", collectionId: "c" } });
  assert.equal(modal.apply(), "Show 3 games");
  assert.equal(modal.byClass("dwb-filters-count"), undefined);
  await modal.press("On sale");
  assert.equal(modal.apply(), "Show 1 game");
  assert.equal(modal.shell().props.onSecondaryActionDescription, "Show 1 game");
  await modal.press("On sale");
  await modal.press("≤ $20");
  assert.equal(modal.apply(), "Show 2 games");
  assert.equal(modal.summary("Price & deals"), "≤ $20");

  await modal.go("Genres");
  assert.deepEqual(modal.labels(), ["Match any", "Match all", "Action2", "Horror2", "Roguelike1"], "genres lead, then other tags");
  await modal.press("Action");
  await modal.press("Horror");
  assert.match(modal.pill("Action").props["aria-label"], /included/);
  assert.equal(modal.apply(), "Show 2 games");
  await modal.press("Horror");
  assert.match(modal.pill("Horror").props.className, /is-excluded/);
  assert.equal(modal.summary("Genres"), "Action, Not Horror");
  assert.equal(modal.apply(), "Show 1 game");
  await modal.press("Horror");
  assert.match(modal.pill("Horror").props["aria-label"], /off/);
  await modal.press("Horror");
  await modal.press("Match all");
  assert.equal(modal.apply(), "Show 1 game");
  assert.equal(text(modal.byClass("dwb-filters-count")), "3");

  await act(async () => modal.shell().props.onSecondaryButton());
  assert.equal(modal.closed, 1);
  const [[filters, family]] = modal.applied;
  assert.equal(family, undefined);
  assert.deepEqual([filters.includeTags, filters.matchAll, filters.maxPrice], [["Action", "Horror"], true, 20]);

  await act(async () => modal.find(n => n.props.children === "Reset all").props.onClick());
  assert.equal(modal.apply(), "Show 3 games");
  await act(async () => modal.shell().props.onSecondaryButton());
  assert.deepEqual([modal.applied[1][0].searchQuery, modal.applied[1][0].collectionId], ["sample", "c"], "Reset keeps search and collection");
});

test("Filters keeps typed prices, finds tags and lets a preset's missing tag be cleared", async t => {
  const modal = await open(t, { initialFilters: { ...ui.createResetFilters(), excludeTags: ["Farming Sim"] } });
  const field = label => modal.find(n => n.props.onChange && (n.props.label === label || n.props.placeholder === label));
  const type = (label, value) => act(async () => field(label).props.onChange({ target: { value } }));
  await type("Maximum price", "12,");
  assert.equal(field("Maximum price").props.value, "12.", "a half-typed price stays as typed");
  await type("Maximum price", "12,5");
  await type("Maximum price", "abc");
  await type("Minimum % off", "150");
  assert.equal(field("Maximum price").props.value, "12.5");
  assert.equal(field("Minimum % off").props.value, "");
  await modal.press("≤ $15");
  assert.equal(field("Maximum price").props.value, "15");

  await modal.go("Genres");
  await type("Find a tag", "farm");
  assert.deepEqual(modal.labels(), ["Match any", "Match all", "−Farming Sim0"]);
  await modal.press("Farming Sim");
  assert.equal(modal.summary("Genres"), "");
  await type("Find a tag", "zzz");
  assert.ok(modal.find(n => n.props.children === "No tags match."));
});

test("Filters offers only what applies, and an option in use stays while it is changed", async t => {
  const plain = await open(t, { itadConfigured: false });
  assert.ok(!plain.categories().some(n => text(n) === "Ownership"));
  assert.ok(!plain.pill("★ All-time low") && !plain.pill("Near low"));

  const inUse = await open(t, { itadConfigured: false,
    initialFilters: { ...ui.createResetFilters(), nearLowOnly: true, externalFilter: "hide" } });
  await inUse.press("Near low");
  assert.ok(inUse.pill("Near low"), "clearing it does not remove it mid-visit");
  await inUse.go("Ownership");
  await inUse.press("All");
  assert.deepEqual(inUse.labels(), ["All", "Hide owned", "Owned only"]);

  const discover = await open(t, { mode: "hot_deals", showFamilyOption: true, countGames: () => 7 });
  assert.ok(!discover.pill("On sale"));
  assert.equal(discover.apply(), "Show 7 games");
  await discover.go("Length");
  assert.ok(!discover.pill("Upcoming only"));
  await discover.go("Ownership");
  await discover.press("Show family games");
  assert.equal(discover.apply(), "Apply filters", "the count is unknown until Discover reloads");
  assert.match(text(discover.byClass("dwb-filters-footer")), /reloads Discover/);
  await act(async () => discover.shell().props.onSecondaryButton());
  assert.equal(discover.applied[0][1], true);
});
