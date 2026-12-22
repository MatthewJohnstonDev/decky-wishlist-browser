import { requestWishlist } from "./wishlistRequest";
import { countUnseenDeals, dealPriceScope, emptyJournal, observe, topUnseenDeals, type Journal, type ListedDeal } from "./changes";
import { readDocument } from "./userData";
import { formatPrice, isUnreleasedGame, summarizeWishlist } from "./utils";
import React, { useEffect, useMemo, useState } from "react";
import { call, toaster } from "@decky/api";
import { ButtonItem, DialogButton, Field, Navigation, PanelSection, PanelSectionRow } from "@decky/ui";
import { getSession, updateSession, useSessionField } from "./browserSession";
import { openSettings } from "./ViewModal";
import { detectCountryCode, detectCurrentSteamId, fetchSteamFamilyLibrary, readClientWishlistAppIds } from "./steamClient";
import { WISHLIST_ROUTE, type WishlistSettings } from "./types";
import { wishlistRefreshFailed, cacheFamilyLibrary, applyWishlistResponseToCache, getWishlistRequestKey, selectBrowserAccount,
  uiStateCache, useCachedField, WISHLIST_CACHE_TTL_MS } from "./uiStateCache";

/** How many of the new deals Quick Access lists. The browser shows the rest. */
const QAM_DEALS = 3;

const QAM_CSS = `
.dwb-qam-heading { margin-bottom:6px; font-size:12px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; color:#66c0f4; }
.dwb-qam-deals { display:flex; flex-direction:column; gap:6px; }
.dwb-qam-deal.DialogButton { display:flex; align-items:center; gap:10px; min-width:0; padding:6px 8px; text-align:left; }
.dwb-qam-deal img { flex:none; width:72px; height:34px; object-fit:cover; border-radius:3px; background:#0003; }
.dwb-qam-deal-text { flex:1; min-width:0; display:flex; flex-direction:column; gap:2px; }
.dwb-qam-deal-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:13px; }
.dwb-qam-deal-price { font-size:12px; opacity:.85; }
.dwb-qam-deal-tier { flex:none; font-size:12px; font-weight:700; padding:3px 6px; border-radius:4px; background:#122233; }
.dwb-qam-deal-tier[data-tier=record] { color:#ffda70; }
.dwb-qam-deal-tier[data-tier=near] { color:#83e6bf; }
`;

function dealPrice({ change, game }: ListedDeal): string {
  const currency = change.currency ?? game.currency ?? undefined;
  const cents = change.priceCents ?? game.priceCents;
  const price = cents != null && currency ? formatPrice(cents, currency) : "";
  const discount = change.discountPct ?? game.discountPct;
  return [discount ? `−${discount}%` : "", price].filter(Boolean).join(" · ");
}

export const QamPanel: React.FC = () => {
  const [settings, setSettings] = useSessionField("settings");
  const [fetchedAt] = useCachedField("fetchedAt");
  const [refreshFailed] = useCachedField("refreshFailed");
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

  const { summary, deals } = useMemo(() => {
    const now = Date.now();
    const released = games.filter(game => !isUnreleasedGame(game, now / 1000));
    const { onSaleCount } = summarizeWishlist(released, now / 1000);
    // Preview new drops without advancing the saved baseline, seen time or notifications.
    const preview = account && history?.account === account
      ? observe(history.log, games, country, dealPriceScope(configured, settings), !itadError, now) : null;
    const unseen = preview && countUnseenDeals(preview, games, settings.newDealsFilter, now / 1000);
    return {
      summary: <>{released.length} released · {games.length - released.length} upcoming<br />
        {onSaleCount} on sale{unseen != null && ` · ${unseen} new ${unseen === 1 ? "deal" : "deals"}`}
        {fetchedAt > 0 &&
            <><br /><small>{refreshFailed ? "Refresh failed · Saved" : "Updated"} {new Date(fetchedAt).toLocaleString(undefined, {
              month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
            })}</small></>}</>,
      deals: preview ? topUnseenDeals(preview, games, settings.newDealsFilter, !itadError, now / 1000, QAM_DEALS) : [],
    };
  }, [games, account, history, country, configured, settings, itadError, fetchedAt, refreshFailed]);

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
        !uiStateCache.refreshFailed && requestKey === uiStateCache.requestKey &&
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

  const handleOpenWishlist = (appId?: number) => {
    // Each visit lists the deals found since the last one as new.
    updateSession(appId == null ? { newDealsSince: null }
      : { newDealsSince: null, activeTab: "new_deals", openDetails: appId });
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
    let requestKey: string | null = null;
    try {
      const steamId = detectedSteamId;
      const detectedCountry = await detectCountryCode();
      const effectiveCountry =
        settings.country === "AUTO" ? detectedCountry : settings.country;
      const clientIds = readClientWishlistAppIds();
      requestKey = getWishlistRequestKey(settings, steamId, detectedCountry, clientIds);
      uiStateCache.pendingWishlistPrefetch = null;
      const res = await requestWishlist(steamId, effectiveCountry, clientIds, true);
      if (steamId !== detectCurrentSteamId()) return;
      applyWishlistResponseToCache(res, requestKey, detectedCountry);
      toaster.toast({
        title: "Wishlist Browser",
        body:
          res.status === "ok" && !uiStateCache.refreshFailed
            ? `Refreshed ${res.totalCount} wishlist games (${res.country}).`
            : res.message || "Wishlist refresh failed.",
      });
    } catch {
      if (detectedSteamId !== detectCurrentSteamId()) return;
      if (requestKey) wishlistRefreshFailed(requestKey);
      toaster.toast({
        title: "Wishlist Browser",
        body: "Couldn’t refresh your wishlist.",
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
          <ButtonItem layout="below" onClick={() => handleOpenWishlist()}>
            Open Wishlist Browser
          </ButtonItem>
        </PanelSectionRow>

        {deals.length > 0 && <PanelSectionRow>
          <style>{QAM_CSS}</style>
          <div className="dwb-qam-heading">New deals</div>
          <div className="dwb-qam-deals" aria-label="New deals">
            {deals.map(deal => {
              const { change, game } = deal;
              const tier = change.historicalLow ? "record" : change.nearLow ? "near" : null;
              return (
                <DialogButton key={game.appId} className="dwb-qam-deal"
                  onClick={() => handleOpenWishlist(game.appId)}
                  onOKActionDescription="Deals & Details">
                  <img src={game.capsuleImage || game.headerImage} alt="" loading="lazy" />
                  <span className="dwb-qam-deal-text">
                    <span className="dwb-qam-deal-name">{game.name}</span>
                    <span className="dwb-qam-deal-price">{dealPrice(deal)}</span>
                  </span>
                  {tier && <span className="dwb-qam-deal-tier" data-tier={tier}>
                    {tier === "record" ? "★ Low" : "Near low"}
                  </span>}
                </DialogButton>
              );
            })}
          </div>
        </PanelSectionRow>}

        <PanelSectionRow>
          <ButtonItem layout="below" onClick={() => openSettings("services")}>
            Settings
          </ButtonItem>
        </PanelSectionRow>

        <PanelSectionRow>
          <ButtonItem layout="below" disabled={busy} onClick={handleRefreshWishlist}>
            {busy ? "Working..." : "Refresh Wishlist"}
          </ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </div>
  );
};
