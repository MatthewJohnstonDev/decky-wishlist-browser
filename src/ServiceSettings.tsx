import { getSession, updateSession, publishSettings, useSessionField } from "./browserSession";
import { BackupPanel } from "./BackupPanel";
import { ServiceStatus } from "./ServiceStatus";
import { stores, useHeroic } from "./heroic";
import React, { useEffect, useRef, useState } from "react";
import { call, openFilePicker, toaster } from "@decky/api";
import { ConfirmModal, Focusable, NavEntryPositionPreferences, showModal, TextField } from "@decky/ui";
import {
  FaChevronLeft,
  FaChevronRight,
  FaDatabase,
  FaEyeSlash,
  FaFileImport,
  FaLink,
  FaQrcode,
  FaSteam,
  FaStore,
  FaSyncAlt,
  FaTag,
} from "react-icons/fa";
import {
  ActionRow,
  CheckTile,
  Divider,
  Pill,
  SettingsCard,
  SettingsLabel,
  StatusLine,
  ToggleRow,
  type StatusTone,
} from "./settingsControls";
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

export type PendingServiceFields = "API key" | "SteamID" | "API key and SteamID" | null;

export function ServiceSettings({ onReset, onDirty, back, active = true }: {
  active?: boolean;
  onReset: (settings: WishlistSettings) => void;
  onDirty?: (fields: PendingServiceFields) => void;
  back?: React.MutableRefObject<(() => void) | null>;
}) {
  const [view, setView] = useState<"settings" | "itad_shops" | "ignored_apps">("settings");
  const [, setDiscoverRevision] = useSessionField("discoverRevision");
  const refreshDiscover = () => setDiscoverRevision(n => n + 1);
  const [settings] = useSessionField("settings");
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [keyError, setKeyError] = useState("");
  const [itadDraft, setItadDraft] = useState(settings.itadApiKey || "");
  const [steamIdDraft, setSteamIdDraft] = useState(settings.steamIdOverride || "");
  const prevApiKeyRef = useRef(settings.itadApiKey || "");
  const prevSteamIdRef = useRef(settings.steamIdOverride || "");

  useEffect(() => {
    const nextKey = settings.itadApiKey || "";
    const previousKey = prevApiKeyRef.current;
    if (nextKey !== previousKey) {
      setKeyError("");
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
        body: partial.itadApiKey !== undefined ? "Couldn’t save the key." : `Failed to save setting: ${String(err)}`,
      });
      return false;
    }
  };

  const handleTestItadKey = async () => {
    const candidate = itadDraft.trim();
    if (!candidate || busy) return;
    setBusy(true);
    setKeyError("");
    try {
      const result = await call<[string], { ok: boolean; message: string }>("test_itad_key", candidate);
      if (!result.ok) {
        setKeyError(result.message || "Couldn’t verify the key. Check it and try again.");
        return;
      }
      if (candidate !== settings.itadApiKey) {
        if (getSession().settings.itadApiKey !== settings.itadApiKey) {
          setKeyError("The saved key changed. Check your draft and try again.");
          return;
        }
        if (!await updateSettings({ itadApiKey: candidate })) {
          setKeyError("Key verified but couldn’t be saved. Try again.");
          return;
        }
      }
      toaster.toast({ title: "IsThereAnyDeal", body: "Key verified and saved." });
    } catch {
      setKeyError("Couldn’t verify the key. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const removeKey = () => showModal(<ConfirmModal strTitle="Remove the saved key?"
    strDescription="Price history and third-party deals will be unavailable until you add a key."
    strOKButtonText="Remove key" strCancelButtonText="Cancel" bDestructiveWarning
    onOK={async () => {
      if (await updateSettings({ itadApiKey: "" })) setItadDraft("");
      else setKeyError("Couldn’t remove the key.");
    }} />);

  const reloadSettingsFromBackend = async (restored = false) => {
    try {
      const loaded = await call<[], WishlistSettings>("get_settings");
      publishSettings(loaded, restored, restored);
      if (restored) onReset(loaded);
      setKeyError("");
      setItadDraft(loaded.itadApiKey || "");
      if (restored) setSteamIdDraft(loaded.steamIdOverride || "");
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
      if (!res.keySaved) setKeyError(res.message || "Couldn’t verify the imported key.");
      if (res.keySaved) {
        await reloadSettingsFromBackend();
      }
    } catch {
      // The file picker also rejects when the user cancels.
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

  const confirmRestoreAll = () => {
    showModal(
      <ConfirmModal
        strTitle={`Restore all ${ignoredApps.length} ignored games?`}
        strDescription="This restores these games in Discover and removes their ignored status on Steam. Games hidden only from For You are unchanged."
        strOKButtonText="Restore all"
        strCancelButtonText="Cancel"
        bDestructiveWarning
        onOK={() => { void handleRestoreAllIgnoredApps(); }}
      />
    );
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
      setKeyError("");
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

  const confirmResetSettings = () => {
    showModal(
      <ConfirmModal
        strTitle="Reset settings?"
        strDescription="Every setting returns to its default, including your IsThereAnyDeal key and Heroic link. Collections and backups are kept."
        strOKButtonText="Reset"
        strCancelButtonText="Cancel"
        bDestructiveWarning
        onOK={() => { void handleResetSettings(); }}
      />
    );
  };

  const itadShopSummary =
    settings.itadShops.length === 0
      ? "All Storefronts"
      : `${settings.itadShops.length} Storefront${settings.itadShops.length === 1 ? "" : "s"}`;

  const ignoredAppsCount = diag?.ignoredAppsCount ?? 0;

  const backRow = (title: string) => (
    <Focusable flow-children="row" className="dwb-settings-subhead">
      <Pill onPress={() => setView("settings")}>
        <FaChevronLeft size={10} aria-hidden="true" /><span>Services</span>
      </Pill>
      <span className="dwb-settings-subhead-title">{title}</span>
    </Focusable>
  );

  const keyDirty = itadDraft.trim() !== (settings.itadApiKey || "");
  const steamIdDirty = steamIdDraft.trim() !== (settings.steamIdOverride || "");
  useEffect(() => {
    onDirty?.(keyDirty && steamIdDirty ? "API key and SteamID" : keyDirty ? "API key" : steamIdDirty ? "SteamID" : null);
  }, [onDirty, keyDirty, steamIdDirty]);
  useEffect(() => {
    if (!back) return;
    back.current = view === "settings" ? null : () => setView("settings");
    return () => { back.current = null; };
  }, [view, back]);

  // Preserve the drafts and subpage, but keep inactive controls out of Steam's focus tree.
  if (!active) return null;

  if (view === "ignored_apps") {
    return (
      <div className="dwb-service-settings">
        {backRow("Ignored Apps")}
        <SettingsCard icon={<FaEyeSlash size={10} aria-hidden="true" />} title="Ignored in Discover and on Steam"
          meta={ignoredLoading ? "Loading…" : `${ignoredApps.length} ${ignoredApps.length === 1 ? "game" : "games"}`}>
          {ignoredApps.length > 1 && <>
            <ActionRow label="Restore all ignored games" desc="Remove these games from your ignore lists in Discover and on Steam.">
              <Pill disabled={busy || restoringAppId !== null} onPress={confirmRestoreAll}>
                <span>{busy ? "Restoring…" : `Restore all (${ignoredApps.length})`}</span>
              </Pill>
            </ActionRow>
            <Divider />
          </>}
          {!ignoredLoading && ignoredApps.length === 0 ? (
            <SettingsLabel label="No ignored apps"
              desc="Games you hide in Discover are saved here so you can restore them anytime." />
          ) : (
            ignoredApps.map((entry) => (
              <ActionRow key={entry.appId} label={entry.name} desc={formatIgnoredMeta(entry)}>
                <Pill disabled={busy || restoringAppId === entry.appId}
                  onPress={() => handleRestoreIgnoredApp(entry)}>
                  <span>{restoringAppId === entry.appId ? "Restoring…" : "Restore"}</span>
                </Pill>
              </ActionRow>
            ))
          )}
        </SettingsCard>
      </div>
    );
  }

  if (view === "itad_shops") {
    const allEnabled = settings.itadShops.length === 0;
    const steamKeysOnly = !allEnabled &&
      settings.itadShops.length === STEAM_KEY_RETAILER_IDS.length &&
      STEAM_KEY_RETAILER_IDS.every(id => settings.itadShops.includes(id));
    const rows: ItadShop[][] = [];
    for (let i = 0; i < shops.length; i += 2) rows.push(shops.slice(i, i + 2));
    return (
      <div className="dwb-service-settings">
        {backRow("ITAD Storefronts")}
        <SettingsCard icon={<FaStore size={10} aria-hidden="true" />} title="Storefronts" meta={itadShopSummary}>
          <ToggleRow label="All ITAD storefronts"
            desc="Query every digital storefront tracked by IsThereAnyDeal."
            checked={allEnabled}
            onChange={(checked) => updateSettings({ itadShops: checked ? [] : INITIAL_SUBSET_SHOP_IDS })} />
          <ActionRow label="Preset" desc="Only stores that sell Steam keys.">
            <Pill active={steamKeysOnly} onPress={() => updateSettings({ itadShops: STEAM_KEY_RETAILER_IDS })}>
              <span>Steam key retailers</span>
            </Pill>
          </ActionRow>
          <Divider />
          <div className="dwb-settings-row is-stacked">
            <span className="dwb-settings-desc">
              {shopsLoading ? "Loading storefronts…" : "Include quotes from"}
            </span>
            <div className="dwb-settings-field-grid">
              {rows.map((pair) => (
                <Focusable key={pair[0].id} flow-children="row" className="dwb-settings-field-row"
                  navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}>
                  {pair.map((shop) => (
                    <CheckTile key={shop.id} label={shop.title}
                      checked={allEnabled || settings.itadShops.includes(shop.id)}
                      onChange={(checked) => handleToggleShop(shop.id, checked)} />
                  ))}
                </Focusable>
              ))}
            </div>
          </div>
        </SettingsCard>
      </div>
    );
  }

  const heroicTitles = heroic.enabled && heroic.libraries
    ? stores.reduce((total, store) => {
      const library = heroic.libraries?.[store];
      return total + (library?.status === "ready" ? library.titles.length : 0);
    }, 0)
    : 0;
  const heroicStatus = (store: string): { tone: StatusTone; state: string } => {
    const library = heroic.libraries?.[store];
    if (heroic.failed) return { tone: "error", state: "Could not read library" };
    if (!heroic.libraries) return { tone: "pending", state: "Checking…" };
    if (library?.status === "ready") {
      return {
        tone: "ok",
        state: `${library.titles.length} titles · ${new Date((library.updated ?? 0) * 1000).toLocaleString()}`,
      };
    }
    if (library?.status === "error") return { tone: "error", state: "Unreadable cache" };
    return { tone: "unused", state: "No local library" };
  };
  return (
    <div className="dwb-service-settings">
      <SettingsCard icon={<FaTag size={10} aria-hidden="true" />} title="IsThereAnyDeal"
        meta={settings.itadApiKey ? keyDirty ? "Previous key active" : "Key saved" : "No key"}>
        <div className="dwb-settings-row is-stacked">
          <SettingsLabel label="API key"
            desc="Get a free key at isthereanydeal.com/dev/app/ for price history and multi-store deals. Verify your key before saving it." />
          <Focusable flow-children="row" className="dwb-settings-input-row">
            <div className="dwb-settings-input">
              <TextField value={itadDraft} bIsPassword bShowClearAction
                onChange={(e) => { if (!busy) { setKeyError(""); setItadDraft(e.target.value); } }} />
            </div>
            {itadDraft.trim() || !settings.itadApiKey ? (
              <Pill active={keyDirty} disabled={busy || !itadDraft.trim()} onPress={handleTestItadKey}>
                <span>{busy ? "Working…" : "Test & save"}</span>
              </Pill>
            ) : <Pill tone="danger" disabled={busy} onPress={removeKey}>Remove key</Pill>}
          </Focusable>
          {keyError && <div role="alert" className="dwb-settings-alert">
            <strong>{keyError}</strong>
            {settings.itadApiKey && <span>Your saved key hasn’t changed and is still active.</span>}
          </div>}
          {keyDirty && <ActionRow label={settings.itadApiKey ? "Unsaved replacement key" : "Unsaved API key"}>
            <Pill disabled={busy} onPress={() => { setItadDraft(settings.itadApiKey || ""); setKeyError(""); }}>
              Discard draft
            </Pill>
          </ActionRow>}
        </div>
        <ActionRow label="Other ways to add a key"
          desc="Scan a QR code from a phone or PC on the same Wi-Fi, or pick itad-key.txt from Downloads.">
          <Pill disabled={busy} onPress={handleOpenQrSetup}>
            <FaQrcode size={11} aria-hidden="true" /><span>Phone / PC</span>
          </Pill>
          <Pill disabled={busy} onPress={handleImportKeyFromFile}>
            <FaFileImport size={11} aria-hidden="true" /><span>.txt file</span>
          </Pill>
        </ActionRow>
        <Divider />
        <ActionRow label="Storefronts" desc="Choose which stores ITAD quotes come from.">
          <Pill onPress={handleOpenItadShops}>
            <span>{itadShopSummary}</span><FaChevronRight size={10} aria-hidden="true" />
          </Pill>
        </ActionRow>
      </SettingsCard>

      <SettingsCard icon={<FaSteam size={10} aria-hidden="true" />} title="Steam Account"
        meta={settings.steamIdOverride ? "Override active" : "Signed-in account"}>
        <div className="dwb-settings-row is-stacked">
          <SettingsLabel label="SteamID64 override"
            desc="Leave blank for your signed-in account. Select Save to apply this field." />
          <Focusable flow-children="row" className="dwb-settings-input-row">
            <div className="dwb-settings-input">
              <TextField value={steamIdDraft} bShowClearAction
                onChange={(e) => setSteamIdDraft(e.target.value)} />
            </div>
            <Pill active={steamIdDirty} disabled={busy}
              onPress={() => updateSettings({ steamIdOverride: steamIdDraft.trim() })}>
              <span>Save</span>
            </Pill>
          </Focusable>
        </div>
      </SettingsCard>

      <SettingsCard icon={<FaLink size={10} aria-hidden="true" />} title="Connected Libraries"
        meta={heroic.enabled ? (heroic.libraries ? `Heroic · ${heroicTitles} titles` : "Heroic") : "Off"}>
        <ToggleRow label="Read Heroic libraries" checked={heroic.enabled}
          disabled={!detectedSteamId}
          desc="Use this device’s Epic, GOG and Amazon game lists for the current Steam account. Only one Steam account can be linked at a time."
          onChange={enabled => updateSettings({ heroicAccount: enabled ? detectedSteamId : "",
            heroicHideRecommendations: false })} />
        {heroic.enabled && <>
          <div className="dwb-settings-status-list">
            {stores.map(store => {
              const { tone, state } = heroicStatus(store);
              return <StatusLine key={store} name={store} tone={tone} state={state} />;
            })}
          </div>
          <ActionRow label="Rescan libraries"
            desc="Refresh your games in Heroic first. Dates show when Heroic wrote each local list.">
            <Pill onPress={refreshHeroic}><FaSyncAlt size={10} aria-hidden="true" /><span>Rescan</span></Pill>
          </ActionRow>
          <Divider />
          <ToggleRow label="Hide owned games in For You" checked={!!settings.heroicHideRecommendations}
            desc="Also applies to similar games. Other editions stay visible."
            onChange={heroicHideRecommendations => updateSettings({ heroicHideRecommendations })} />
        </>}
      </SettingsCard>

      <ServiceStatus steamId={settings.steamIdOverride || detectedSteamId} diagnostics={diag} services={diag?.services} onRefresh={refreshDiagnostics} />

      <SettingsCard icon={<FaDatabase size={10} aria-hidden="true" />} title="Data & Maintenance">
        <ActionRow label="Backup & restore"
          desc="Export or restore collections, presets, feedback and browser preferences.">
          <Pill disabled={busy}
            onPress={() => showModal(<BackupPanel onRestore={() => reloadSettingsFromBackend(true)} />)}>
            <span>Open</span><FaChevronRight size={10} aria-hidden="true" />
          </Pill>
        </ActionRow>
        <Divider />
        <ActionRow label="Ignored apps" desc="Restoring a game also removes its ignored status on Steam.">
          <Pill disabled={busy} onPress={handleOpenIgnoredApps}>
            <span>{ignoredAppsCount > 0 ? `Manage (${ignoredAppsCount})` : "Manage"}</span>
            <FaChevronRight size={10} aria-hidden="true" />
          </Pill>
        </ActionRow>
        <Divider />
        <ActionRow label="Clear cached data"
          desc="Store, ITAD, HLTB and Metacritic data is fetched again when needed.">
          <Pill disabled={busy} onPress={handleClearCache}><span>Clear</span></Pill>
        </ActionRow>
        <Divider />
        <ActionRow label="Reset settings"
          desc="Return every setting to its default, including the ITAD key. Collections and backups are kept.">
          <Pill tone="danger" disabled={busy} onPress={confirmResetSettings}><span>Reset</span></Pill>
        </ActionRow>
      </SettingsCard>
    </div>
  );
}
