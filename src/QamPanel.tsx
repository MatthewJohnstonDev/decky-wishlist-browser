import { requestWishlist } from "./wishlistRequest";
import { countUnseenDeals, dealPriceScope, emptyJournal, observe, type Journal } from "./changes";
import { readDocument } from "./userData";
import { isUnreleasedGame, summarizeWishlist } from "./utils";
import React, { useEffect, useMemo, useState } from "react";
import { call, toaster } from "@decky/api";
import { ButtonItem, Field, Navigation, PanelSection, PanelSectionRow } from "@decky/ui";
import { getSession, updateSession, useSessionField } from "./browserSession";
import { openSettings } from "./ViewModal";
import { detectCountryCode, detectCurrentSteamId, fetchSteamFamilyLibrary, readClientWishlistAppIds } from "./steamClient";
import { WISHLIST_ROUTE, type WishlistSettings } from "./types";
import { cacheFamilyLibrary, applyWishlistResponseToCache, getWishlistRequestKey, selectBrowserAccount,
  uiStateCache, useCachedField, WISHLIST_CACHE_TTL_MS } from "./uiStateCache";

export const QamPanel: React.FC = () => {
  const [settings, setSettings] = useSessionField("settings");
  const [games] = useCachedField("games");
  const [country] = useCachedField("country");
  const [configured] = useCachedField("itadConfigured");
  const [itadError] = useCachedField("itadError");
  const [history, setHistory] = useState<{ account: string; log: Journal }>();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  const detectedSteamId = detectCurrentSteamId();
  const account = settings.steamIdOverride && settings.steamIdOverride !== detectedSteamId ? "" : detectedSteamId;
  useEffect(() => {
    if (!account) return;
    let current = true;
    void readDocument(account, "changes", emptyJournal).then(({ data }) => {
      if (current) setHistory({ account, log: data });
    }).catch(() => { if (current) setHistory(undefined); });
    return () => { current = false; };
  }, [account]);

  const summary = useMemo(() => {
    const now = Date.now();
    const released = games.filter(game => !isUnreleasedGame(game, now / 1000));
    const { onSaleCount } = summarizeWishlist(released, now / 1000);
    // Preview new drops without advancing the saved baseline, seen time or notifications.
    const preview = account && history?.account === account
      ? observe(history.log, games, country, dealPriceScope(configured, settings), !itadError, now) : null;
    const unseen = preview && countUnseenDeals(preview, games, settings.newDealsFilter, now / 1000);
    return <>{released.length} released · {games.length - released.length} upcoming<br />
      {onSaleCount} on sale{unseen != null && ` · ${unseen} new ${unseen === 1 ? "deal" : "deals"}`}</>;
  }, [games, account, history, country, configured, settings, itadError]);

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
    setReady(false);
    selectBrowserAccount(detectedSteamId);
    const previousSettings = getSession().settings;
    call<[], WishlistSettings>("get_settings")
      .then((loaded) => {
        if (detectedSteamId !== detectCurrentSteamId()) return;
        if (getSession().settings === previousSettings) setSettings(loaded);
        void prefetchWishlistInBackground(getSession().settings).finally(() => {
          if (detectedSteamId === detectCurrentSteamId()) setReady(true);
        });
      })
      .catch(() => setReady(true));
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
    } catch (err) {
      toaster.toast({
        title: "Wishlist Browser",
        body: `Refresh error: ${String(err)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PanelSection>
        <PanelSectionRow>
          <Field label="Wishlist" childrenLayout="below" description={games.length ? summary
            : !ready ? "Loading wishlist…" : uiStateCache.requestKey ? "Your wishlist is empty." : "Refresh to load your wishlist."} />
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={handleOpenWishlist}>
            Open Wishlist Browser
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={handleRefreshWishlist}>
            {busy ? "Working..." : "Refresh Wishlist"}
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
