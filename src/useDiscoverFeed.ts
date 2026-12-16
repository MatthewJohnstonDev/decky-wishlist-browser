import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call } from "@decky/api";
import { clearSteamClientCaches, createClientExclusionChecker, fetchSteamIgnoredAppIds,
  readClientExcludedAppIds } from "./steamClient";
import type { HotDealsResponse, HotDealsSortMode, SteamFamilyLibrary, WishlistSettings } from "./types";
import { applyDiscoverPage, getFeedGeneration, useCachedField, uiStateCache } from "./uiStateCache";

const HOT_DEALS_PAGE_LIMIT = 100;
export const DISCOVER_FEEDS: { data: HotDealsSortMode; label: string }[] = [
  { data: "for_you", label: "For You" },
  { data: "trending", label: "Trending" },
  { data: "popular", label: "Popular" },
  { data: "hot", label: "Hottest Deals" },
  { data: "waitlisted", label: "Most Wishlisted" },
  { data: "ending_soon", label: "Ending Soon" },
  { data: "bundles", label: "Bundles" },
];

function feedRequest(mode: HotDealsSortMode) {
  const feed = mode === "popular" ? "steam_popular" :
    mode === "for_you" || mode === "ending_soon" ? "hot" : mode;
  return { feed, pageSize: mode === "for_you" ? 200 : HOT_DEALS_PAGE_LIMIT };
}

function hasFreshDeals(requestKey: string): boolean {
  return uiStateCache.hotDealsRequestKey === requestKey &&
    uiStateCache.hotDealsItems.length > 0 &&
    Date.now() - uiStateCache.hotDealsFetchedAt < 5 * 60 * 1000;
}

export function useDiscoverFeed({
  wishlistAppIds, familyLibrary, sortMode, country, settings, includeFamilyGames, refreshNonce, detailsOpen,
}: {
  wishlistAppIds: number[]; familyLibrary: SteamFamilyLibrary; sortMode: HotDealsSortMode;
  country: string; settings: WishlistSettings; includeFamilyGames: boolean; refreshNonce: number; detailsOpen: boolean;
}) {
  const [items, setItems] = useCachedField("hotDealsItems");
  const [nextOffset] = useCachedField("hotDealsNextOffset");
  const [hasMore] = useCachedField("hotDealsHasMore");
  const [excludedCount, setExcludedCount] = useCachedField("hotDealsExcludedCount");
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [needsItadKey, setNeedsItadKey] = useState<boolean>(false);
  const pendingLoadMoreRef = useRef<{
    prevCount: number;
    savedScrollTop: number;
  } | null>(null);
  const datasetRef = useRef(0);
  const fetchGenRef = useRef(0);
  const prevRefreshNonceRef = useRef(refreshNonce);

  useEffect(() => () => {
    fetchGenRef.current += 1;
  }, []);

  const familyAppIds = useMemo(
    () =>
      Object.keys(familyLibrary.copiesByAppId)
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0),
    [familyLibrary.copiesByAppId]
  );

  // Expiry is not an ITAD feed. Sort the loaded Hottest Deals locally.
  const { feed, pageSize } = feedRequest(sortMode);
  const requestKey = useMemo(
    () =>
      JSON.stringify([
        country,
        feed, pageSize,
        includeFamilyGames,
        settings.itadApiKey ? "key" : "nokey",
        [...settings.itadShops].sort((a, b) => a - b),
        settings.itadDrmFilter,
      ]),
    [
      country,
      feed, pageSize,
      includeFamilyGames,
      settings.itadApiKey,
      settings.itadShops,
      settings.itadDrmFilter,
    ]
  );

  // Don't consume the one-time scroll restoration on cards about to be replaced.
  const [loading, setLoading] = useState(() => !hasFreshDeals(requestKey));

  // Previews are first pages only. Recheck current exclusions when consuming one.
  const requestPage = useCallback((mode: HotDealsSortMode, ids: number[], offset: number,
    force: boolean, preview = false) => {
    const page = feedRequest(mode);
    const key = JSON.stringify([country, page.feed, page.pageSize, includeFamilyGames,
      !!settings.itadApiKey, settings.itadShops, settings.itadDrmFilter]);
    const previews = uiStateCache.previews;
    if (!offset) {
      const cached = previews.get(key);
      if (!preview) previews.delete(key);
      if (!force && cached && Date.now() - cached.at < 300000) return cached.request;
    }
    const request = call<[string, number[], string, number, number, boolean], HotDealsResponse>(
      "get_hot_deals", country, ids, page.feed, offset, page.pageSize, force);
    if (preview) {
      if (previews.size >= DISCOVER_FEEDS.length) previews.delete(previews.keys().next().value!);
      previews.set(key, { at: Date.now(), request });
      const discard = () => { if (previews.get(key)?.request === request) previews.delete(key); };
      void request.then(result => { if (result.status !== "ok") discard(); }, discard);
    }
    return request;
  }, [country, settings.itadApiKey, settings.itadShops, settings.itadDrmFilter, includeFamilyGames]);

  const exclusions = useCallback(async (force: boolean) => {
    if (force) {
      clearSteamClientCaches?.();
      uiStateCache.discoverySourcesCache.clear();
    }
    const ignored = await fetchSteamIgnoredAppIds(force).catch(() => []);
    return new Set([...readClientExcludedAppIds(wishlistAppIds, { includeFamilyGames, familyAppIds }), ...ignored]);
  }, [wishlistAppIds, includeFamilyGames, familyAppIds]);

  useEffect(() => {
    if (loading || loadingMore || detailsOpen || statusMessage && !needsItadKey) return;
    let cancelled = false;
    const warm = async () => {
      const ids = [...await exclusions(false)];
      const index = DISCOVER_FEEDS.findIndex(f => f.data === sortMode);
      for (const step of [1, -1]) {
        if (cancelled) return;
        const next = DISCOVER_FEEDS[(index + step + DISCOVER_FEEDS.length) % DISCOVER_FEEDS.length].data;
        if (next === "bundles") continue;
        if (!settings.itadApiKey && next !== "popular" && next !== "trending") continue;
        const view = uiStateCache.discoverViews[next];
        if (view && Date.now() - view.hotDealsFetchedAt < 300000) continue;
        await requestPage(next, ids, 0, false, true);
      }
    };
    const timer = window.setTimeout(() => { void warm().catch(() => {}); }, 1500);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [loading, loadingMore, detailsOpen, statusMessage, needsItadKey, exclusions, requestPage, sortMode, settings.itadApiKey]);

  const fetchDealsPage = useCallback(
    async (opts: { offset: number; append: boolean; forceRefresh: boolean }) => {
      const gen = ++fetchGenRef.current;
      const feedGeneration = getFeedGeneration();
      const stale = () => gen !== fetchGenRef.current || feedGeneration !== getFeedGeneration();
      if (opts.append) {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setLoading(true);
        setStatusMessage(null);
        setLoadMoreError(null);
        setNeedsItadKey(false);
        datasetRef.current += 1;
      }

      try {
        const excludedSet = await exclusions(opts.forceRefresh);
        if (stale()) return;
        const resp = await requestPage(sortMode, [...excludedSet], opts.offset, opts.forceRefresh);
        if (stale()) return;

        if (resp.status === "no_itad_key") {
          setNeedsItadKey(true);
          setStatusMessage(
            resp.message ||
              "Add a free IsThereAnyDeal API key in Settings → Services & data, or choose Trending or Popular without a key."
          );
          if (!opts.append) {
            setItems([]);
            uiStateCache.hotDealsRequestKey = null;
          }
          return;
        }

        if (resp.status !== "ok") {
          const message = resp.message || resp.itadError || "Could not load Discover.";
          if (opts.append) {
            pendingLoadMoreRef.current = null;
            setLoadMoreError(message);
          } else {
            setStatusMessage(message);
            setItems([]);
          }
          return;
        }

        let extraClientExcluded = 0;
        const isExcluded = createClientExclusionChecker(excludedSet, { includeFamilyGames });
        const cleanPage = (resp.items || []).filter((g) => {
          if (isExcluded(g.appId)) {
            extraClientExcluded += 1;
            return false;
          }
          return true;
        });

        const totalExcludedForPage = (resp.excludedCount || 0) + extraClientExcluded;
        applyDiscoverPage(cleanPage, totalExcludedForPage, resp, requestKey, opts.append);
        setStatusMessage(null);
        setLoadMoreError(null);
      } catch (err) {
        if (stale()) return;
        if (opts.append) {
          pendingLoadMoreRef.current = null;
          setLoadMoreError(`Failed to load more games: ${String(err)}`);
        } else {
          setStatusMessage(`Failed to load Discover: ${String(err)}`);
        }
      } finally {
        if (!stale()) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [sortMode, requestPage, exclusions, includeFamilyGames, requestKey, setItems]
  );

  useEffect(() => {
    const force = prevRefreshNonceRef.current !== refreshNonce;
    prevRefreshNonceRef.current = refreshNonce;

    if (!force && hasFreshDeals(requestKey)) {
      setLoading(false);
      return;
    }

    fetchDealsPage({ offset: 0, append: false, forceRefresh: force });
  }, [fetchDealsPage, requestKey, refreshNonce]);

  return {
    items, setItems, nextOffset, hasMore, excludedCount, setExcludedCount, loading, loadingMore,
    statusMessage, loadMoreError, needsItadKey, pendingLoadMoreRef, datasetRef, requestKey, fetchDealsPage,
  };
}
