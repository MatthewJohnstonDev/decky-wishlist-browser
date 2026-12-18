import { requestWishlist } from "./wishlistRequest";
import React, { useEffect, useState } from "react";
import { call, toaster } from "@decky/api";
import { ButtonItem, Field, Navigation, PanelSection, PanelSectionRow } from "@decky/ui";
import { getSession, updateSession, useSessionField } from "./browserSession";
import { openSettings } from "./ViewModal";
import { detectCountryCode, detectCurrentSteamId, fetchSteamFamilyLibrary, readClientWishlistAppIds } from "./steamClient";
import { WISHLIST_ROUTE, type DiagnosticsResponse, type WishlistSettings } from "./types";
import { cacheFamilyLibrary, applyWishlistResponseToCache, getWishlistRequestKey, selectBrowserAccount,
  uiStateCache, WISHLIST_CACHE_TTL_MS } from "./uiStateCache";

export const QamPanel: React.FC = () => {
  const [settings, setSettings] = useSessionField("settings");
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [busy, setBusy] = useState(false);

  const detectedSteamId = detectCurrentSteamId();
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
          if (account === detectCurrentSteamId()) cacheFamilyLibrary(lib);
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

      const promise = requestWishlist(steamId, detectedCountry, clientIds, false);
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
    selectBrowserAccount(detectedSteamId);
    const previousSettings = getSession().settings;
    call<[], WishlistSettings>("get_settings")
      .then((loaded) => {
        if (detectedSteamId !== detectCurrentSteamId() || getSession().settings !== previousSettings) return;
        setSettings(loaded);
        void prefetchWishlistInBackground(loaded);
      })
      .catch(() => {});
    refreshDiagnostics();
  }, [detectedSteamId]);

  const handleOpenWishlist = () => {
    // Each visit lists the deals found since the last one as new.
    updateSession({ newDealsSince: null });
    // Decky needs the focused window until navigation starts in Big Picture.
    Navigation.Navigate(WISHLIST_ROUTE);
    try {
      Navigation.CloseSideMenus();
    } catch {
      // Ignore if unavailable outside Gaming Mode
    }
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
      const res = await requestWishlist(steamId, effectiveCountry, clientIds, true);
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

  const itadShopSummary =
    settings.itadShops.length === 0
      ? "All Storefronts"
      : `${settings.itadShops.length} Storefront${settings.itadShops.length === 1 ? "" : "s"}`;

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
          <ButtonItem layout="below" disabled={busy} onClick={handleRefreshWishlist}>
            {busy ? "Working..." : "Refresh Wishlist Now"}
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => openSettings("services")}>
            Settings
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
};
