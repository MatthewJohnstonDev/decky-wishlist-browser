import { heroicChanged, stores, useHeroic } from "./heroic";
import { PriceAlertsModal } from "./PriceAlertsModal";
import { DEFAULT_SETTINGS } from "./types";
import React, { useEffect, useState } from "react";
import { call, openFilePicker, toaster } from "@decky/api";
import {
  ButtonItem,
  DropdownItem,
  Field,
  Navigation,
  PanelSection,
  PanelSectionRow,
  showModal,
  TextField,
  ToggleField,
} from "@decky/ui";
import { ItadSetupModal } from "./ItadSetupModal";
import {
  detectCountryCode,
  detectCurrentSteamId,
  fetchSteamFamilyLibrary,
  readClientWishlistAppIds,
  unignoreAppInSteamClient,
} from "./steamClient";
import {
  WISHLIST_ROUTE,
  type DiagnosticsResponse,
  type HltbDisplayMode,
  type IgnoredAppEntry,
  type ItadDrmFilter,
  type ItadShop,
  type SortMode,
  type WishlistResponse,
  type WishlistSettings,
} from "./types";
import {
  applyWishlistResponseToCache,
  clearWishlistUiCache,
  getWishlistRequestKey,
  selectBrowserAccount,
  uiStateCache,
  WISHLIST_CACHE_TTL_MS,
} from "./uiStateCache";

const DEFAULT_SORT_OPTIONS: { data: SortMode; label: string }[] = [
  { data: "discount", label: "Biggest Discount" },
  { data: "savings", label: "Biggest Savings (Amount Off)" },
  { data: "priority", label: "Wishlist Priority" },
  { data: "price_asc", label: "Price (Low → High)" },
  { data: "best_buys", label: "Best Buys" },
  { data: "ending_soon", label: "Ending Soon" },
  { data: "deal_score", label: "Best vs Historical Low" },
  { data: "reviews", label: "Highest Rated" },
  { data: "metacritic", label: "Highest Metacritic" },
  { data: "hltb_asc", label: "Shortest to Beat (HLTB)" },
  { data: "release_date", label: "Release Date (Newest)" },
  { data: "release_date_asc", label: "Release Date (Oldest)" },
  { data: "date_added", label: "Recently Added" },
];

const HLTB_OPTIONS: { data: HltbDisplayMode; label: string }[] = [
  { data: "off", label: "Off" },
  { data: "main", label: "Main Story" },
  { data: "main_extra", label: "Main + Extras" },
  { data: "completionist", label: "Completionist" },
  { data: "all", label: "All Styles" },
];

const CARDS_PER_ROW_OPTIONS = [
  { data: 2, label: "2 Columns (Large)" },
  { data: 3, label: "3 Columns (Balanced)" },
  { data: 4, label: "4 Columns (Compact)" },
];

const ITAD_DRM_OPTIONS: { data: ItadDrmFilter; label: string }[] = [
  { data: "all", label: "All Platforms / DRM" },
  { data: "steam", label: "Steam Keys Only" },
  { data: "steam_gog", label: "Steam & GOG / DRM-Free" },
];

const COUNTRY_OPTIONS = [
  { data: "AUTO", label: "Auto (From Steam)" },
  { data: "US", label: "United States (US)" },
  { data: "GB", label: "United Kingdom (GB)" },
  { data: "DE", label: "Germany (DE)" },
  { data: "FR", label: "France (FR)" },
  { data: "CA", label: "Canada (CA)" },
  { data: "AU", label: "Australia (AU)" },
  { data: "JP", label: "Japan (JP)" },
  { data: "BR", label: "Brazil (BR)" },
  { data: "PL", label: "Poland (PL)" },
];

const FALLBACK_SHOPS: ItadShop[] = [
  { id: 61, title: "Steam" },
  { id: 6, title: "Fanatical" },
  { id: 37, title: "Humble Store" },
  { id: 36, title: "GreenManGaming" },
  { id: 35, title: "GOG" },
  { id: 16, title: "Epic Games Store" },
  { id: 27, title: "Gamesplanet" },
  { id: 24, title: "GamersGate" },
  { id: 42, title: "IndieGala" },
  { id: 48, title: "Microsoft Store" },
  { id: 62, title: "Ubisoft Store" },
  { id: 52, title: "EA App" },
];

const STEAM_KEY_RETAILER_IDS = [61, 6, 37, 36, 27, 24, 42];
const INITIAL_SUBSET_SHOP_IDS = [61, 6, 37, 36, 35, 27];

export const QamPanel: React.FC = () => {
  const [view, setView] = useState<"main" | "settings" | "itad_shops" | "ignored_apps">("main");
  const [settings, setSettings] = useState<WishlistSettings>(DEFAULT_SETTINGS);
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [itadDraft, setItadDraft] = useState("");
  const [steamIdDraft, setSteamIdDraft] = useState("");
  const [shops, setShops] = useState<ItadShop[]>(FALLBACK_SHOPS);
  const [shopsLoading, setShopsLoading] = useState(false);
  const [ignoredApps, setIgnoredApps] = useState<IgnoredAppEntry[]>([]);
  const [ignoredLoading, setIgnoredLoading] = useState(false);
  const [restoringAppId, setRestoringAppId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const detectedSteamId = detectCurrentSteamId();
  const [heroicRefresh, setHeroicRefresh] = useState(0);
  const heroic = useHeroic(view === "settings" ? detectedSteamId : "", settings, heroicRefresh);
  const refreshHeroic = () => {
    setHeroicRefresh(n => n + 1);
    window.dispatchEvent(new Event(heroicChanged));
  };

  const refreshDiagnostics = async () => {
    try {
      const res = await call<[], DiagnosticsResponse>("get_diagnostics");
      setDiag(res);
    } catch {
      // Ignore
    }
  };

  const prefetchWishlistInBackground = async (loadedSettings: WishlistSettings) => {
    try {
      const account = selectBrowserAccount(detectCurrentSteamId());
      // Warm Steam Family library in parallel without blocking wishlist prefetch
      void fetchSteamFamilyLibrary(false)
        .then((lib) => {
          if (account === detectCurrentSteamId()) uiStateCache.familyLibrary = lib;
        })
        .catch(() => {});

      const detectedCountry = await detectCountryCode();
      const steamId = detectCurrentSteamId();
      if (steamId !== account) return;
      const clientIds = readClientWishlistAppIds();
      if (!loadedSettings.steamIdOverride && !steamId && clientIds.length === 0) {
        return;
      }

      const requestKey = getWishlistRequestKey(
        loadedSettings,
        steamId,
        detectedCountry,
        clientIds
      );
      if (
        requestKey === uiStateCache.requestKey &&
        uiStateCache.games.length > 0 &&
        Date.now() - uiStateCache.fetchedAt < WISHLIST_CACHE_TTL_MS
      ) {
        return;
      }
      if (uiStateCache.pendingWishlistPrefetch?.requestKey === requestKey) {
        return;
      }

      const promise = call<[string, string, number[], boolean], WishlistResponse>(
        "get_wishlist",
        steamId,
        detectedCountry,
        clientIds,
        false
      );
      uiStateCache.pendingWishlistPrefetch = { requestKey, promise };
      try {
        const resp = await promise;
        if (steamId === detectCurrentSteamId() && uiStateCache.pendingWishlistPrefetch?.promise === promise && resp?.status === "ok") {
          applyWishlistResponseToCache(resp, requestKey, detectedCountry);
        }
      } finally {
        if (uiStateCache.pendingWishlistPrefetch?.promise === promise) {
          uiStateCache.pendingWishlistPrefetch = null;
        }
      }
    } catch {
      // Silent background pre-warm; WishlistPage handles any user-facing errors on open
    }
  };

  useEffect(() => {
    call<[], WishlistSettings>("get_settings")
      .then((loaded) => {
        uiStateCache.settings = loaded;
        setSettings(loaded);
        setItadDraft(loaded.itadApiKey || "");
        setSteamIdDraft(loaded.steamIdOverride || "");
        void prefetchWishlistInBackground(loaded);
      })
      .catch(() => {});
    refreshDiagnostics();
  }, []);

  const updateSettings = async (partial: Partial<WishlistSettings>) => {
    try {
      const saved = await call<[Partial<WishlistSettings>], WishlistSettings>(
        "save_settings",
        partial
      );
      uiStateCache.settings = saved;
      setSettings(saved);
      if (Object.keys(partial).some(key => key.startsWith("heroic"))) window.dispatchEvent(new Event(heroicChanged));
      refreshDiagnostics();
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Failed to save setting: ${String(err)}`,
      });
    }
  };

  const handleOpenWishlist = () => {
    try {
      Navigation.CloseSideMenus();
    } catch {
      // Ignore if unavailable outside Gaming Mode
    }
    Navigation.Navigate(WISHLIST_ROUTE);
  };

  const handleRefreshWishlist = async () => {
    setBusy(true);
    try {
      const steamId = detectedSteamId;
      const detectedCountry = await detectCountryCode();
      const effectiveCountry =
        settings.country === "AUTO" ? detectedCountry : settings.country;
      const clientIds = readClientWishlistAppIds();
      const requestKey = getWishlistRequestKey(settings, steamId, detectedCountry, clientIds);
      uiStateCache.pendingWishlistPrefetch = null;
      const res = await call<[string, string, number[], boolean], WishlistResponse>(
        "get_wishlist",
        settings.steamIdOverride || steamId,
        effectiveCountry,
        clientIds,
        true
      );
      if (steamId !== detectCurrentSteamId()) return;
      applyWishlistResponseToCache(res, requestKey, detectedCountry);
      toaster.toast({
        title: "Wishlist Browser",
        body:
          res.status === "ok"
            ? `Refreshed ${res.totalCount} wishlist games (${res.country}).`
            : res.message || "Wishlist refresh failed.",
      });
      await refreshDiagnostics();
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Refresh error: ${String(err)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTestItadKey = async () => {
    setBusy(true);
    try {
      await updateSettings({ itadApiKey: itadDraft.trim() });
      const res = await call<[string], { ok: boolean; message: string }>(
        "test_itad_key",
        itadDraft.trim()
      );
      toaster.toast({
        title: "IsThereAnyDeal",
        body: res.message,
      });
      await refreshDiagnostics();
    } finally {
      setBusy(false);
    }
  };

  const reloadSettingsFromBackend = async () => {
    try {
      const loaded = await call<[], WishlistSettings>("get_settings");
      setSettings(loaded);
      setItadDraft(loaded.itadApiKey || "");
      setSteamIdDraft(loaded.steamIdOverride || "");
      await refreshDiagnostics();
    } catch {
      // Ignore reload error
    }
  };

  const handleOpenQrSetup = () => {
    showModal(
      <ItadSetupModal
        onKeySaved={async () => {
          await reloadSettingsFromBackend();
        }}
      />
    );
  };

  const handleImportKeyFromFile = async () => {
    try {
      const picked = await openFilePicker(0, "/home/deck/Downloads", true, false);
      const targetPath = picked?.realpath || picked?.path;
      if (!targetPath) return;
      setBusy(true);
      const res = await call<[string], { ok: boolean; message: string; keySaved?: boolean }>(
        "import_itad_key_from_file",
        targetPath
      );
      toaster.toast({
        title: "IsThereAnyDeal",
        body: res.message,
      });
      if (res.keySaved) {
        await reloadSettingsFromBackend();
      }
    } catch {
      // Cancelled file picker or read error
    } finally {
      setBusy(false);
    }
  };

  const handleOpenItadShops = async () => {
    setView("itad_shops");
    setShopsLoading(true);
    try {
      const effectiveCountry =
        settings.country === "AUTO" ? await detectCountryCode() : settings.country;
      const list = await call<[string], ItadShop[]>("get_itad_shops", effectiveCountry);
      if (Array.isArray(list) && list.length > 0) {
        setShops(list);
      }
    } catch {
      // Keep fallback shops list
    } finally {
      setShopsLoading(false);
    }
  };

  const handleToggleShop = (shopId: number, checked: boolean) => {
    if (settings.itadShops.length === 0) {
      if (!checked) {
        const next = shops.map((s) => s.id).filter((id) => id !== shopId);
        updateSettings({
          itadShops: next.length > 0 ? next : INITIAL_SUBSET_SHOP_IDS.filter((id) => id !== shopId),
        });
      }
      return;
    }

    if (checked) {
      const next = Array.from(new Set([...settings.itadShops, shopId])).sort((a, b) => a - b);
      updateSettings({ itadShops: next });
      return;
    }

    const next = settings.itadShops.filter((id) => id !== shopId);
    if (next.length === 0) {
      toaster.toast({
        title: "Wishlist Browser",
        body: "No storefronts left selected; reverted to All Storefronts.",
      });
    }
    updateSettings({ itadShops: next });
  };

  const handleOpenIgnoredApps = async () => {
    setView("ignored_apps");
    setIgnoredLoading(true);
    try {
      const effectiveCountry =
        settings.country === "AUTO" ? await detectCountryCode() : settings.country;
      const list = await call<[string], IgnoredAppEntry[]>(
        "get_ignored_apps_details",
        effectiveCountry
      );
      setIgnoredApps(Array.isArray(list) ? list : []);
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Failed to load ignored apps: ${String(err)}`,
      });
    } finally {
      setIgnoredLoading(false);
    }
  };

  const invalidateDiscoverCache = () => {
    uiStateCache.discoverViews = {};
    uiStateCache.previews.clear();
    uiStateCache.hotDealsItems = [];
    uiStateCache.hotDealsFetchedAt = 0;
    uiStateCache.hotDealsRequestKey = null;
  };

  const handleRestoreIgnoredApp = async (entry: IgnoredAppEntry) => {
    setRestoringAppId(entry.appId);
    try {
      await call<[number], { ok: boolean; appId: number }>("unignore_app", entry.appId);
      const steamRes = await unignoreAppInSteamClient(entry.appId).catch(() => ({
        synced: false,
        method: "err",
      }));
      setIgnoredApps((prev) => prev.filter((item) => item.appId !== entry.appId));
      invalidateDiscoverCache();
      toaster.toast({
        title: "Wishlist Browser",
        body: steamRes.synced
          ? `Restored ${entry.name} (synced with Steam).`
          : `Restored ${entry.name} in Wishlist Browser.`,
      });
      await refreshDiagnostics();
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Failed to restore ${entry.name}: ${String(err)}`,
      });
    } finally {
      setRestoringAppId(null);
    }
  };

  const handleRestoreAllIgnoredApps = async () => {
    if (ignoredApps.length === 0) return;
    setBusy(true);
    const snapshot = [...ignoredApps];
    try {
      for (const entry of snapshot) {
        await call<[number], { ok: boolean; appId: number }>("unignore_app", entry.appId);
        await unignoreAppInSteamClient(entry.appId).catch(() => {});
      }
      setIgnoredApps([]);
      invalidateDiscoverCache();
      toaster.toast({
        title: "Wishlist Browser",
        body: `Restored ${snapshot.length} ignored ${snapshot.length === 1 ? "game" : "games"}.`,
      });
      await refreshDiagnostics();
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Failed to restore all ignored apps: ${String(err)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const formatIgnoredMeta = (entry: IgnoredAppEntry): string => {
    const reasonLabel =
      entry.reason === "owned_elsewhere" ? "Owned Elsewhere" : "Not Interested";
    const datePart =
      entry.ignoredAt > 0
        ? ` · ${new Date(entry.ignoredAt * 1000).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}`
        : "";
    return `${reasonLabel} · App ${entry.appId}${datePart}`;
  };

  const handleClearCache = async () => {
    setBusy(true);
    try {
      const res = await call<[], { ok: boolean; message: string }>("clear_cache");
      clearWishlistUiCache();
      toaster.toast({
        title: "Wishlist Browser",
        body: res.message,
      });
      await refreshDiagnostics();
    } finally {
      setBusy(false);
    }
  };

  const handleResetSettings = async () => {
    setBusy(true);
    try {
      const reset = await call<[], WishlistSettings>("reset_settings");
      setSettings(reset);
      uiStateCache.settings = reset;
      window.dispatchEvent(new Event(heroicChanged));
      uiStateCache.sortMode = reset.defaultSort;
      uiStateCache.sortCustomized = false;
      setItadDraft(reset.itadApiKey || "");
      setSteamIdDraft(reset.steamIdOverride || "");
      toaster.toast({
        title: "Wishlist Browser",
        body: "Settings reset to defaults.",
      });
      await refreshDiagnostics();
    } finally {
      setBusy(false);
    }
  };

  const itadShopSummary =
    settings.itadShops.length === 0
      ? "All Storefronts"
      : `${settings.itadShops.length} Storefront${settings.itadShops.length === 1 ? "" : "s"}`;

  const ignoredAppsCount = diag?.ignoredAppsCount ?? 0;

  if (view === "ignored_apps") {
    return (
      <div>
        <PanelSection title="Ignored Apps">
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => setView("settings")}>
              ← Back to Settings
            </ButtonItem>
          </PanelSectionRow>

          {ignoredApps.length > 1 && (
            <PanelSectionRow>
              <ButtonItem
                layout="below"
                disabled={busy || restoringAppId !== null}
                onClick={handleRestoreAllIgnoredApps}
              >
                {busy ? "Restoring..." : `Restore All (${ignoredApps.length})`}
              </ButtonItem>
            </PanelSectionRow>
          )}
        </PanelSection>

        <PanelSection
          title={
            ignoredLoading
              ? "Loading Ignored Apps..."
              : `Hidden from Discover (${ignoredApps.length})`
          }
        >
          {!ignoredLoading && ignoredApps.length === 0 ? (
            <PanelSectionRow>
              <Field
                label="No Ignored Apps"
                childrenLayout="below"
                description="Games you hide in Discover are saved here so you can restore them anytime."
              />
            </PanelSectionRow>
          ) : (
            ignoredApps.map((entry) => (
              <PanelSectionRow key={entry.appId}>
                <ButtonItem
                  layout="below"
                  disabled={busy || restoringAppId === entry.appId}
                  description={formatIgnoredMeta(entry)}
                  onClick={() => handleRestoreIgnoredApp(entry)}
                >
                  {restoringAppId === entry.appId ? "Restoring..." : `Restore: ${entry.name}`}
                </ButtonItem>
              </PanelSectionRow>
            ))
          )}
        </PanelSection>
      </div>
    );
  }

  if (view === "itad_shops") {
    const allEnabled = settings.itadShops.length === 0;
    return (
      <div>
        <PanelSection title="ITAD Storefronts">
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => setView("settings")}>
              ← Back to Settings
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <ToggleField
              label="All ITAD Storefronts"
              description="Query every digital storefront tracked by IsThereAnyDeal."
              checked={allEnabled}
              onChange={(checked) => {
                updateSettings({
                  itadShops: checked ? [] : INITIAL_SUBSET_SHOP_IDS,
                });
              }}
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem
              layout="below"
              onClick={() => updateSettings({ itadShops: STEAM_KEY_RETAILER_IDS })}
            >
              Preset: Steam Key Retailers Only
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>

        <PanelSection title={shopsLoading ? "Loading Storefronts..." : "Individual Storefronts"}>
          {shops.map((shop) => (
            <PanelSectionRow key={shop.id}>
              <ToggleField
                label={shop.title}
                checked={allEnabled || settings.itadShops.includes(shop.id)}
                onChange={(checked) => handleToggleShop(shop.id, checked)}
              />
            </PanelSectionRow>
          ))}
        </PanelSection>
      </div>
    );
  }

  if (view === "settings") {
    return (
      <div>
        <PanelSection title="Wishlist Browser Settings">
          <PanelSectionRow>
            <ButtonItem layout="below" onClick={() => setView("main")}>
              ← Back
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>

        {/* Section: HLTB & ITAD Integrations */}
        <PanelSection title="HLTB & IsThereAnyDeal">
          <PanelSectionRow>
            <TextField
              label="IsThereAnyDeal API Key"
              description="Free key at isthereanydeal.com/dev/app/ for Historical Lows & multi-store prices."
              value={itadDraft}
              bIsPassword
              bShowClearAction
              onChange={(e) => setItadDraft(e.target.value)}
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem layout="below" disabled={busy} onClick={handleTestItadKey}>
              Save & Test ITAD Key
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={busy}
              description="Open a QR link from your phone or PC on the same Wi-Fi to paste the key."
              onClick={handleOpenQrSetup}
            >
              Setup ITAD Key from Phone / PC (QR)
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={busy}
              description="Pick a .txt file (e.g. itad-key.txt in /home/deck/Downloads) containing your key."
              onClick={handleImportKeyFromFile}
            >
              Import ITAD Key from .txt File
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <DropdownItem
              label="ITAD Key / DRM Platform"
              layout="below"
              childrenContainerWidth="max"
              rgOptions={ITAD_DRM_OPTIONS}
              selectedOption={settings.itadDrmFilter}
              onChange={(opt) =>
                opt?.data && updateSettings({ itadDrmFilter: opt.data as ItadDrmFilter })
              }
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem
              layout="below"
              description={`Active: ${itadShopSummary}. Choose which storefronts ITAD quotes come from.`}
              onClick={handleOpenItadShops}
            >
              ITAD Storefronts ({itadShopSummary})
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <DropdownItem
              label="HLTB Card Display"
              layout="below"
              childrenContainerWidth="max"
              rgOptions={HLTB_OPTIONS}
              selectedOption={settings.hltbDisplay}
              onChange={(opt) =>
                opt?.data && updateSettings({ hltbDisplay: opt.data as HltbDisplayMode })
              }
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <ToggleField
              label="Auto-Fetch HLTB Times"
              description="Check visible games first. Length filters and playtime sorting also check the rest of the list."
              checked={settings.autoFetchHltb}
              onChange={(val) => updateSettings({ autoFetchHltb: val })}
            />
          </PanelSectionRow>
        </PanelSection>

        {/* Section: Layout & Account */}
        <PanelSection title="Display & Account">
          <PanelSectionRow>
            <DropdownItem
              label="Default Sort"
              description="Initial sort order when opening Wishlist Browser."
              layout="below"
              childrenContainerWidth="max"
              rgOptions={DEFAULT_SORT_OPTIONS}
              selectedOption={settings.defaultSort}
              onChange={(opt) => {
                if (opt?.data) {
                  const nextSort = opt.data as SortMode;
                  uiStateCache.sortMode = nextSort;
                  uiStateCache.sortCustomized = false;
                  updateSettings({ defaultSort: nextSort });
                }
              }}
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <DropdownItem
              label="Cards Per Row"
              layout="below"
              childrenContainerWidth="max"
              rgOptions={CARDS_PER_ROW_OPTIONS}
              selectedOption={settings.cardsPerRow}
              onChange={(opt) => opt?.data && updateSettings({ cardsPerRow: Number(opt.data) })}
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <DropdownItem
              label="Store Country"
              layout="below"
              childrenContainerWidth="max"
              rgOptions={COUNTRY_OPTIONS}
              selectedOption={settings.country}
              onChange={(opt) => opt?.data && updateSettings({ country: String(opt.data) })}
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <TextField
              label="SteamID64 Override (Optional)"
              description="Leave blank to use your currently signed-in Steam account."
              value={steamIdDraft}
              bShowClearAction
              onChange={(e) => setSteamIdDraft(e.target.value)}
            />
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={busy}
              onClick={() => updateSettings({ steamIdOverride: steamIdDraft.trim() })}
            >
              Save SteamID Override
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>

        <PanelSection title="Connected Libraries">
          <PanelSectionRow>
            <ToggleField label="Read Heroic libraries" checked={heroic.enabled}
              disabled={!detectedSteamId}
              description="Use this device’s Epic, GOG and Amazon game lists for the current Steam account. Only one Steam account can be linked at a time."
              onChange={enabled => updateSettings({ heroicAccount: enabled ? detectedSteamId : "",
                heroicHideRecommendations: false, heroicMuteAlerts: false })} />
          </PanelSectionRow>
          {heroic.enabled && <>
            <PanelSectionRow>
              <div style={{ fontSize: 13, width: "100%", lineHeight: 1.5 }}>
                {stores.map(store => {
                  const library = heroic.libraries?.[store];
                  return <div key={store}><b>{store}</b> · {heroic.failed ? "Could not read library" :
                    !heroic.libraries ? "Checking…" : library?.status === "ready" ?
                      library.titles.length + " titles · " + new Date((library.updated ?? 0) * 1000).toLocaleString() :
                      library?.status === "error" ? "Unreadable cache" : "No local library"}</div>;
                })}
              </div>
            </PanelSectionRow>
            <PanelSectionRow>
              <ButtonItem layout="below" onClick={refreshHeroic}
                description="Refresh your games in Heroic first. Dates show when Heroic wrote each local list.">
                Rescan libraries
              </ButtonItem>
            </PanelSectionRow>
            <PanelSectionRow>
              <ToggleField label="Hide owned games in For You" checked={!!settings.heroicHideRecommendations}
                description="Also applies to similar games. Other editions stay visible."
                onChange={heroicHideRecommendations => updateSettings({ heroicHideRecommendations })} />
            </PanelSectionRow>
            <PanelSectionRow>
              <ToggleField label="Mute alerts for owned games" checked={!!settings.heroicMuteAlerts}
                description="Skip checks for matching titles without deleting your alerts."
                onChange={heroicMuteAlerts => updateSettings({ heroicMuteAlerts })} />
            </PanelSectionRow>
          </>}
        </PanelSection>

        {/* Section: Maintenance */}
        <PanelSection title="Maintenance">
          <PanelSectionRow>
            <ButtonItem
              layout="below"
              disabled={busy}
              description="Inspect and restore games hidden from Discover."
              onClick={handleOpenIgnoredApps}
            >
              {ignoredAppsCount > 0 ? `Ignored Apps (${ignoredAppsCount})` : "Ignored Apps"}
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem layout="below" disabled={busy} onClick={handleClearCache}>
              Clear Cached Store, ITAD & HLTB Data
            </ButtonItem>
          </PanelSectionRow>

          <PanelSectionRow>
            <ButtonItem layout="below" disabled={busy} onClick={handleResetSettings}>
              Reset Settings to Defaults
            </ButtonItem>
          </PanelSectionRow>
        </PanelSection>
      </div>
    );
  }

  return (
    <div>
      {/* Quick Actions */}
      <PanelSection title="Quick Actions">
        <PanelSectionRow>
          <Field
            label="Status"
            childrenLayout="below"
            description={
              <span style={{ display: "block", lineHeight: 1.35 }}>
                SteamID: {settings.steamIdOverride || detectedSteamId || "Not detected"} · ITAD:{" "}
                {settings.itadApiKey ? `Key Set (${itadShopSummary})` : "No Key (Steam-only)"} ·
                Cached:{" "}
                {diag
                  ? `${diag.storeCachedCount} store / ${diag.hltbCachedCount} HLTB`
                  : "..."}
              </span>
            }
          />
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={handleOpenWishlist}>
            Open Wishlist Browser
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => showModal(<PriceAlertsModal />)}>
            Price alerts
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={handleRefreshWishlist}>
            {busy ? "Working..." : "Refresh Wishlist Now"}
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => setView("settings")}>
            Settings
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
};
