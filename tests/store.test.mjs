import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as utils from "../src/utils.ts";
import { load } from "./harness.mjs";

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
