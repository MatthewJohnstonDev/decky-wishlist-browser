import { getSession, updateSession, publishSettings, useSessionField } from "./browserSession";
import { BackupPanel } from "./BackupPanel";
import { ServiceStatus } from "./ServiceStatus";
import { WaitlistLink } from "./Waitlist";
import { stores, useHeroic } from "./heroic";
import React, { useEffect, useRef, useState } from "react";
import { call, openFilePicker, toaster } from "@decky/api";
import {
  ButtonItem,
  Field,
  PanelSection,
  PanelSectionRow,
  showModal,
  TextField,
  ToggleField,
} from "@decky/ui";
import { ItadSetupModal } from "./ItadSetupModal";
import {
  clearSteamClientCaches,
  detectCountryCode,
  detectCurrentSteamId,
  unignoreAppInSteamClient,
} from "./steamClient";
import {
  type DiagnosticsResponse,
  type IgnoredAppEntry,
  type ItadShop,
  type WishlistSettings,
} from "./types";
import {
  clearWishlistUiCache,
  invalidateDiscoverCache,
} from "./uiStateCache";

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

export function ServiceSettings({ onReset }: { onReset: (settings: WishlistSettings) => void }) {
  const [view, setView] = useState<"settings" | "itad_shops" | "ignored_apps">("settings");
  const [, setDiscoverRevision] = useSessionField("discoverRevision");
  const refreshDiscover = () => setDiscoverRevision(n => n + 1);
  const [settings] = useSessionField("settings");
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [itadDraft, setItadDraft] = useState(settings.itadApiKey || "");
  const [steamIdDraft, setSteamIdDraft] = useState(settings.steamIdOverride || "");
  const prevApiKeyRef = useRef(settings.itadApiKey || "");
  const prevSteamIdRef = useRef(settings.steamIdOverride || "");

  useEffect(() => {
    const nextKey = settings.itadApiKey || "";
    const previousKey = prevApiKeyRef.current;
    if (nextKey !== previousKey) {
      prevApiKeyRef.current = nextKey;
      setItadDraft((draft) => (draft === previousKey ? nextKey : draft));
    }
    const nextSteamId = settings.steamIdOverride || "";
    const previousSteamId = prevSteamIdRef.current;
    if (nextSteamId !== previousSteamId) {
      prevSteamIdRef.current = nextSteamId;
      setSteamIdDraft((draft) => (draft === previousSteamId ? nextSteamId : draft));
    }
  }, [settings.itadApiKey, settings.steamIdOverride]);
  const [shops, setShops] = useState<ItadShop[]>(FALLBACK_SHOPS);
  const [shopsLoading, setShopsLoading] = useState(false);
  const [ignoredApps, setIgnoredApps] = useState<IgnoredAppEntry[]>([]);
  const [ignoredLoading, setIgnoredLoading] = useState(false);
  const [restoringAppId, setRestoringAppId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const detectedSteamId = detectCurrentSteamId();
  const [heroicRefresh, setHeroicRefresh] = useSessionField("libraryRefresh");
  const heroic = useHeroic(view === "settings" ? detectedSteamId : "", settings, heroicRefresh);
  const refreshHeroic = () => {
    setHeroicRefresh(n => n + 1);
  };

  const refreshDiagnostics = async () => {
    try {
      const res = await call<[], DiagnosticsResponse>("get_diagnostics");
      setDiag(res);
    } catch {
      // Ignore
    }
  };

  useEffect(() => { void refreshDiagnostics(); }, []);

  const updateSettings = async (partial: Partial<WishlistSettings>) => {
    try {
      const saved = await call<[Partial<WishlistSettings>], WishlistSettings>(
        "save_settings",
        partial
      );
      publishSettings(saved);
      void refreshDiagnostics();
      return true;
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Failed to save setting: ${String(err)}`,
      });
      return false;
    }
  };

  const handleTestItadKey = async () => {
    setBusy(true);
    try {
      if (!await updateSettings({ itadApiKey: itadDraft.trim() })) return;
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

  const reloadSettingsFromBackend = async (restored = false) => {
    try {
      const loaded = await call<[], WishlistSettings>("get_settings");
      publishSettings(loaded, restored, restored);
      if (restored) onReset(loaded);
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

  const handleRestoreIgnoredApp = async (entry: IgnoredAppEntry) => {
    setRestoringAppId(entry.appId);
    try {
      const result = await call<[number], { ok: boolean }>("unignore_app", entry.appId);
      if (!result.ok) throw new Error("Could not update local ignored games.");
      const steamRes = await unignoreAppInSteamClient(entry.appId).catch(() => ({
        synced: false,
        method: "err",
      }));
      setIgnoredApps((prev) => prev.filter((item) => item.appId !== entry.appId));
      invalidateDiscoverCache();
      refreshDiscover();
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
      const result = await call<[number[]], { ok: boolean }>("unignore_apps", snapshot.map(g => g.appId));
      if (!result.ok) throw new Error("Could not update local ignored games.");
      let unsynced = 0;
      for (let i = 0; i < snapshot.length; i += 4) {
        const results = await Promise.allSettled(snapshot.slice(i, i + 4).map(g => unignoreAppInSteamClient(g.appId)));
        unsynced += results.filter(r => r.status === "rejected" || !r.value.synced).length;
      }
      setIgnoredApps([]);
      invalidateDiscoverCache();
      refreshDiscover();
      toaster.toast({
        title: "Wishlist Browser",
        body: `Restored ${snapshot.length} ignored ${snapshot.length === 1 ? "game" : "games"} locally.` +
          (unsynced ? ` Steam could not confirm ${unsynced}.` : ""),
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
      updateSession({ pricingRevision: getSession().pricingRevision + 1 });
      refreshDiscover();
      clearSteamClientCaches();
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
      publishSettings(reset, true);
      onReset(reset);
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
              ← Back to Services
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
              ← Back to Services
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

  return (
    <div className="dwb-service-settings">
      <div className="dwb-settings-note">Service changes save immediately. Display and Functionality use Apply.</div>
      <PanelSection title="IsThereAnyDeal">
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
          <ButtonItem
            layout="below"
            description={`Active: ${itadShopSummary}. Choose which storefronts ITAD quotes come from.`}
            onClick={handleOpenItadShops}
          >
            ITAD Storefronts ({itadShopSummary})
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem
            layout="below"
            description="Optional OAuth connection for personal lists. Price comparisons only need the API key."
            onClick={() => showModal(<WaitlistLink />)}
          >
            Connect ITAD Waitlist
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>

      <PanelSection title="Account">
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
              heroicHideRecommendations: false })} />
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
        </>}
      </PanelSection>

      <ServiceStatus services={diag?.services} onRefresh={refreshDiagnostics} />

      {/* Section: Data & Maintenance */}
      <PanelSection title="Data & Maintenance">
        <PanelSectionRow>
          <ButtonItem
            layout="below"
            disabled={busy}
            description="Export or restore collections, presets, feedback, and browser preferences."
            onClick={() => showModal(<BackupPanel onRestore={() => reloadSettingsFromBackend(true)} />)}
          >
            Backup &amp; restore
          </ButtonItem>
        </PanelSectionRow>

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
