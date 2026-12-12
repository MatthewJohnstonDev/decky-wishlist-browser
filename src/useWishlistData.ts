import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "@decky/api";
import { DEFAULT_SETTINGS, type WishlistSettings, type WishlistResponse, type WishlistGame,
  type SteamFamilyLibrary, type SortMode } from "./types";
import { detectCountryCode, detectCurrentSteamId, fetchSteamFamilyLibrary,
  readClientFamilyLibrary, readClientWishlistAppIds } from "./steamClient";
import { applyWishlistResponseToCache, getWishlistRequestKey, uiStateCache, WISHLIST_CACHE_TTL_MS } from "./uiStateCache";

export function useWishlistData() {
  const [settings, setSettings] = useState<WishlistSettings>(
    () => uiStateCache.settings ?? DEFAULT_SETTINGS
  );
  const [games, setGames] = useState<WishlistGame[]>(() => uiStateCache.games);
  const [loading, setLoading] = useState(() => uiStateCache.games.length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [metadataReady, setMetadataReady] = useState(false);
  const [country, setCountry] = useState(() => uiStateCache.country);
  const [itadConfigured, setItadConfigured] = useState(() => uiStateCache.itadConfigured);
  const [itadError, setItadError] = useState<string | null>(() => uiStateCache.itadError);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>(() => uiStateCache.sortMode);
  const [familyLibrary, setFamilyLibrary] = useState<SteamFamilyLibrary>(
    () => uiStateCache.familyLibrary ?? readClientFamilyLibrary()
  );
  const familyEnrichedAppIdsRef = useRef<Set<number>>(new Set());
  const loadGenRef = useRef(0);
  const [nowEpochSec, setNowEpochSec] = useState<number>(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNowEpochSec(Date.now() / 1000), 60_000);
    return () => clearInterval(timer);
  }, []);

  const loadWishlist = useCallback(async (forceRefresh: boolean = false) => {
    const gen = ++loadGenRef.current;
    const steamId = detectCurrentSteamId();
    if (forceRefresh) {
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
        uiStateCache.familyLibrary = fetchedFamily;
        setFamilyLibrary((prev) => {
          if (
            prev.inFamily === fetchedFamily.inFamily &&
            prev.familyGroupId === fetchedFamily.familyGroupId &&
            prev.familyName === fetchedFamily.familyName &&
            prev.copiesByAppId === fetchedFamily.copiesByAppId
          ) {
            return prev;
          }
          return fetchedFamily;
        });
      })
      .catch(() => {
        // Non-fatal family library fetch error
      });

    try {
      const [savedSettings, detectedCountry] = await Promise.all([
        call<[], WishlistSettings>("get_settings").catch(() => null),
        detectCountryCode(),
      ]);
      if (gen !== loadGenRef.current || steamId !== detectCurrentSteamId()) return;

      const loadedSettings = savedSettings ?? DEFAULT_SETTINGS;
      uiStateCache.settings = loadedSettings;
      setSettings(loadedSettings);
      if (!forceRefresh && !uiStateCache.sortCustomized) {
        const nextDefaultSort = loadedSettings.defaultSort || "discount";
        uiStateCache.sortMode = nextDefaultSort;
        setSortMode(nextDefaultSort);
      }

      const clientIds = readClientWishlistAppIds();
      const requestKey = savedSettings
        ? getWishlistRequestKey(savedSettings, steamId, detectedCountry, clientIds)
        : null;
      if (
        !forceRefresh &&
        requestKey !== null &&
        requestKey === uiStateCache.requestKey &&
        uiStateCache.games.length > 0 &&
        Date.now() - uiStateCache.fetchedAt < WISHLIST_CACHE_TTL_MS
      ) {
        setGames((prev) => (prev === uiStateCache.games ? prev : uiStateCache.games));
        setCountry(uiStateCache.country);
        setItadConfigured(uiStateCache.itadConfigured);
        setItadError(uiStateCache.itadError);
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
        !forceRefresh &&
        requestKey !== null &&
        uiStateCache.pendingWishlistPrefetch?.requestKey === requestKey
      ) {
        resp = await uiStateCache.pendingWishlistPrefetch.promise;
      } else {
        const promise = call<[string, string, number[], boolean], WishlistResponse>(
          "get_wishlist",
          steamId,
          detectedCountry,
          clientIds,
          forceRefresh
        );
        if (!forceRefresh && requestKey !== null) {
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

      applyWishlistResponseToCache(resp, requestKey, detectedCountry);

      setCountry(uiStateCache.country);
      setItadConfigured(uiStateCache.itadConfigured);
      setItadError(uiStateCache.itadError);

      if (resp.status === "ok") {
        setNowEpochSec(Date.now() / 1000);
        setGames(uiStateCache.games);
        setStatusMessage(null);
      } else {
        setGames([]);
        setStatusMessage(resp.message || "Could not load wishlist.");
      }
    } catch (err) {
      if (gen !== loadGenRef.current || steamId !== detectCurrentSteamId()) return;
      setGames([]);
      setStatusMessage(`Failed to load wishlist: ${String(err)}`);
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
        setRefreshing(false);
        setMetadataReady(true);
      }
    }
  }, []);

  useEffect(() => {
    loadWishlist(false);
    return () => {
      loadGenRef.current += 1;
    };
  }, [loadWishlist]);

  return { settings, setSettings, games, setGames, loading, refreshing, metadataReady, country, itadConfigured,
    itadError, statusMessage, sortMode, setSortMode, familyLibrary, setFamilyLibrary, familyEnrichedAppIdsRef,
    loadGenRef, nowEpochSec, loadWishlist };
}
