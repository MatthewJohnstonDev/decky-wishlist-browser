import { requestWishlist } from "./wishlistRequest";
import { getSession, useSessionField } from "./browserSession";
import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "@decky/api";
import { type WishlistSettings, type WishlistResponse, type WishlistGame,
  type SteamFamilyLibrary } from "./types";
import { clearSteamClientCaches, detectCountryCode, detectCurrentSteamId, fetchSteamFamilyLibrary,
  readClientFamilyLibrary, readClientWishlistAppIds, withoutPurchasedGames } from "./steamClient";
import { subscribeToSteamResume } from "./steamModules";
import { wishlistRefreshFailed, applyWishlistResponseToCache, getWishlistRequestKey, subscribeHotDealsItems, useCachedField, uiStateCache, WISHLIST_CACHE_TTL_MS } from "./uiStateCache";
import { offerExpiry } from "./utils";

const DAY_SEC = 86400;
const RELEASE_AGE_THRESHOLDS_SEC = [30 * DAY_SEC, 90 * DAY_SEC, 365 * DAY_SEC];

export function computeNextClockBoundary(games: WishlistGame[], extra: WishlistGame[], nowSec: number): number {
  const midnight = new Date(nowSec * 1000);
  midnight.setHours(24, 0, 0, 0);
  let next = midnight.getTime() / 1000;
  const consider = (t: number | null | undefined) => {
    if (typeof t === "number" && Number.isFinite(t) && t > nowSec && t < next) {
      next = t;
    }
  };
  for (const list of [games, extra]) {
    for (let i = 0; i < list.length; i += 1) {
      const g = list[i];
      if (g.discountPct > 0 && g.discountEndDate && g.discountEndDate > nowSec) {
        consider(g.discountEndDate);
        consider(g.discountEndDate - DAY_SEC);
      }
      const itadExp = offerExpiry(g.itad?.current?.expiry);
      if (itadExp && itadExp > nowSec) {
        consider(itadExp);
        consider(itadExp - DAY_SEC);
      }
      if (typeof g.releaseDate === "number" && Number.isFinite(g.releaseDate) && g.releaseDate > 0) {
        consider(g.releaseDate);
        for (let j = 0; j < RELEASE_AGE_THRESHOLDS_SEC.length; j += 1) {
          consider(g.releaseDate + RELEASE_AGE_THRESHOLDS_SEC[j]);
        }
      }
    }
  }
  return next;
}

function sameCopiesMap(a: Record<number, number>, b: Record<number, number>): boolean {
  if (a === b) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const k = Number(keysA[i]);
    if (a[k] !== b[k]) return false;
  }
  return true;
}

export function useWishlistData(paused: boolean = false) {
  const [settings, setSettings] = useSessionField("settings");
  const [games, setGames] = useCachedField("games");
  const [loading, setLoading] = useState(() => uiStateCache.games.length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [metadataReady, setMetadataReady] = useState(false);
  const [country] = useCachedField("country");
  const [itadConfigured] = useCachedField("itadConfigured");
  const [itadError] = useCachedField("itadError");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sortMode, setSortMode] = useSessionField("sortMode");
  const [cachedFamily, setCachedFamily] = useCachedField("familyLibrary");
  const [initialFamily] = useState(() => cachedFamily ?? readClientFamilyLibrary());
  const familyLibrary = cachedFamily ?? initialFamily;
  const setFamilyLibrary = useCallback((change: (previous: SteamFamilyLibrary) => SteamFamilyLibrary) => {
    setCachedFamily(previous => change(previous ?? initialFamily));
  }, [initialFamily, setCachedFamily]);
  const familyEnrichedAppIdsRef = useRef<Set<number>>(new Set());
  const loadGenRef = useRef(0);
  const [nowEpochSec, setNowEpochSec] = useState<number>(() => Date.now() / 1000);
  const wasPausedRef = useRef(paused);
  useEffect(() => {
    if (paused) return;
    return subscribeToSteamResume(() => setNowEpochSec(Date.now() / 1000));
  }, [paused]);
  useEffect(() => {
    if (paused) {
      wasPausedRef.current = true;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      const now = Date.now() / 1000;
      const nextBoundary = computeNextClockBoundary(games, uiStateCache.hotDealsItems, nowEpochSec);
      const resumed = wasPausedRef.current;
      wasPausedRef.current = false;
      if (now > nextBoundary || (resumed && Math.abs(now - nowEpochSec) >= 60)) {
        setNowEpochSec(now);
        return;
      }
      const remainingMs = Math.ceil((nextBoundary - now) * 1000) + 250;
      const delayMs = Math.max(1000, Math.min(60 * 60 * 1000, remainingMs));
      timer = setTimeout(() => setNowEpochSec(Date.now() / 1000), delayMs);
    };
    schedule();
    const unsubscribe = subscribeHotDealsItems(schedule);
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [paused, games, nowEpochSec]);

  const loadWishlist = useCallback(async (forceRefresh: boolean = false) => {
    const gen = ++loadGenRef.current;
    const steamId = detectCurrentSteamId();
    if (forceRefresh) {
      clearSteamClientCaches?.();
      setRefreshing(true);
      familyEnrichedAppIdsRef.current.clear();
    } else if (uiStateCache.games.length === 0) {
      setLoading(true);
    }
    setStatusMessage(null);

    // Fetch Steam Family library in parallel without blocking wishlist display
    fetchSteamFamilyLibrary(forceRefresh)
      .then((fetchedFamily) => {
        if (gen !== loadGenRef.current || steamId !== detectCurrentSteamId()) return;
        setFamilyLibrary((prev) => {
          if (
            prev.inFamily === fetchedFamily.inFamily &&
            prev.familyGroupId === fetchedFamily.familyGroupId &&
            prev.familyName === fetchedFamily.familyName &&
            sameCopiesMap(prev.copiesByAppId, fetchedFamily.copiesByAppId)
          ) {
            return prev;
          }
          return fetchedFamily;
        });
      })
      .catch(() => {
        // Non-fatal family library fetch error
      });

    let requestKey: string | null = null;
    try {
      const previousSettings = getSession().settings;
      const [savedSettings, detectedCountry] = await Promise.all([
        call<[], WishlistSettings>("get_settings").catch(() => null),
        detectCountryCode(),
      ]);
      if (gen !== loadGenRef.current || steamId !== detectCurrentSteamId()) return;

      // A modal save may have completed while Steam was resolving the country.
      const current = getSession().settings;
      const loadedSettings = current === previousSettings && savedSettings ? savedSettings : current;
      setSettings(loadedSettings);
      if (!forceRefresh && !getSession().sortCustomized) {
        const nextDefaultSort = loadedSettings.defaultSort || "discount";
        setSortMode(nextDefaultSort);
      }

      const clientIds = readClientWishlistAppIds();
      requestKey = getWishlistRequestKey(loadedSettings, steamId, detectedCountry, clientIds);
      if (
        !forceRefresh &&
        savedSettings && !uiStateCache.refreshFailed &&
        requestKey === uiStateCache.requestKey &&
        uiStateCache.games.length > 0 &&
        Date.now() - uiStateCache.fetchedAt < WISHLIST_CACHE_TTL_MS
      ) {
        if (steamId && (!loadedSettings.steamIdOverride || loadedSettings.steamIdOverride === steamId)) {
          setGames(games => withoutPurchasedGames(games, steamId));
        }
        return;
      }

      if (forceRefresh) {
        uiStateCache.pendingWishlistPrefetch = null;
      }

      if (!forceRefresh && uiStateCache.games.length === 0) {
        setLoading(true);
      }

      let resp: WishlistResponse;
      if (
        !forceRefresh && savedSettings &&
        uiStateCache.pendingWishlistPrefetch?.requestKey === requestKey
      ) {
        resp = await uiStateCache.pendingWishlistPrefetch.promise;
      } else {
        const promise = requestWishlist(steamId, detectedCountry, clientIds, forceRefresh);
        if (!forceRefresh && savedSettings) {
          uiStateCache.pendingWishlistPrefetch = { requestKey, promise };
        }
        try {
          resp = await promise;
        } finally {
          if (uiStateCache.pendingWishlistPrefetch?.promise === promise) {
            uiStateCache.pendingWishlistPrefetch = null;
          }
        }
      }

      if (gen !== loadGenRef.current || steamId !== detectCurrentSteamId()) return;

      applyWishlistResponseToCache(resp, savedSettings || resp.status === "error" ? requestKey : null, detectedCountry);

      if (resp.status === "ok") {
        setNowEpochSec(Date.now() / 1000);
        setStatusMessage(null);
      } else {
        setStatusMessage(resp.message || "Could not load wishlist.");
      }
    } catch {
      if (gen !== loadGenRef.current || steamId !== detectCurrentSteamId()) return;
      wishlistRefreshFailed(requestKey);
      setStatusMessage("Failed to load wishlist. Check your connection and retry.");
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
        setRefreshing(false);
        setMetadataReady(true);
      }
    }
  }, [setGames, setSettings, setSortMode, setFamilyLibrary]);

  const [pricingRevision] = useSessionField("pricingRevision");
  const previousRevision = useRef(pricingRevision);
  useEffect(() => {
    const changed = previousRevision.current !== pricingRevision;
    previousRevision.current = pricingRevision;
    loadWishlist(changed);
    return () => {
      loadGenRef.current += 1;
    };
  }, [loadWishlist, pricingRevision]);

  return { settings, games, setGames, loading, refreshing, metadataReady, country, itadConfigured,
    itadError, statusMessage, sortMode, setSortMode, familyLibrary, setFamilyLibrary, familyEnrichedAppIdsRef,
    loadGenRef, nowEpochSec, loadWishlist };
}
