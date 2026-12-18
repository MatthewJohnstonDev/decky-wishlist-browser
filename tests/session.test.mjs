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

test("Settings hydrates cold-start session updates, preserves dirty drafts, and clarifies Services footer", async t => {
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
    "@decky/api": { call: async method => {
      if (method === "get_diagnostics") return {};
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

  // Services tab with no pending Display/Functionality edits hides Apply and explains immediate save.
  const summary = () => nodes(tree).find(n => n.props.className === "dwb-settings-summary")?.props.children;
  const hasApply = () => nodes(tree).some(n => n.props.children === "Apply");
  assert.equal(summary(), "Save API key and SteamID separately. Other changes save immediately.");
  assert.equal(hasApply(), false);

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

  // Switching to Display shows hydrated settings, and making an edit updates the Services footer too.
  const press = button => act(async () => nodes(tree).find(n => n.props.onButtonDown)
    .props.onButtonDown({ detail: { button } }));
  await press(6); // services -> display
  assert.ok(serviceNode(), "Switching tabs preserves the service component");
  assert.equal(services, null, "no hidden controls remain in the gamepad focus tree");
  assert.equal(serviceNode().props.active, false);
  assert.equal(summary(), "Unsaved SteamID in Services & data");
  assert.equal(nodes(tree).find(n => n.props.children === "Apply").props.disabled, true);
  const fourCols = nodes(tree).find(n => n.props.onClick && nodes(n).some(child => child.props.children === "4"));
  assert.equal(fourCols.props["aria-pressed"], true);
  assert.ok(nodes(tree).some(n => n.props.children === "Standard · 4 fields"));
  const listPill = nodes(tree).find(n => n.props.onClick && nodes(n).some(c => c.props.children === "List"));
  await act(async () => listPill.props.onClick());
  assert.equal(hasApply(), true);

  await press(5); // display -> services
  assert.equal(serviceNode().props.active, true);
  assert.equal(inputs()[1].props.value, "76561198999999999");
  await act(async () => tree.props.onCancel());
  assert.equal(modal.props.strOKButtonText, "Discard");
  assert.equal(summary(), "Unsaved changes in Display / Browsing & deals");
  assert.equal(hasApply(), true);
});

test("Apply explains the return to Services, preserves credentials and clears only saved changes", async t => {
  const { ViewModal } = load("ViewModal.tsx", {});
  let tree, saved;
  await renderProbe(t, () => {
    tree = ViewModal({ initial: DEFAULT_SETTINGS.cardView, settings: DEFAULT_SETTINGS, initialTab: "services",
      onSave: async patch => { saved = patch; } });
    return null;
  });
  const services = () => nodes(tree).find(n => n.props.onDirty).props;
  const summary = () => nodes(tree).find(n => n.props.className === "dwb-settings-summary").props.children;
  const press = button => act(async () => nodes(tree).find(n => n.props.onButtonDown).props.onButtonDown({ detail: { button } }));
  await act(async () => services().onDirty("API key and SteamID"));
  await press(6);
  assert.equal(summary(), "Unsaved API key and SteamID in Services & data");
  await act(async () => nodes(tree).find(n => n.props.onClick && nodes(n).some(c => c.props.children === "List")).props.onClick());
  await act(async () => nodes(tree).find(n => n.props.children === "Apply").props.onClick());
  assert.equal(saved.cardView.layout, "list");
  assert.equal(services().active, true);
  assert.match(summary(), /saved.*API key and SteamID/);
  assert.equal(nodes(tree).some(n => n.props.children === "Apply"), false);
  await act(async () => services().onDirty("API key"));
  assert.match(summary(), /API key/);
  assert.doesNotMatch(summary(), /SteamID/);
  await act(async () => services().onDirty(null));
  assert.ok(!nodes(tree).some(n => n.props.children === "Unsaved changes"));
  await press(5);
  assert.equal(summary(), "List view · 4 fields");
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
  const { QamPanel } = load("QamPanel.tsx", {
    "./changes": changes, "./uiStateCache": cache, "./ViewModal": {},
    "./userData": { readDocument: async () => ({ data: log }) },
    "./steamClient": { detectCurrentSteamId: () => account, detectCountryCode: async () => "US",
      readClientWishlistAppIds: () => [1, 2], fetchSteamFamilyLibrary: async () => ({}) },
    "@decky/ui": { ...deckyUi, PanelSection: "section", PanelSectionRow: "div", Field: "div", ButtonItem: "button" },
    "@decky/api": { call: async method => method === "get_settings" ? settings : {
      status: "ok", country: "US", items: [{ ...released, priceCents: 500, discountPct: 50 }, upcoming],
    } },
  });
  let panel;
  await renderProbe(t, () => { panel = QamPanel(); return null; });
  const summary = nodes(panel).find(n => n.props.label === "Wishlist").props.description;
  const text = React.Children.toArray(summary.props.children).filter(n => !React.isValidElement(n)).join("");
  assert.equal(text, "1 released · 1 upcoming1 on sale · 1 new deal");
  assert.deepEqual(log.events, []);
  assert.equal(log.seen, 0);
});

test("Display stages independent device trailer preferences until Apply", async t => {
  const previous = window.localStorage;
  const saved = new Map([["dwb-trailer-sound", "false"]]);
  window.localStorage = { getItem: key => saved.get(key), setItem: (k, v) => saved.set(k, v) };
  t.after(() => { window.localStorage = previous; });
  const { ViewModal } = load("ViewModal.tsx", {});
  let tree;
  await renderProbe(t, () => {
    tree = ViewModal({ initial: DEFAULT_SETTINGS.cardView, settings: DEFAULT_SETTINGS, onSave: async () => {} });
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
  assert.equal(saved.has("dwb-muted-autoplay"), false);
  await act(async () => nodes(tree).find(n => n.props.children === "Apply").props.onClick());
  assert.equal(saved.get("dwb-muted-autoplay"), "false");
  assert.equal(saved.get("dwb-trailer-sound"), "false");
});
