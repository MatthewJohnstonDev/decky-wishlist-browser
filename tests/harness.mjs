import * as session from "../src/browserSession.ts";
import * as discovery from "../src/discovery.ts";
import * as detailNavigation from "../src/detailNavigation.ts";
import { browserDownOrRight } from "../src/browserNavigation.ts";
import * as types from "../src/types.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import * as priceHistory from "../src/priceHistory.ts";
import * as collections from "../src/collections.ts";
import * as ui from "../src/uiStateCache.ts";
import * as utils from "../src/utils.ts";
import * as steamProtobuf from "../src/steamProtobuf.ts";
import * as detailStyles from "../src/detailStyles.ts";

// Exercise the actual page effects with React, without mounting Decky's native UI.
globalThis.window = {
  HTMLIFrameElement: class {}, setTimeout, clearTimeout,
  requestAnimationFrame: callback => setTimeout(() => callback(performance.now()), 16),
  cancelAnimationFrame: clearTimeout,
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
export const defaults = structuredClone(ui.uiStateCache);
const compiled = new Map();

export function load(file, modules) {
  if (!compiled.has(file)) {
    const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    });
    compiled.set(file, new Function("exports", "require", outputText));
  }
  const exports = {};
  // Exercise extracted hooks with the same injected Steam and Decky dependencies as their caller.
  if (file === "HotDealsTab.tsx") {
    modules = { ...modules,
      "./useDiscoverFeed": load("useDiscoverFeed.ts", modules),
      "./useRecommendationSources": load("useRecommendationSources.ts", modules),
    };
  }
  compiled.get(file)(exports, key => resolveModule(file, key, modules));
  return exports;
}

export const deckyUi = {
  ConfirmModal: "div", DialogBody: "div", DialogButton: "div", DialogButtonPrimary: "div",
  DialogFooter: "div", DialogHeader: "div", Dropdown: "div", DropdownItem: "div", Focusable: "div",
  ModalRoot: "div", Spinner: "div", TextField: "div",
  GamepadButton: { BUMPER_LEFT: 5, BUMPER_RIGHT: 6, TRIGGER_LEFT: 7, TRIGGER_RIGHT: 8, SELECT: 13 },
  NavEntryPositionPreferences: { MAINTAIN_X: 1 },
};

// Icons are decorative in these tests. Only the two icon libraries get a generic stub.
const icons = new Proxy({}, { get: () => "div" });
const shared = {
  react: React,
  "./types": types,
  "./browserSession": session,
  "./utils": utils,
  "./browserNavigation": { browserDownOrRight },
  "./steamProtobuf": steamProtobuf,
  "./detailStyles": detailStyles,
  "@decky/ui": deckyUi,
  "react-icons/fa": icons,
  "react-icons/si": icons,
  "@decky/api": {},
  "./DeckCompatIcon": { DeckCompatIcon: "div", DeckCompatBadge: "div" },
  "./gamepadFocus": { focusGamepadElement() {} },
  "./ServiceSettings": { ServiceSettings: "div" },
  "./wheelFocus": { useWheelHidesFocus() {} },
};

// Keep unused dependencies local to the component that imports them.
const isolated = {
  "ViewModal.tsx": { "./CardPreview": { CardPreview: "aside" } },
  "GameOverview.tsx": { "./steamClient": {}, "./GameReviews": {}, dashjs: {} },
  "steamClient.ts": { "./steamFamily": {} },
  "steamLibrary.ts": { "./steamFamily": {} },
  "steamMessages.ts": { "./steamFamily": {} },
};

// These modules share one account cache, so each set of mocks gets a single instance of them.
const steamParts = new Set(["./steamAccount", "./steamActions", "./steamLibrary", "./steamMessages", "./steamNavigation"]);
const steamInstances = new WeakMap();

function loadSteamPart(key, modules) {
  if (!steamInstances.has(modules)) steamInstances.set(modules, new Map());
  const instances = steamInstances.get(modules);
  if (!instances.has(key)) instances.set(key, load(key.slice(2) + ".ts", modules));
  return instances.get(key);
}

export const detailCache = load("detailCache.ts", { react: React });

// Input mode is one shared store, as in Steam. Tests that change it put it back.
let inputModeModule;
export const inputMode = () => inputModeModule ??= load("inputMode.tsx", { react: React, "@decky/ui": deckyUi });
let themeModule;
const theme = () => themeModule ??= load("theme.ts", {});

function resolveModule(file, key, modules) {
  const local = isolated[file];

  if (Object.hasOwn(modules, key)) return modules[key];
  if (local && Object.hasOwn(local, key)) return local[key];
  if (key === "./trailerPreferences") return load("trailerPreferences.ts", modules);
  if (key === "./dealJournal") return load("dealJournal.ts", modules);
  if (key === "./wishlistRequest") return load("wishlistRequest.ts", modules);
  if (key === "./steamModules") return load("steamModules.ts", modules);
  if (key === "./ServiceStatus") return load("ServiceStatus.tsx", modules);
  if (key === "./settingsControls") return load("settingsControls.tsx", modules);
  if (steamParts.has(key)) return loadSteamPart(key, modules);
  if (key === "./detailCache") return detailCache;
  if (key === "./inputMode") return inputMode();
  if (key === "./theme") return theme();
  if (Object.hasOwn(shared, key)) return shared[key];
  throw new Error(`Unmocked import "${key}" in ${file}`);
}

export async function mount(t, {
  tab = "wishlist", ready = false, length = "any", stale = false, library = [], count = 30,
  showMc = false, autoFetchHltb = true, order = "default", hasMore = false, failAppend = false,
  failIgnore = false, noKey = false, initialCache = {}, discoverProps = {},
  journal = { unseen: 0 }, editGames = () => {},
} = {}) {
  const cache = ui.uiStateCache;
  Object.assign(cache, structuredClone(defaults), initialCache);
  const discover = tab === "discover";
  session.resetSession();
  session.updateSession({ activeTab: discover ? "wishlist" : tab,
    filters: { ...session.DEFAULT_FILTERS, lengthFilter: length } });
  const settings = {
    country: "AUTO", itadApiKey: noKey ? "" : "example", itadShops: [], itadDrmFilter: "all",
    autoFetchHltb, hltbDisplay: "main", cardsPerRow: 3, defaultSort: "priority",
    cardView: {
      layout: "grid",
      fields: showMc ? [...types.DEFAULT_VIEW.fields, "metacritic"] : [...types.DEFAULT_VIEW.fields],
    },
  };
  const family = { inFamily: false, copiesByAppId: {} };
  const games = Array.from({ length: count }, (_, i) => ({
    appId: i + 1, name: "Game " + (i + 1), priority: i + 1, isComingSoon: false,
    discountPct: 0, developers: [], reviewPercent: null, itad: null, deckCategory: 0,
    hltb: ready ? { status: "ok", mainHours: 12, stale } : null,
    metacriticLoaded: ready, metacriticScore: ready ? 80 : null,
  }));
  editGames(games);
  const feedCalls = [];
  const pending = [];
  const checked = [];
  const openedStores = [];
  let lastModal;
  const modules = {
    "./SteamOptions": { SteamOptions: "div" },
    "./CollectionsModal": { CollectionsModal: "div" },
    "./FiltersModal": { FiltersModal: "div" },
    "./GameCard": { GameCard: "div", ActionMenu: "div", CARD_CSS: "" },
    "./GameOverview": { GameOverview: "div" },
    "./IgnoreReasonModal": { IgnoreReasonModal: "div" },
    "./RecentReleasesTab": { RecentReleasesTab: "div" },
    "./ReleaseCalendarTab": { ReleaseCalendarTab: "div" },
    "./SearchModal": { SearchModal: "div" },
    "./StoreSearch": { StoreSearch: "div" },
    "./userData": {},
    react: React,
    "./utils": utils,
    "./gamepadFocus": { focusGamepadElement() {} },
    "./DeckCompatIcon": { DeckCompatIcon: "span", getControllerSupportLabel: () => null },
    "./uiStateCache": ui,
    "./collections": collections,
    "./discovery": discovery,
    "./steamFamily": { getAppStoreObject: () => library, collectAppStoreOverviews: store => store },
    "./steamClient": {
      clearSteamClientCaches: () => {},
      openSteamStorePage: id => openedStores.push(id),
      openWebUrl: url => openedStores.push(url),
      withoutPurchasedGames: games => games,
      detectCurrentSteamId: () => library.length ? "account" : "",
      detectCountryCode: async () => "US",
      readClientWishlistAppIds: () => games.map((g) => g.appId),
      readClientFamilyLibrary: () => family,
      fetchSteamFamilyLibrary: async () => family,
      fetchSteamIgnoredAppIds: async () => [],
      ignoreAppInSteamClient: async () => ({ synced: !failIgnore, debug: failIgnore ? "offline" : undefined }),
      readClientExcludedAppIds: () => [],
      libraryTitles: () => [],
      createClientExclusionChecker: () => () => false,
      fetchAppFamilyCopyCount: async () => 0,
      fetchSteamUserGameInterestState: async (id) => {
        checked.push(id);
        return { ignored: id === 27 };
      },
    },
    "@decky/api": {
      toaster: { toast() {} },
      call: async (method, ...args) => {
        if (method === "get_hot_deals") {
          feedCalls.push(args);
          if (noKey && !["trending", "steam_popular"].includes(args[2])) return { status: "no_itad_key", items: [] };
          if (failAppend && args[3] > 0) return { status: "error", message: "Backend unavailable", items: [] };
        }
        if (method === "ignore_app") return { ok: !failIgnore };
        if (method === "get_settings") return settings;
        if (method === "get_wishlist" || method === "get_hot_deals") {
          return { status: "ok", items: games, country: "US", hasMore, nextOffset: games.length };
        }
        const { promise, resolve, reject } = Promise.withResolvers();
        pending.push({ method, args, resolve, reject });
        return promise;
      },
    },
  };
  modules["@decky/ui"] = { ...deckyUi, showModal: element => lastModal = element };
  modules["./heroic"] = load("heroic.ts", modules);
  modules["./ViewModal"] = load("ViewModal.tsx", modules);
  modules["./metadata"] = load("metadata.ts", modules);
  modules["./HotDealsTab"] = load("HotDealsTab.tsx", modules);
  const { HotDealsTab } = modules["./HotDealsTab"];
  modules["./PriceInsights"] = load("PriceInsights.tsx", { ...modules, "./priceHistory": priceHistory });
  modules["./GameReviews"] = load("GameReviews.tsx", modules);
  modules["./detailArt"] = load("detailArt.ts", modules);
  modules["./detailNavigation"] = detailNavigation;
  modules["./GameDetailsPage"] = load("GameDetailsPage.tsx", modules);
  const { GameDetailsPage } = modules["./GameDetailsPage"];
  modules["./changes"] = load("changes.ts", { "./utils.ts": utils });
  modules["./BrowserToolbar"] = load("BrowserToolbar.tsx", modules);
  modules["./useWishlistData"] = load("useWishlistData.ts", modules);
  modules["./ChangeLog"] = { ChangeLog: "div", useJournal: () => journal, useNewDealsSince: () => 0,
    markNewDealsSeen() {} };
  modules["./browserStyles"] = load("browserStyles.ts", modules);
  modules["./useOrganizer"] = load("useOrganizer.ts", modules);
  modules["./useWishlistNavigation"] = load("useWishlistNavigation.ts", modules);
  for (const file of ["browserButtons.ts", "browserCards.ts", "browserSummary.tsx", "WishlistTab.tsx",
    "useDiscoverControls.ts", "useFamilyGames.ts", "useNewDeals.ts", "useOpenDetailsRequest.ts",
    "showStoreSearch.tsx", "useWishlistLists.ts", "useWishlistRemoval.tsx"]) {
    modules["./" + file.replace(/\.tsx?$/, "")] = load(file, modules);
  }
  const { WishlistPage } = load("WishlistPage.tsx", modules);
  const props = {
    settings, filters: session.getSession().filters, sortMode: "hot", order, wishlistAppIds: [], country: "US",
    cardsPerRow: 3, hltbDisplay: "main", refreshNonce: 0, includeFamilyGames: false,
    familyLibrary: family, scrollContainerRef: { current: null },
    ...discoverProps,
  };
  const root = createRoot({
    nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} },
  });
  let mounted = true;
  const unmount = async () => {
    if (mounted) await act(async () => root.unmount());
    mounted = false;
  };
  t.after(unmount);
  let page;
  function Page() {
    if (discover) page = HotDealsTab(props);
    else page = WishlistPage();
    return null;
  }
  const render = (modal = null) => act(async () => root.render(
    React.createElement(React.Fragment, null, React.createElement(Page), modal)
  ));
  await render();

  async function finish(source, fail = false) {
    const index = pending.findIndex((req) => req.method === "fetch_" + source + "_batch");
    assert.notEqual(index, -1, source + " should have a pending request");
    const [request] = pending.splice(index, 1);
    const ids = request.args[0].map((g) => g.appId ?? g);
    const entry = source === "hltb" ? { status: "ok", mainHours: 5 } : { loaded: true, score: 95 };
    await act(async () => {
      if (fail) request.reject(new Error("offline"));
      else request.resolve({ results: Object.fromEntries(ids.map((id) => [id, entry])) });
    });
    return ids.length;
  }
  return {
    feedCalls, get page() { return page; }, get modal() { return lastModal; }, pending, checked, openedStores, finish, games, render, props, GameDetailsPage, unmount,
    items: () => discover ? cache.hotDealsItems : cache.games,
  };
}
