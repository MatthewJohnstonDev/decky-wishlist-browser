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
  return { content: () => text(tree), preferred: () => nodes(tree).filter(n => n.props.preferredFocus).map(text),
    type: value => act(async () => nodes(tree).find(n => n.props.onChange).props.onChange({ target: { value } })),
    click: async label => {
    const item = nodes(tree).find(n => n.props.onClick && text(n).includes(label));
    assert.ok(item, "Missing " + label + " in " + text(tree));
    await act(async () => { await item.props.onClick(); });
  } };
}

test("Steam purchase options separate Complete the Set pricing and open the right store page", async t => {
  const opened = [];
  const game = { appId: 5, steamOptions: [
    { bundle: true, set: false, id: 50, name: "Set", price: "£99" },
    { bundle: false, set: false, id: 60, name: "Deluxe", price: "£20" },
  ] };
  const ui = await renderV2(t, "SteamOptions.tsx", "SteamOptions", { game, country: "GB" },
    async () => assert.fail("listed options need no lookup"), { openWebUrl: url => opened.push(url) });
  assert.match(ui.content(), /Steam purchase options/);
  assert.match(ui.content(), /Set · Complete the set · Check your price on Steam/);
  assert.doesNotMatch(ui.content(), /£99/);
  await ui.click("Deluxe · £20");
  await ui.click("Set · Complete");
  assert.deepEqual(opened, ["https://store.steampowered.com/sub/60/", "https://store.steampowered.com/bundle/50/"]);
});

test("Steam purchase options load on demand and stay hidden when Steam lists none", async t => {
  const calls = [];
  const api = async (...args) => { calls.push(args); return { steamOptions: [{ bundle: true, set: true, id: 7, name: "Pack", price: "£30" }] }; };
  const ui = await renderV2(t, "SteamOptions.tsx", "SteamOptions", { game: { appId: 9 }, country: "GB" }, api);
  assert.deepEqual(calls, [["get_game_profile", 9, "GB", "options"]]);
  assert.match(ui.content(), /Pack · Full set · £30/);
  const empty = await renderV2(t, "SteamOptions.tsx", "SteamOptions", { game: { appId: 10 }, country: "GB" }, async () => ({}));
  assert.equal(empty.content(), "null");
});

test("Steam search marks owned and wishlisted games and opens details for DLC on request", async t => {
  let opened, restore;
  const ui = await renderV2(t, "StoreSearch.tsx", "StoreSearch", {
    initial: "game", country: "GB", games: [{ appId: 1 }], open: (g, query, context) => { opened = g.appId; restore = context; }
  }, async () => [{ appId: 1, name: "Game" }, { appId: 2, name: "Owned game" }, { appId: 3, name: "Extra", isDlc: true }]);
  assert.match(ui.content(), /Wishlisted/);
  assert.match(ui.content(), /Owned/);
  assert.doesNotMatch(ui.content(), /Extra/);
  await ui.click("DLC · Off");
  await ui.click("Upcoming · On");
  await ui.click("Extra");
  assert.equal(opened, 3);
  const back = await renderV2(t, "StoreSearch.tsx", "StoreSearch", {
    initial: "game", country: "GB", games: [], restore,
  }, async () => assert.fail("returning should reuse the search results"));
  assert.match(back.content(), /DLC · On.*Upcoming · Off.*Search restored.*Extra/);
  assert.equal(back.preferred().length, 1);
  assert.match(back.preferred()[0], /Extra/);
});

test("editing or clearing a Steam query hides the previous results, actions and status", async t => {
  const ui = await renderV2(t, "StoreSearch.tsx", "StoreSearch", {
    initial: "Hades", country: "GB", games: [], add: async () => true,
  }, async (_, query) => query === "Hades" ? [{ appId: 3, name: "Hades" }] : []);
  assert.match(ui.content(), /Hades.*[+] Wishlist/);
  await ui.type("Portal");
  assert.doesNotMatch(ui.content(), /Hades|[+] Wishlist/);
  await ui.click("Search");
  assert.match(ui.content(), /No Steam matches/);
  await ui.type("");
  assert.doesNotMatch(ui.content(), /No Steam matches|[+] Wishlist/);
});
