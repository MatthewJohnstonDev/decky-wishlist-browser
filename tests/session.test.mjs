import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { getSession, publishSettings, resetSession, subscribeSession, updateSession } from "../src/browserSession.ts";
import { DEFAULT_SETTINGS, WISHLIST_ROUTE } from "../src/types.ts";
import * as cache from "../src/uiStateCache.ts";
import { deckyUi, load } from "./harness.mjs";

const nodes = element => React.isValidElement(element)
  ? [element, ...React.Children.toArray(element.props.children).flatMap(nodes)] : [];

function renderProbe(t, component) {
  const root = createRoot({
    nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} },
  });
  t.after(() => act(async () => root.unmount()));
  return act(async () => root.render(React.createElement(component)));
}

test("session publishes changes once and keeps pricing independent of display choices", () => {
  resetSession();
  const snapshots = [];
  const unsubscribe = subscribeSession(() => snapshots.push(getSession()));
  updateSession({ activeTab: "calendar", calendarSubTab: "recent" });
  updateSession({ activeTab: "calendar" });
  assert.equal(snapshots.length, 1);
  publishSettings({ ...DEFAULT_SETTINGS, cardsPerRow: 4 });
  assert.equal(getSession().pricingRevision, 0);
  publishSettings({ ...DEFAULT_SETTINGS, itadShops: [61] });
  assert.equal(getSession().pricingRevision, 1);
  assert.equal(getSession().discoverRevision, 1);
  unsubscribe();
  resetSession();
  assert.equal(snapshots.length, 3);
  assert.equal(snapshots[0].activeTab, "calendar");
  assert.equal(getSession().activeTab, "wishlist");
});

test("stale cache writes cannot cross a feed change or Steam account switch", async t => {
  cache.selectBrowserAccount("A");
  let writeGames, writeDeals;
  await renderProbe(t, () => {
    [, writeGames] = cache.useCachedField("games");
    [, writeDeals] = cache.useCachedField("hotDealsItems");
    return null;
  });
  const oldGames = writeGames, oldDeals = writeDeals;
  await act(async () => {
    cache.switchDiscoverFeed("popular");
    oldDeals([{ appId: 1 }]);
    oldGames([{ appId: 2 }]);
  });
  assert.deepEqual(cache.uiStateCache.hotDealsItems, []);
  assert.deepEqual(cache.uiStateCache.games, [{ appId: 2 }]);
  await act(async () => {
    cache.selectBrowserAccount("B");
    oldGames([{ appId: 3 }]);
  });
  assert.deepEqual(cache.uiStateCache.games, []);
});

test("Quick Access and browser settings share tabs, controller wraparound and saved values", async t => {
  cache.selectBrowserAccount("");
  let modal, panel, tree, services;
  const navigation = [];
  const modules = {
    "./uiStateCache": cache, "./BackupPanel": { BackupPanel: "div" },
    "./ItadSetupModal": { ItadSetupModal: "div" },
    "./heroic": { useHeroic: () => ({ enabled: false }) },
    "./steamClient": {
      detectCurrentSteamId: () => "", detectCountryCode: async () => "US",
      fetchSteamFamilyLibrary: async () => ({}), readClientWishlistAppIds: () => [],
      findMissingSteamParts: () => [],
    },
    "@decky/ui": {
      ...deckyUi, PanelSection: "section", PanelSectionRow: "div", Field: "div",
      ButtonItem: "button", TextField: "input", ToggleField: "input",
      Navigation: {
        Navigate: route => navigation.push(route),
        CloseSideMenus: () => navigation.push("close"),
      },
      showModal: value => modal = value,
    },
    "@decky/api": { call: async (method, patch) => {
      if (method === "get_settings") return DEFAULT_SETTINGS;
      if (method === "save_settings") return { ...DEFAULT_SETTINGS, ...patch };
      if (method === "get_diagnostics") return {};
      throw new Error(method);
    } },
  };
  modules["./ServiceSettings"] = load("ServiceSettings.tsx", modules);
  modules["./ViewModal"] = load("ViewModal.tsx", modules);
  modules["./changes"] = await import("../src/changes.ts");
  modules["./userData"] = { readDocument: async () => ({ data: modules["./changes"].emptyJournal() }) };
  const { QamPanel } = load("QamPanel.tsx", modules);
  await renderProbe(t, () => { panel = QamPanel(); return null; });
  assert.deepEqual(nodes(panel).filter(n => n.type === "button").map(n => n.props.children),
    ["Open Wishlist Browser", "Settings", "Refresh Wishlist"], "Refresh sits below Settings");
  nodes(panel).find(n => n.props.children === "Open Wishlist Browser").props.onClick();
  assert.deepEqual(navigation, [WISHLIST_ROUTE, "close"]);
  nodes(panel).find(n => n.props.children === "Settings").props.onClick();
  assert.equal(modal.props.initialTab, "services");
  await renderProbe(t, () => { tree = modal.type(modal.props); return null; });
  const service = nodes(tree).find(n => n.type === modules["./ServiceSettings"].ServiceSettings);
  await renderProbe(t, () => { services = service.type(service.props); return null; });
  const sections = nodes(services).filter(n => n.type?.name === "SettingsCard").map(n => n.props.title);
  for (const label of ["IsThereAnyDeal", "Steam Account", "Connected Libraries", "Data & Maintenance"]) {
    assert.ok(sections.includes(label), label);
  }
  const press = button => act(async () => nodes(tree).find(n => n.props.onButtonDown)
    .props.onButtonDown({ detail: { button } }));
  await press(6);
  const active = () => nodes(tree).find(n => n.props["aria-selected"]);
  assert.ok(nodes(active()).some(n => n.props.children === "Display"));
  await press(5);
  assert.ok(nodes(active()).some(n => n.props.children === "Services & data"));
  await act(async () => modal.props.onSave({ country: "GB" }));
  modules["./ViewModal"].openSettings("display");
  assert.equal(modal.props.settings.country, "GB");
});

test("Settings hydrates cold-start session updates, keeps typed Services fields, and explains how it saves", async t => {
  resetSession();
  cache.selectBrowserAccount("");
  let modal, tree, services;
  const modules = {
    "./uiStateCache": cache, "./BackupPanel": { BackupPanel: "div" },
    "./ItadSetupModal": { ItadSetupModal: "div" },
    "./heroic": { useHeroic: () => ({ enabled: false }) },
    "./steamClient": {
      detectCurrentSteamId: () => "", detectCountryCode: async () => "US",
      fetchSteamFamilyLibrary: async () => ({}), readClientWishlistAppIds: () => [],
      findMissingSteamParts: () => [],
    },
    "@decky/ui": {
      ...deckyUi, PanelSection: "section", PanelSectionRow: "div", Field: "div",
      ButtonItem: "button", TextField: "input", ToggleField: "input",
      showModal: value => modal = value,
    },
    "@decky/api": { call: async (method, patch) => {
      if (method === "get_diagnostics") return {};
      if (method === "save_settings") return { ...getSession().settings, ...patch };
      throw new Error(method);
    } },
  };
  modules["./ServiceSettings"] = load("ServiceSettings.tsx", modules);
  modules["./ViewModal"] = load("ViewModal.tsx", modules);

  modules["./ViewModal"].openSettings("services");
  const serviceNode = () => nodes(tree).find(n => n.type === modules["./ServiceSettings"].ServiceSettings);
  function ServicesProbe(props) {
    services = modules["./ServiceSettings"].ServiceSettings(props);
    return null;
  }
  await renderProbe(t, () => {
    tree = modal.type(modal.props);
    return React.createElement(ServicesProbe, serviceNode().props);
  });

  // Every choice saves as it's made, so the footer has one button to leave.
  const summary = () => nodes(tree).find(n => n.props.className === "dwb-settings-summary")?.props.children;
  const footerButtons = () => nodes(nodes(tree).find(n => n.props.className === "dwb-settings-footer-actions"))
    .filter(n => n.props.onClick).map(n => n.props.children);
  assert.equal(summary(), "Changes save as you make them.");
  assert.deepEqual(footerButtons(), ["Done"]);

  // User starts typing a SteamID override before cold-start get_settings finishes.
  const inputs = () => nodes(services).filter(n => n.type === "input" && "value" in n.props);
  await act(async () => inputs()[1].props.onChange({ target: { value: "76561198999999999" } }));

  // Cold-start settings arrive via browserSession: untouched ITAD draft hydrates, dirty SteamID stays intact.
  await act(async () => publishSettings({
    ...DEFAULT_SETTINGS,
    country: "DE",
    cardsPerRow: 4,
    itadApiKey: "loaded-key",
    steamIdOverride: "76561198000000001",
  }));
  assert.equal(inputs()[0].props.value, "loaded-key");
  assert.equal(inputs()[1].props.value, "76561198999999999");
  assert.equal(summary(), "Save your SteamID with its Save button.");

  // Switching to Display shows hydrated settings. A choice there saves straight away, and the
  // footer still points at the typed SteamID.
  const press = button => act(async () => nodes(tree).find(n => n.props.onButtonDown)
    .props.onButtonDown({ detail: { button } }));
  await press(6); // services -> display
  assert.ok(serviceNode(), "Switching tabs preserves the service component");
  assert.equal(services, null, "no hidden controls remain in the gamepad focus tree");
  assert.equal(serviceNode().props.active, false);
  assert.equal(summary(), "Unsaved SteamID in Services & data");
  const fourCols = nodes(tree).find(n => n.props.onClick && nodes(n).some(child => child.props.children === "4"));
  assert.equal(fourCols.props["aria-pressed"], true);
  assert.ok(nodes(tree).some(n => n.props.children === "Standard · 4 fields"));
  const listPill = () => nodes(tree).find(n => n.props.onClick && nodes(n).some(c => c.props.children === "List"));
  await act(async () => listPill().props.onClick());
  assert.equal(getSession().settings.cardView.layout, "list");
  assert.equal(getSession().settings.country, "DE", "saving one choice keeps the rest");
  assert.equal(listPill().props["aria-pressed"], true);
  assert.equal(summary(), "Unsaved SteamID in Services & data");

  await press(5); // display -> services
  assert.equal(serviceNode().props.active, true);
  assert.equal(inputs()[1].props.value, "76561198999999999");
  await act(async () => tree.props.onCancel());
  assert.equal(modal.props.strOKButtonText, "Discard");
  assert.match(modal.props.strDescription, /SteamID/);
});

test("Settings shows each choice at once, saves them in order and undoes a failed save", async t => {
  let modal, closed = 0;
  const { ViewModal } = load("ViewModal.tsx", { "@decky/ui": { ...deckyUi, showModal: value => modal = value } });
  const saves = [];
  let tree;
  await renderProbe(t, () => {
    tree = ViewModal({ initial: DEFAULT_SETTINGS.cardView, settings: DEFAULT_SETTINGS, closeModal: () => { closed += 1; },
      onSave: patch => new Promise((resolve, reject) => saves.push({ patch, resolve, reject })) });
    return null;
  });
  const summary = () => nodes(tree).find(n => n.props.className === "dwb-settings-summary").props.children;
  const pill = label => nodes(tree).find(n => n.props.onClick && nodes(n).some(c => c.props.children === label));
  const preset = () => nodes(tree).find(n => n.props.className === "dwb-settings-meta" && /fields/.test(n.props.children)).props.children;
  assert.equal(preset(), "Standard · 4 fields");

  await act(async () => pill("List").props.onClick());
  await act(async () => pill("Detailed").props.onClick());
  assert.equal(pill("List").props["aria-pressed"], true, "a choice shows before it is saved");
  assert.equal(preset(), "Detailed · 7 fields");
  assert.equal(summary(), "Saving…");
  assert.equal(saves.length, 1, "one save at a time");
  assert.deepEqual(saves[0].patch, { cardView: { layout: "list", fields: DEFAULT_SETTINGS.cardView.fields } });

  await act(async () => saves[0].resolve());
  assert.equal(saves.length, 2);
  assert.equal(saves[1].patch.cardView.layout, "list", "the next save builds on the one before");
  assert.equal(saves[1].patch.cardView.fields.length, 7);
  await act(async () => saves[1].reject(new Error("offline")));
  assert.equal(pill("List").props["aria-pressed"], true, "the saved layout stays");
  assert.equal(preset(), "Standard · 4 fields", "the failed choice is undone");
  assert.equal(summary(), "Couldn’t save the last change, so it was undone.");
  assert.ok(nodes(tree).some(n => n.props.role === "alert"));

  await act(async () => pill("Grid").props.onClick());
  await act(async () => saves[2].resolve());
  assert.equal(summary(), "All changes saved.");
  assert.ok(!nodes(tree).some(n => n.props.role === "alert"));

  // Only a typed API key or SteamID can be left unsaved, and closing asks before dropping it.
  const done = () => nodes(tree).find(n => n.props.children === "Done").props.onClick();
  await act(async () => done());
  assert.equal(closed, 1);
  const press = button => act(async () => nodes(tree).find(n => n.props.onButtonDown).props.onButtonDown({ detail: { button } }));
  await press(5); // Display -> Services (LB wraps)
  await act(async () => nodes(tree).find(n => n.props.onDirty).props.onDirty("API key"));
  assert.equal(summary(), "Unsaved API key · Use the button beside each field.");
  await press(6);
  assert.equal(summary(), "Unsaved API key in Services & data");
  assert.ok(nodes(tree).some(n => n.props.children === "Unsaved changes"));
  await act(async () => done());
  assert.equal(closed, 1);
  assert.equal(modal.props.strOKButtonText, "Discard");
  modal.props.onOK();
  assert.equal(closed, 2);
});

test("Services tab confirms reset, picks ITAD storefronts with tiles and returns with the back pill", async t => {
  resetSession();
  cache.selectBrowserAccount("");
  const saves = [];
  const restores = [];
  const back = { current: null };
  let services, modal;
  const modules = {
    "./uiStateCache": cache, "./BackupPanel": { BackupPanel: "div" },
    "./ItadSetupModal": { ItadSetupModal: "div" },
    "./heroic": { useHeroic: () => ({ enabled: false }) },
    "./steamClient": {
      detectCurrentSteamId: () => "", detectCountryCode: async () => "US",
      unignoreAppInSteamClient: async id => { restores.push(id); return { synced: true }; },
      findMissingSteamParts: () => [],
    },
    "@decky/ui": { ...deckyUi, TextField: "input", showModal: value => modal = value },
    "@decky/api": { toaster: { toast() {} }, call: async (method, arg) => {
      if (method === "get_diagnostics") return {};
      if (method === "get_ignored_apps_details") return [{ appId: 1, name: "One" }, { appId: 2, name: "Two" }];
      if (method === "unignore_apps") { restores.push(arg); return { ok: true }; }
      if (method === "get_itad_shops") return [{ id: 61, title: "Steam" }, { id: 35, title: "GOG" }, { id: 6, title: "Fanatical" }];
      if (method === "save_settings") { saves.push(arg); return { ...getSession().settings, ...arg }; }
      if (method === "reset_settings") { saves.push("reset"); return DEFAULT_SETTINGS; }
      throw new Error(method);
    } },
  };
  const { ServiceSettings } = load("ServiceSettings.tsx", modules);
  publishSettings({ ...DEFAULT_SETTINGS, itadShops: [61, 35] });
  await renderProbe(t, () => { services = ServiceSettings({ onReset() {}, back }); return null; });
  const text = n => React.isValidElement(n)
    ? React.Children.toArray(n.props.children).map(text).join("") : typeof n === "string" ? n : "";
  const card = title => nodes(services).find(n => n.type?.name === "SettingsCard" && n.props.title === title);
  const pill = (scope, label) => nodes(scope).find(n => n.type?.name === "Pill" && text(n).startsWith(label));

  assert.equal(card("IsThereAnyDeal").props.meta, "No key");

  await act(async () => pill(card("IsThereAnyDeal"), "2 Storefronts").props.onPress());
  const tiles = () => nodes(services).filter(n => n.type?.name === "CheckTile");
  assert.deepEqual(tiles().map(n => [n.props.label, n.props.checked]),
    [["Steam", true], ["GOG", true], ["Fanatical", false]]);
  await act(async () => tiles()[2].props.onChange(true));
  assert.deepEqual(saves.at(-1), { itadShops: [6, 35, 61] });

  await act(async () => pill(services, "Services").props.onPress());
  assert.ok(card("Steam Account"));

  assert.equal(back.current, null);
  await act(async () => pill(card("Data & Maintenance"), "Manage").props.onPress());
  await act(async () => pill(services, "Restore all").props.onPress());
  assert.deepEqual(restores, []);
  assert.match(modal.props.strDescription, /on Steam/);
  await act(async () => modal.props.onOK());
  assert.deepEqual(restores, [[1, 2], 1, 2]);
  await act(async () => back.current());
  assert.ok(card("Steam Account"));
  assert.equal(back.current, null);

  saves.length = 0;
  const reset = pill(card("Data & Maintenance"), "Reset");
  assert.equal(reset.props.tone, "danger");
  await act(async () => reset.props.onPress());
  assert.deepEqual(saves, [], "Reset waits for confirmation");
  assert.equal(modal.props.strOKButtonText, "Reset");
  assert.ok(modal.props.bDestructiveWarning);
  await act(async () => modal.props.onOK());
  assert.deepEqual(saves, ["reset"]);
});

test("Quick Access previews new drops without marking them seen or exposing diagnostics", async t => {
  const changes = await import("../src/changes.ts");
  const account = "test-account";
  cache.selectBrowserAccount(account);
  const settings = { ...DEFAULT_SETTINGS, newDealsFilter: "any" };
  const released = { appId: 1, name: "Released", country: "US", currency: "USD", priceCents: 1000, discountPct: 0 };
  const upcoming = { appId: 2, name: "Upcoming", country: "US", isComingSoon: true, priceCents: 300, discountPct: 70 };
  const log = changes.observe(changes.emptyJournal(), [released], "US",
    changes.dealPriceScope(false, settings), true, Date.now() - 1000);
  const navigation = [];
  resetSession();
  const { QamPanel } = load("QamPanel.tsx", {
    "./changes": changes, "./uiStateCache": cache, "./ViewModal": {},
    "./userData": { readDocument: async () => ({ data: log }) },
    "./steamClient": { detectCurrentSteamId: () => account, detectCountryCode: async () => "US",
      readClientWishlistAppIds: () => [1, 2], fetchSteamFamilyLibrary: async () => ({}) },
    "@decky/ui": { ...deckyUi, PanelSection: "section", PanelSectionRow: "div", Field: "div", ButtonItem: "button",
      Navigation: { Navigate: route => navigation.push(route), CloseSideMenus: () => navigation.push("close") } },
    "@decky/api": { call: async method => method === "get_settings" ? settings : {
      status: "ok", country: "US", items: [{ ...released, priceCents: 500, discountPct: 50 }, upcoming],
    } },
  });
  let panel;
  await renderProbe(t, () => { panel = QamPanel(); return null; });
  const summary = nodes(panel).find(n => n.props.label === "Wishlist").props.description;
  const text = React.Children.toArray(summary.props.children).filter(n => !React.isValidElement(n)).join("");
  assert.equal(text, "1 released · 1 upcoming1 on sale · 1 new deal");
  assert.ok(nodes(summary).some(n => n.type === "small" && n.props.children.includes("Updated")));
  assert.deepEqual(log.events, []);
  assert.equal(log.seen, 0);

  // The new deal is listed, and choosing it opens its Deals & Details from New Deals.
  const rows = nodes(panel).filter(n => n.props.className === "dwb-qam-deal");
  assert.equal(rows.length, 1);
  const label = n => React.Children.toArray(n.props.children).join("");
  assert.equal(label(nodes(rows[0]).find(n => n.props.className === "dwb-qam-deal-name")), "Released");
  assert.equal(label(nodes(rows[0]).find(n => n.props.className === "dwb-qam-deal-price")), "−50% · $5.00");
  updateSession({ newDealsSince: { account, at: 1 } });
  await act(async () => rows[0].props.onClick());
  assert.equal(getSession().activeTab, "new_deals");
  assert.equal(getSession().openDetails, 1);
  assert.equal(getSession().newDealsSince, null, "opening from Quick Access starts a new visit");
  assert.deepEqual(navigation, [WISHLIST_ROUTE, "close"]);
  assert.equal(log.seen, 0, "previewing and opening do not mark deals seen");
  await act(async () => resetSession());
});

test("Display saves device trailer preferences straight away, without the plugin settings", async t => {
  const previous = window.localStorage;
  const saved = new Map([["dwb-trailer-sound", "false"]]);
  window.localStorage = { getItem: key => saved.get(key), setItem: (k, v) => saved.set(k, v) };
  t.after(() => { window.localStorage = previous; });
  const { ViewModal } = load("ViewModal.tsx", {});
  let tree, saves = 0;
  await renderProbe(t, () => {
    tree = ViewModal({ initial: DEFAULT_SETTINGS.cardView, settings: DEFAULT_SETTINGS, onSave: async () => { saves += 1; } });
    return null;
  });
  const card = nodes(tree).find(n => n.props.title === "Game trailers");
  assert.equal(card.props.meta, "This device");
  assert.ok(card.props.icon);
  assert.ok(nodes(card).some(n => n.type.name === "Divider"));
  const toggle = label => nodes(tree).find(n => n.props.label === label).props;
  assert.equal(toggle("Trailer sound").checked, false);
  assert.equal(toggle("Autoplay trailers").checked, true);
  await act(async () => toggle("Autoplay trailers").onChange(false));
  assert.equal(saved.get("dwb-muted-autoplay"), "false");
  assert.equal(saved.get("dwb-trailer-sound"), "false");
  assert.equal(toggle("Autoplay trailers").checked, false);
  assert.equal(saves, 0, "trailer choices belong to this device");
});

test("a rejected key stays a draft until discarded or successfully verified", async t => {
  resetSession();
  publishSettings({ ...DEFAULT_SETTINGS, itadApiKey: "previous" });
  let services;
  const calls = [];
  const { ServiceSettings } = load("ServiceSettings.tsx", {
    "./uiStateCache": cache, "./BackupPanel": { BackupPanel: "div" },
    "./ItadSetupModal": { ItadSetupModal: "div" }, "./heroic": { useHeroic: () => ({ enabled: false }) },
    "./steamClient": { detectCurrentSteamId: () => "", findMissingSteamParts: () => [] },
    "@decky/ui": { ...deckyUi, TextField: "input" },
    "@decky/api": { toaster: { toast() {} }, call: async (method, arg) => {
      if (method === "get_diagnostics") return {};
      calls.push(method);
      if (method === "test_itad_key") return { ok: arg === "valid", message: "Verification failed" };
      if (method === "save_settings") return { ...getSession().settings, ...arg };
      throw new Error(method);
    } },
  });
  await renderProbe(t, () => { services = ServiceSettings({ onReset() {} }); return null; });
  const field = () => nodes(services).find(n => n.props.bIsPassword);
  const type = value => act(async () => field().props.onChange({ target: { value } }));
  const press = label => act(async () => {
    const pill = nodes(services).find(n => n.props.onPress && nodes(n).some(c => c.props.children === label));
    assert.ok(pill, label);
    await pill.props.onPress();
  });
  await type("bad");
  await press("Test & save");
  assert.deepEqual(calls, ["test_itad_key"]);
  assert.equal(getSession().settings.itadApiKey, "previous");
  assert.equal(field().props.value, "bad");
  assert.ok(nodes(services).some(n => n.props.role === "alert"));
  await press("Discard draft");
  assert.equal(field().props.value, "previous");
  assert.ok(!nodes(services).some(n => n.props.role === "alert"));
  await type("valid");
  await press("Test & save");
  assert.deepEqual(calls, ["test_itad_key", "test_itad_key", "save_settings"]);
  assert.equal(getSession().settings.itadApiKey, "valid");
});

test("backup replacement requires a second choice, with Cancel initially focused", async t => {
  let panel;
  const operations = [];
  const { BackupPanel } = load("BackupPanel.tsx", {
    "./uiStateCache": { clearWishlistUiCache() {} }, "./collections": {}, "./userData": { readDocument: async () => ({}) },
    "./steamClient": { detectCurrentSteamId: () => "one" },
    "@decky/api": { call: async (_, account, op, name, digest) => {
      operations.push([op, name, digest]);
      if (op === "list") return { files: ["backup.json"] };
      if (op === "preview") return { name, digest: "preview-id" };
    } },
  });
  await renderProbe(t, () => { panel = BackupPanel({ onRestore: async () => {} }); return null; });
  const button = label => nodes(panel).find(n => n.props.onClick && React.Children.toArray(n.props.children).includes(label));
  const click = label => act(async () => button(label).props.onClick());
  await click("backup.json");
  await click("Replace current data");
  assert.ok(button("Cancel").props.preferredFocus);
  await click("Cancel");
  await click("Replace current data");
  await act(async () => panel.props.onCancel());
  assert.deepEqual(operations.map(([op]) => op), ["list", "preview"]);
  await click("Replace current data");
  await click("Replace data");
  assert.deepEqual(operations[2], ["replace", "backup.json", "preview-id"]);
  assert.equal(operations.filter(([op]) => op === "replace").length, 1);
});

test("Display preview uses the card renderer without adding focusable game actions", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const modules = { "./uiStateCache": { useCachedField: () => [[]] } };
  modules["./DeckCompatIcon"] = load("DeckCompatIcon.tsx", modules);
  modules["./GameCard"] = load("GameCard.tsx", modules);
  const { CardPreview } = load("CardPreview.tsx", modules);
  const render = (layout, fields) => renderToStaticMarkup(React.createElement(CardPreview, {
    settings: DEFAULT_SETTINGS, view: { layout, fields }, preset: "Custom",
  })).split("</style>").pop();
  assert.match(render("grid", ["reviews"]), /Example game.*92%/);
  assert.doesNotMatch(render("grid", []), /92%|data-dwb-appid|<button/);
  assert.match(render("list", ["metacritic"]), /dwb-list.*MC 83/);
});
