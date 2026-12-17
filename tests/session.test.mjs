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
  const { QamPanel } = load("QamPanel.tsx", modules);
  await renderProbe(t, () => { panel = QamPanel(); return null; });
  nodes(panel).find(n => n.props.children === "Open Wishlist Browser").props.onClick();
  assert.deepEqual(navigation, [WISHLIST_ROUTE, "close"]);
  nodes(panel).find(n => n.props.children === "Settings").props.onClick();
  assert.equal(modal.props.initialTab, "services");
  await renderProbe(t, () => { tree = modal.type(modal.props); return null; });
  const service = nodes(tree).find(n => n.type === modules["./ServiceSettings"].ServiceSettings);
  await renderProbe(t, () => { services = service.type(service.props); return null; });
  const sections = nodes(services).filter(n => n.type === "section").map(n => n.props.title);
  for (const label of ["IsThereAnyDeal", "Account", "Connected Libraries", "Data & Maintenance"]) {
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
  await renderProbe(t, () => { tree = modal.type(modal.props); return null; });
  const serviceNode = () => nodes(tree).find(n => n.type === modules["./ServiceSettings"].ServiceSettings);
  await renderProbe(t, () => { services = serviceNode().type(serviceNode().props); return null; });

  // Services tab with no pending Display/Functionality edits hides Apply and explains immediate save.
  const summary = () => nodes(tree).find(n => n.props.className === "dwb-settings-summary")?.props.children;
  const hasApply = () => nodes(tree).some(n => n.props.children === "Apply");
  assert.equal(summary(), "Changes on this tab save immediately");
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
  assert.equal(summary(), "Grid · 4 cols · 4 fields");
  const listPill = nodes(tree).find(n => n.props.onClick && nodes(n).some(c => c.props.children === "List"));
  await act(async () => listPill.props.onClick());
  assert.equal(hasApply(), true);

  await press(5); // display -> services
  assert.equal(summary(), "Unsaved changes in Display / Functionality");
  assert.equal(hasApply(), true);
});
