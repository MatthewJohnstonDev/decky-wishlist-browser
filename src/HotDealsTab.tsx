import type { HeroicIndex } from "./heroic";
import { collectAppStoreOverviews, getAppStoreObject } from "./steamFamily";
import { type TasteGame, type Feedback, type Recommender, createRecommender, playtimeWeights, recommend, titleKey, uniqueEditions } from "./discovery";
import { focusGamepadElement } from "./gamepadFocus";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  DialogButton,
  Focusable,
  NavEntryPositionPreferences,
  showModal,
  Spinner,
} from "@decky/ui";
import { useBatchQueue, useCardMetadata, useMetadataUpdates } from "./metadata";
import { GameCard } from "./GameCard";
import { IgnoreReasonModal } from "./IgnoreReasonModal";
import {
  addAppToSteamWishlist,
  clearSteamClientCaches,
  createClientExclusionChecker,
  fetchSteamIgnoredAppIds,
  fetchSteamUserGameInterestState,
  ignoreAppInSteamClient,
  detectCurrentSteamId, libraryTitles,
  openSteamStorePage,
  readClientExcludedAppIds,
  type SteamIgnoreReason,
} from "./steamClient";
import {
  DEFAULT_VIEW,
  type DiscoverDetails, type DiscoverOrder,
  type HltbDisplayMode,
  type HotDealsResponse,
  type HotDealsSortMode,
  type SteamFamilyLibrary,
  type WishlistFilters,
  type WishlistGame,
  type WishlistSettings,
} from "./types";
import { notifyHotDealsItemsChanged, uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  computeLoadMoreScrollTop,
  filterHotDeals,
  sortEndingSoon, sortGames, computeDealMetrics, withFamilyCopies,
} from "./utils";

const HOT_DEALS_PAGE_LIMIT = 100;
const EMPTY_WISHLIST: WishlistGame[] = [];
const EMPTY_PLAYED: (TasteGame & { played: number })[] = [];
const HOT_DEALS_RENDER_STEP = 30;
const INTEREST_BATCH_SIZE = 12;

export const DISCOVER_FEEDS: { data: HotDealsSortMode; label: string }[] = [
  { data: "for_you", label: "For You" },
  { data: "trending", label: "Trending" },
  { data: "popular", label: "Popular" },
  { data: "hot", label: "Hottest Deals" },
  { data: "waitlisted", label: "Most Wishlisted" },
  { data: "ending_soon", label: "Ending Soon" },
  { data: "bundles", label: "Bundles" },
];

export const DISCOVER_ORDERS: { data: DiscoverOrder; label: string }[] = [
  { data: "default", label: "Sort: Default" },
  { data: "price_asc", label: "Sort: Price (Low → High)" },
  { data: "price_desc", label: "Sort: Price (High → Low)" },
  { data: "discount", label: "Sort: Discount" },
  { data: "reviews", label: "Sort: Steam Reviews" },
  { data: "release_date", label: "Sort: Newest Releases" },
  { data: "metacritic", label: "Sort: Metacritic" },
  { data: "hltb_asc", label: "Sort: Shortest (HLTB)" },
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

export function selectDiscoverFeedGames(
  items: WishlistGame[],
  filters: WishlistFilters,
  nowEpochSec: number,
  options: {
    sortMode: HotDealsSortMode;
    personal: boolean;
    sources: (TasteGame & { priority?: number; played?: number; direction?: 1 | -1 })[];
    hidden?: string[];
    feedback?: Feedback[];
    similar?: WishlistGame;
    heroicHideRecommendations?: boolean;
    recommender?: Recommender;
  }
): { orderedBase: WishlistGame[]; reasons: Map<number, string> } {
  const matches = filterHotDeals(items, filters, nowEpochSec);
  const reasons = new Map<number, string>();
  if (options.personal) {
    const dismissed = new Set(options.hidden);
    const eligible = matches.filter(
      (g) =>
        !dismissed.has(titleKey(g.name)) &&
        (!options.heroicHideRecommendations ||
          filters.externalFilter === "only" ||
          !g.ownedOn?.length)
    );
    const ranked = options.recommender
      ? options.recommender.rank(eligible)
      : recommend(
          eligible,
          options.sources,
          options.similar ? undefined : options.feedback
        );
    for (const { game, source, shared } of ranked) {
      reasons.set(
        game.appId,
        shared.slice(0, 2).join(" · ") +
          (source.played ? " · Played " : source.direction ? " · Liked " : " · Like ") +
          source.name
      );
    }
    return { orderedBase: ranked.map((r) => r.game), reasons };
  }
  const games =
    options.sortMode === "ending_soon"
      ? sortEndingSoon(
          matches.filter((g) => (computeDealMetrics(g, nowEpochSec).expiry ?? 0) > nowEpochSec),
          nowEpochSec
        )
      : matches;
  for (const g of games) {
    if (g.rankGain) {
      reasons.set(
        g.appId,
        "↑ " + g.rankGain + (g.rankGain === 1 ? " place" : " places") + " this week · #" + g.chartRank
      );
    }
    if (g.playersNow != null) {
      reasons.set(g.appId, g.playersNow.toLocaleString() + " playing now · #" + g.chartRank);
    }
  }
  return { orderedBase: games, reasons };
}

export interface HotDealsSummary {
  visibleCount: number;
  loadedCount: number;
  excludedCount: number;
  mcLoadedCount: number;
  checkingPlaytimes: boolean;
  checkingRatings: boolean;
  loading: boolean;
  needsItadKey: boolean;
}

interface HotDealsTabProps {
  readOnly?: boolean;
  detailsOpen?: boolean;
  restoreCardFocus?: boolean;
  wishlist?: WishlistGame[];
  playtimeAccount?: string;
  feedback?: Feedback[];
  onRate?: (game: WishlistGame, direction: 1 | -1 | 0) => Promise<boolean>;
  hidden?: string[];
  onDismiss?: (game: WishlistGame) => Promise<boolean>;
  similar?: WishlistGame;
  onSimilar?: (game: WishlistGame) => void;
  clearSimilar?: () => void;
  wishlistAppIds: number[];
  heroic?: HeroicIndex;
  familyLibrary: SteamFamilyLibrary;
  country: string;
  settings: WishlistSettings;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  refreshNonce: number;
  sortMode: HotDealsSortMode;
  order?: DiscoverOrder;
  nowEpochSec: number;
  filters: WishlistFilters;
  includeFamilyGames: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  unexcludedItemsRef?: React.MutableRefObject<WishlistGame[]>;
  countGamesRef?: React.MutableRefObject<((draft: WishlistFilters, includeFamilyGames: boolean) => number) | null>;
  onSummaryChange?: (summary: HotDealsSummary) => void;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  detailsRef?: React.MutableRefObject<DiscoverDetails | null>;
  onOpenDetails: (game: WishlistGame) => void;
  onGameWishlisted: (game: WishlistGame) => void;
}

export const HotDealsTab: React.FC<HotDealsTabProps> = ({
  readOnly = false,
  detailsOpen = false,
  restoreCardFocus = true,
  wishlistAppIds,
  wishlist = EMPTY_WISHLIST, playtimeAccount, feedback, onRate, hidden, onDismiss, similar, onSimilar, clearSimilar,
  heroic, familyLibrary,
  country,
  settings,
  hltbDisplay,
  cardsPerRow,
  refreshNonce,
  sortMode, order = "default",
  nowEpochSec,
  filters,
  includeFamilyGames,
  hasActiveFilters,
  onResetFilters,
  unexcludedItemsRef,
  countGamesRef,
  onSummaryChange,
  scrollContainerRef,
  detailsRef,
  onOpenDetails,
  onGameWishlisted,
}) => {
  const [items, setItems] = useState<WishlistGame[]>(() => uiStateCache.hotDealsItems);
  const [nextOffset, setNextOffset] = useState<number>(() => uiStateCache.hotDealsNextOffset);
  const [hasMore, setHasMore] = useState<boolean>(() => uiStateCache.hotDealsHasMore);
  const [excludedCount, setExcludedCount] = useState<number>(
    () => uiStateCache.hotDealsExcludedCount
  );
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [needsItadKey, setNeedsItadKey] = useState<boolean>(false);
  const [displayLimit, setDisplayLimit] = useState<number>(
    () => uiStateCache.hotDealsDisplayLimit || HOT_DEALS_RENDER_STEP
  );

  const busyAppIdsRef = useRef<Set<number>>(new Set());
  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const initialScrollTopRef = useRef(restoreCardFocus ? uiStateCache.hotDealsScrollTop : 0);
  const initialLastAppIdRef = useRef(restoreCardFocus ? uiStateCache.hotDealsLastAppId : null);
  const pendingLoadMoreRef = useRef<{
    prevCount: number;
    savedScrollTop: number;
  } | null>(null);
  const pendingFocusAppIdRef = useRef<number | null>(null);
  const datasetRef = useRef(0);
  const fetchGenRef = useRef(0);
  const prevRefreshNonceRef = useRef(refreshNonce);

  useEffect(() => () => {
    fetchGenRef.current += 1;
  }, []);

  const wishlistIdSet = useMemo(() => new Set(wishlistAppIds), [wishlistAppIds]);
  const familyAppIds = useMemo(
    () =>
      Object.keys(familyLibrary.copiesByAppId)
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0),
    [familyLibrary.copiesByAppId]
  );

  // Expiry is not an ITAD feed. Sort the loaded Hottest Deals locally.
  const personal = sortMode === "for_you";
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

  const { mergeHltbUpdates, mergeMetacriticUpdates } = useMetadataUpdates(setItems);

  useEffect(() => {
    if (uiStateCache.hotDealsRequestKey === requestKey && !loading) {
      uiStateCache.hotDealsItems = items;
      notifyHotDealsItemsChanged?.();
    }
  }, [items, requestKey, loading]);

  const fetchDealsPage = useCallback(
    async (opts: { offset: number; append: boolean; forceRefresh: boolean }) => {
      const gen = ++fetchGenRef.current;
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
        if (gen !== fetchGenRef.current) return;
        const resp = await requestPage(sortMode, [...excludedSet], opts.offset, opts.forceRefresh);
        if (gen !== fetchGenRef.current) return;

        if (resp.status === "no_itad_key") {
          setNeedsItadKey(true);
          setStatusMessage(
            resp.message ||
              "Add a free IsThereAnyDeal API key in Quick Access Menu → Wishlist Browser → Settings for this feed, or choose Trending or Popular without a key."
          );
          if (!opts.append) {
            setItems([]);
            uiStateCache.hotDealsItems = [];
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
        if (opts.append) {
          setItems((prev) => {
            const seen = new Set(prev.map((g) => g.appId));
            const merged = [...prev, ...cleanPage.filter((g) => !seen.has(g.appId))];
            uiStateCache.hotDealsItems = merged;
            return merged;
          });
          setExcludedCount((prev) => {
            const next = prev + totalExcludedForPage;
            uiStateCache.hotDealsExcludedCount = next;
            return next;
          });
        } else {
          setItems(cleanPage);
          uiStateCache.hotDealsItems = cleanPage;
          setExcludedCount(totalExcludedForPage);
          uiStateCache.hotDealsExcludedCount = totalExcludedForPage;
        }

        setNextOffset(resp.nextOffset);
        setHasMore(Boolean(resp.hasMore));
        uiStateCache.hotDealsNextOffset = resp.nextOffset;
        uiStateCache.hotDealsHasMore = Boolean(resp.hasMore);
        uiStateCache.hotDealsFetchedAt = Date.now();
        uiStateCache.hotDealsRequestKey = requestKey;
        setStatusMessage(null);
        setLoadMoreError(null);
      } catch (err) {
        if (gen !== fetchGenRef.current) return;
        if (opts.append) {
          pendingLoadMoreRef.current = null;
          setLoadMoreError(`Failed to load more games: ${String(err)}`);
        } else {
          setStatusMessage(`Failed to load Discover: ${String(err)}`);
        }
      } finally {
        if (gen === fetchGenRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [sortMode, requestPage, exclusions, includeFamilyGames, requestKey]
  );

  useEffect(() => {
    const force = prevRefreshNonceRef.current !== refreshNonce;
    prevRefreshNonceRef.current = refreshNonce;

    if (!force && hasFreshDeals(requestKey)) {
      setItems(uiStateCache.hotDealsItems);
      setNextOffset(uiStateCache.hotDealsNextOffset);
      setHasMore(uiStateCache.hotDealsHasMore);
      setExcludedCount(uiStateCache.hotDealsExcludedCount);
      setLoading(false);
      return;
    }

    fetchDealsPage({ offset: 0, append: false, forceRefresh: force });
  }, [fetchDealsPage, requestKey, refreshNonce]);

  const prevLibraryKeysRef = useRef<{ sig: string; keys: string[] }>({ sig: "", keys: [] });
  const libraryKeys = useMemo(() => {
    const keys = libraryTitles(includeFamilyGames).map(titleKey);
    const sig = keys.join("\n");
    if (sig === prevLibraryKeysRef.current.sig) return prevLibraryKeysRef.current.keys;
    prevLibraryKeysRef.current = { sig, keys };
    return keys;
  }, [includeFamilyGames, familyLibrary, refreshNonce, loading]);
  const prevWishlistNamesRef = useRef<{ sig: string; keys: string[] }>({ sig: "", keys: [] });
  const wishlistTitleKeys = useMemo(() => {
    const sig = wishlist.map((g) => `${g.appId}:${g.name}`).join("\n");
    if (sig === prevWishlistNamesRef.current.sig) return prevWishlistNamesRef.current.keys;
    const keys = wishlist.map((g) => titleKey(g.name));
    prevWishlistNamesRef.current = { sig, keys };
    return keys;
  }, [wishlist]);
  const blockedTitles = useMemo(() => {
    const keys = new Set(libraryKeys);
    for (const key of wishlistTitleKeys) keys.add(key);
    return keys;
  }, [wishlistTitleKeys, libraryKeys]);

  const unexcludedItems = useMemo(() => {
    const isExcluded = createClientExclusionChecker(wishlistIdSet, { includeFamilyGames });
    const copiesMap = familyLibrary.copiesByAppId;
    const out: WishlistGame[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const game = heroic?.annotate(items[i]) ?? items[i];
      const copies = copiesMap[game.appId] ?? 0;
      if (!includeFamilyGames && copies > 0) continue;
      if (isExcluded(game.appId)) continue;
      const mergedCopies = copiesMap[game.appId] ?? game.familyCopies ?? 0;
      out.push(withFamilyCopies(game, mergedCopies));
    }
    return uniqueEditions(out, blockedTitles);
  }, [items, wishlistIdSet, includeFamilyGames, familyLibrary.copiesByAppId, blockedTitles, heroic]);

  const libraryAccount = personal && !similar && !needsItadKey && playtimeAccount &&
    playtimeAccount === detectCurrentSteamId() ? playtimeAccount : undefined;
  // Ignore previous results immediately, even before effects run or if the new request fails.
  const playtimeScope = useMemo(() => ({ libraryAccount, country, refreshNonce }),
    [libraryAccount, country, refreshNonce]);
  const [playtimeResult, setPlaytimeResult] = useState<{
    scope: typeof playtimeScope; items: typeof EMPTY_PLAYED;
  } | null>(null);
  const played = playtimeResult?.scope === playtimeScope ? playtimeResult.items : EMPTY_PLAYED;
  useEffect(() => {
    const { libraryAccount, country } = playtimeScope;
    if (!libraryAccount) return;
    let cancelled = false;
    const weights = playtimeWeights(collectAppStoreOverviews(getAppStoreObject()));
    if (weights.size) {
      const weightSig = [...weights.entries()].map(([id, w]) => `${id}:${w.toFixed(3)}`).join(",");
      const cacheKey = `${libraryAccount}|${country}|${weightSig}`;
      const cached = uiStateCache.discoverySourcesCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
        setPlaytimeResult({ scope: playtimeScope, items: cached.items });
        return;
      }
      void call<[number[], string], TasteGame[]>("get_discovery_sources", [...weights.keys()], country)
        .then(games => {
          if (!cancelled && libraryAccount === detectCurrentSteamId()) {
            const enriched = games.map(g => ({ ...g, played: weights.get(g.appId) ?? 0 }));
            if (uiStateCache.discoverySourcesCache.size >= 8) {
              uiStateCache.discoverySourcesCache.delete(uiStateCache.discoverySourcesCache.keys().next().value!);
            }
            uiStateCache.discoverySourcesCache.set(cacheKey, { at: Date.now(), items: enriched });
            setPlaytimeResult({ scope: playtimeScope, items: enriched });
          }
        }).catch(() => { /* Wishlist and feedback still work offline. */ });
    }
    return () => { cancelled = true; };
  }, [playtimeScope]);

  const prevWishlistSourcesRef = useRef<{ sig: string; list: WishlistGame[] }>({ sig: "", list: [] });
  const wishlistSources = useMemo(() => {
    const tagged = wishlist.filter(game => game.tags?.length);
    const sig = tagged.map(g => `${g.appId}:${g.name}:${g.priority}:${g.tags.join(",")}`).join("\n");
    if (sig === prevWishlistSourcesRef.current.sig) return prevWishlistSourcesRef.current.list;
    prevWishlistSourcesRef.current = { sig, list: tagged };
    return tagged;
  }, [wishlist]);

  const sources = useMemo(() => similar ? [similar] : [
    ...wishlistSources, ...played,
  ], [similar, wishlistSources, played]);
  const recommender = useMemo(
    () => (personal ? createRecommender(sources, similar ? undefined : feedback) : undefined),
    [personal, sources, similar, feedback]
  );
  const { orderedBase, reasons } = useMemo(
    () =>
      selectDiscoverFeedGames(unexcludedItems, filters, nowEpochSec, {
        sortMode,
        personal,
        sources,
        hidden,
        feedback,
        similar,
        heroicHideRecommendations: settings.heroicHideRecommendations,
        recommender,
      }),
    [unexcludedItems, filters, sortMode, nowEpochSec, personal, sources, hidden, feedback, similar, settings.heroicHideRecommendations, recommender]
  );

  const countDiscoverMatches = useCallback(
    (draft: WishlistFilters, draftIncludeFamily: boolean) => {
      const base =
        includeFamilyGames && !draftIncludeFamily
          ? unexcludedItems.filter((g) => (g.familyCopies ?? 0) === 0)
          : unexcludedItems;
      return selectDiscoverFeedGames(base, draft, nowEpochSec, {
        sortMode,
        personal,
        sources,
        hidden,
        feedback,
        similar,
        heroicHideRecommendations: settings.heroicHideRecommendations,
        recommender,
      }).orderedBase.length;
    },
    [unexcludedItems, includeFamilyGames, nowEpochSec, sortMode, personal, sources, hidden, feedback, similar, settings.heroicHideRecommendations, recommender]
  );

  const visibleDeals = useMemo(
    () => (order === "default" ? orderedBase : sortGames([...orderedBase], order, nowEpochSec)),
    [orderedBase, order, nowEpochSec]
  );

  // Reset display pagination only when filters/sort/family toggle change after mount
  const prevViewKeyRef = useRef(JSON.stringify({ filters, sortMode, order, includeFamilyGames, seed: similar?.appId }));
  useEffect(() => {
    const nextKey = JSON.stringify({ filters, sortMode, order, includeFamilyGames, seed: similar?.appId });
    if (prevViewKeyRef.current !== nextKey) {
      prevViewKeyRef.current = nextKey;
      setDisplayLimit(HOT_DEALS_RENDER_STEP);
      uiStateCache.hotDealsDisplayLimit = HOT_DEALS_RENDER_STEP;
    }
  }, [filters, sortMode, order, includeFamilyGames, similar]);

  useEffect(() => {
    uiStateCache.hotDealsDisplayLimit = displayLimit;
  }, [displayLimit]);

  const displayedDeals = useMemo(
    () => visibleDeals.slice(0, displayLimit),
    [visibleDeals, displayLimit]
  );

  const rows = useMemo(
    () => chunkIntoRows(displayedDeals, cardsPerRow),
    [displayedDeals, cardsPerRow]
  );

  // Check every displayed card even when a batch excludes nothing. Pagination
  // extends this dataset, whereas a sort change or full refresh replaces it.
  useBatchQueue(
    datasetRef, loading || detailsOpen ? [] : displayedDeals, [], INTEREST_BATCH_SIZE,
    () => true,
    (batch) => Promise.all(batch.map(async ({ appId }) => ({
      appId,
      state: await fetchSteamUserGameInterestState(appId).catch(() => null),
    }))),
    (results) => {
      const excluded = new Set<number>();
      for (const { appId, state } of results) {
        if (!state) continue;
        const familyCopy = (familyLibrary.copiesByAppId[appId] ?? 0) > 0;
        if (state.owned || state.wishlist || state.ignored ||
            (state.temporarilyOwned && !(includeFamilyGames && familyCopy))) {
          excluded.add(appId);
        }
      }
      if (!excluded.size) return;
      setItems((prev) => {
        const next = prev.filter((g) => !excluded.has(g.appId));
        uiStateCache.hotDealsItems = next;
        return next;
      });
      setExcludedCount((prev) => {
        const next = prev + excluded.size;
        uiStateCache.hotDealsExcludedCount = next;
        return next;
      });
    }
  );

  const view = settings.cardView ?? DEFAULT_VIEW;
  const scanHltb = order === "hltb_asc" || filters.lengthFilter !== "any";
  const scanMc = order === "metacritic" || filters.minMetacritic > 0;
  const scanScope = useMemo(
    () => ({ requestKey, wishlistAppIds, includeFamilyGames }),
    [requestKey, wishlistAppIds, includeFamilyGames]
  );
  const { hltbRunning, mcRunning } = useCardMetadata({
    scope: scanScope,
    showMc: view.fields.includes("metacritic"),
    generation: datasetRef,
    enabled: !loading && !detailsOpen,
    visible: displayedDeals,
    nextRow: visibleDeals.slice(displayLimit, displayLimit + cardsPerRow),
    all: unexcludedItems,
    autoHltb: settings.autoFetchHltb && (hltbDisplay !== "off" || scanHltb),
    scanHltb,
    scanMc,
    mergeHltb: mergeHltbUpdates,
    mergeMc: mergeMetacriticUpdates,
  });
  const checkingPlaytimes = hltbRunning && scanHltb;
  const checkingRatings = mcRunning && scanMc;

  const mcLoadedCount = useMemo(
    () => (scanMc ? unexcludedItems.filter((g) => g.metacriticLoaded).length : 0),
    [scanMc, unexcludedItems]
  );

  useEffect(() => {
    if (unexcludedItemsRef) {
      unexcludedItemsRef.current = unexcludedItems;
    }
  }, [unexcludedItems, unexcludedItemsRef]);

  useEffect(() => {
    if (!countGamesRef) return;
    countGamesRef.current = countDiscoverMatches;
    return () => {
      if (countGamesRef.current === countDiscoverMatches) {
        countGamesRef.current = null;
      }
    };
  }, [countGamesRef, countDiscoverMatches]);

  // Publish loading before a scroll event from the new layout can reach the parent.
  useLayoutEffect(() => {
    onSummaryChange?.({
      visibleCount: visibleDeals.length,
      loadedCount: unexcludedItems.length,
      excludedCount,
      mcLoadedCount,
      checkingPlaytimes,
      checkingRatings,
      loading,
      needsItadKey,
    });
  }, [
    onSummaryChange,
    visibleDeals.length,
    unexcludedItems.length,
    excludedCount,
    mcLoadedCount,
    checkingPlaytimes,
    checkingRatings,
    loading,
    needsItadKey,
  ]);

  const didInitialRestoreRef = useRef(false);
  const hasVisibleDeals = visibleDeals.length > 0;

  // Restore card focus once per feed entry. Subsequent metadata updates must not reset scroll.
  useLayoutEffect(() => {
    if (didInitialRestoreRef.current || loading || !hasVisibleDeals) return;
    didInitialRestoreRef.current = true;
    const savedTop = initialScrollTopRef.current;
    const savedAppId = initialLastAppIdRef.current;
    const container = scrollContainerRef.current;
    if (savedTop <= 0 && savedAppId === null) {
      if (container && container.scrollTop !== 0) {
        container.scrollTop = 0;
      }
      return;
    }

    initialScrollTopRef.current = 0;
    initialLastAppIdRef.current = null;

    const restorePosition = () => {
      if (savedAppId !== null) {
        const cardEl = cardElementRefs.current.get(savedAppId) ?? null;
        const navHandle = cardNavRefs.current.get(savedAppId) ?? null;
        if (cardEl || navHandle) {
          focusGamepadElement(navHandle, cardEl);
        }
      }
      if (container && savedTop > 0) {
        container.scrollTop = savedTop;
        uiStateCache.hotDealsScrollTop = savedTop;
      }
    };

    restorePosition();

    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      restorePosition();
      frame2 = window.requestAnimationFrame(() => {
        restorePosition();
      });
    });
    const timer = window.setTimeout(() => {
      if (container && savedTop > 0 && Math.abs(container.scrollTop - savedTop) > 16) {
        restorePosition();
      }
    }, 90);

    return () => {
      window.cancelAnimationFrame(frame1);
      if (frame2) window.cancelAnimationFrame(frame2);
      window.clearTimeout(timer);
    };
  }, [loading, hasVisibleDeals, scrollContainerRef]);

  // Keep focus on the next remaining card after quick-wishlisting or quick-ignoring a card.
  useLayoutEffect(() => {
    const nextAppId = pendingFocusAppIdRef.current;
    if (nextAppId === null) return;
    pendingFocusAppIdRef.current = null;

    const frame = window.requestAnimationFrame(() => {
      const cardEl = cardElementRefs.current.get(nextAppId) ?? null;
      const navHandle = cardNavRefs.current.get(nextAppId) ?? null;
      if (cardEl || navHandle) {
        focusGamepadElement(navHandle, cardEl);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [displayedDeals]);

  // Preserve viewport and focus the first newly appended card after Load More Games.
  useLayoutEffect(() => {
    const pending = pendingLoadMoreRef.current;
    if (!pending) return;
    if (displayedDeals.length <= pending.prevCount) return;

    pendingLoadMoreRef.current = null;
    const container = scrollContainerRef.current;
    const targetAppId = displayedDeals[pending.prevCount]?.appId ?? null;

    const getDesiredScrollTop = (cardEl: HTMLDivElement | null): number => {
      if (!container || !cardEl) return pending.savedScrollTop;
      const containerRect = container.getBoundingClientRect();
      const cardRect = cardEl.getBoundingClientRect();
      const cardTop = cardRect.top - containerRect.top + container.scrollTop;
      const cardBottom = cardTop + cardRect.height;
      return computeLoadMoreScrollTop(
        pending.savedScrollTop,
        container.clientHeight,
        cardTop,
        cardBottom
      );
    };

    const isCardFocused = (cardEl: HTMLDivElement | null): boolean =>
      Boolean(
        cardEl &&
          (cardEl.classList.contains("gpfocus") ||
            cardEl.classList.contains("dwb-focused") ||
            cardEl.ownerDocument?.activeElement === cardEl)
      );

    const alignToFirstNewCard = () => {
      const cardEl = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
      const navHandle = targetAppId !== null ? cardNavRefs.current.get(targetAppId) ?? null : null;
      if (container) container.scrollTop = pending.savedScrollTop;
      if (cardEl || navHandle) focusGamepadElement(navHandle, cardEl);
      if (container) {
        const nextTop = getDesiredScrollTop(cardEl);
        container.scrollTop = nextTop;
        uiStateCache.hotDealsScrollTop = nextTop;
      }
    };

    alignToFirstNewCard();

    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      const el = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
      const desired = getDesiredScrollTop(el);
      if (!isCardFocused(el) || (container && Math.abs(container.scrollTop - desired) > 8)) {
        alignToFirstNewCard();
      }
      frame2 = window.requestAnimationFrame(() => {
        const el2 = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
        const desired2 = getDesiredScrollTop(el2);
        if (!isCardFocused(el2) || (container && Math.abs(container.scrollTop - desired2) > 8)) {
          alignToFirstNewCard();
        }
      });
    });

    return () => {
      window.cancelAnimationFrame(frame1);
      if (frame2) window.cancelAnimationFrame(frame2);
    };
  }, [displayedDeals, scrollContainerRef]);

  const displayedDealsRef = useRef(displayedDeals);
  displayedDealsRef.current = displayedDeals;

  const focusNeighbor = useCallback((appId: number) => {
    const current = displayedDealsRef.current;
    const idx = current.findIndex((g) => g.appId === appId);
    if (idx >= 0) {
      const nextNeighbor = current[idx + 1] ?? current[idx - 1] ?? null;
      pendingFocusAppIdRef.current = nextNeighbor ? nextNeighbor.appId : null;
      uiStateCache.hotDealsLastAppId = nextNeighbor ? nextNeighbor.appId : null;
    }
  }, []);

  const dismiss = useCallback(async (game: WishlistGame) => {
    focusNeighbor(game.appId);
    if (!await onDismiss?.(game)) pendingFocusAppIdRef.current = null;
  }, [onDismiss, focusNeighbor]);

  const removeCardAndAdvanceFocus = useCallback((appId: number) => {
    uiStateCache.previews.clear();
    for (const view of Object.values(uiStateCache.discoverViews)) {
      if (!view) continue;
      view.hotDealsItems = view.hotDealsItems.filter(g => g.appId !== appId);
      if (view.hotDealsLastAppId === appId) view.hotDealsLastAppId = null;
    }
    focusNeighbor(appId);
    setItems((prev) => {
      const next = prev.filter((g) => g.appId !== appId);
      uiStateCache.hotDealsItems = next;
      return next;
    });
    setExcludedCount((prev) => {
      const next = prev + 1;
      uiStateCache.hotDealsExcludedCount = next;
      return next;
    });
  }, [focusNeighbor]);

  const handleQuickWishlist = useCallback(
    async (game: WishlistGame) => {
      if (readOnly || busyAppIdsRef.current.has(game.appId)) return;
      uiStateCache.hotDealsLastAppId = game.appId;
      busyAppIdsRef.current.add(game.appId);
      try {
        const res = await addAppToSteamWishlist(game.appId);
        if (res.synced) {
          removeCardAndAdvanceFocus(game.appId);
          onGameWishlisted(game);
          toaster.toast({
            title: "Wishlist Browser",
            body: `Added "${game.name}" to your Steam Wishlist.`,
          });
        } else if (res.method !== "account_changed") {
          const detail = res.debug ? ` (${res.debug})` : "";
          toaster.toast({
            title: "Wishlist Browser",
            body: `Could not confirm wishlist for "${game.name}"${detail}.`,
          });
        }
      } finally {
        busyAppIdsRef.current.delete(game.appId);
      }
    },
    [readOnly, removeCardAndAdvanceFocus, onGameWishlisted]
  );

  const executeQuickIgnore = useCallback(
    async (game: WishlistGame, reason: SteamIgnoreReason) => {
      if (busyAppIdsRef.current.has(game.appId)) return;
      busyAppIdsRef.current.add(game.appId);
      const originalIndex = uiStateCache.hotDealsItems.findIndex((g) => g.appId === game.appId);
      removeCardAndAdvanceFocus(game.appId);
      try {
        const [localResult, steamResult] = await Promise.allSettled([
          call<[number, string], { ok: boolean }>("ignore_app", game.appId, reason),
          ignoreAppInSteamClient(game.appId, reason),
        ]);
        const savedLocally =
          localResult.status === "fulfilled" && Boolean(localResult.value?.ok);
        const synced =
          steamResult.status === "fulfilled" && Boolean(steamResult.value?.synced);
        if (steamResult.status === "fulfilled" && steamResult.value?.method === "account_changed") {
          return;
        }
        const debug =
          steamResult.status === "fulfilled" ? steamResult.value?.debug : undefined;
        if (!savedLocally && !synced) {
          pendingFocusAppIdRef.current = null;
          setItems((prev) => {
            if (prev.some((g) => g.appId === game.appId)) return prev;
            const next = [...prev];
            const insertAt = originalIndex >= 0 && originalIndex <= next.length ? originalIndex : next.length;
            next.splice(insertAt, 0, game);
            uiStateCache.hotDealsItems = next;
            return next;
          });
          setExcludedCount((prev) => {
            const next = Math.max(0, prev - 1);
            uiStateCache.hotDealsExcludedCount = next;
            return next;
          });
          toaster.toast({
            title: "Wishlist Browser",
            body: `Could not ignore "${game.name}"${debug ? ` (${debug})` : ""}.`,
          });
          return;
        }
        const reasonLabel =
          reason === "owned_elsewhere" ? "Owned Elsewhere" : "Not Interested";
        toaster.toast({
          title: "Wishlist Browser",
          body: synced
            ? `Marked "${game.name}" as ${reasonLabel}.`
            : `Hidden "${game.name}" locally (Steam sync failed${debug ? `: ${debug}` : ""}).`,
        });
      } finally {
        busyAppIdsRef.current.delete(game.appId);
      }
    },
    [removeCardAndAdvanceFocus]
  );

  const handleQuickIgnore = useCallback(
    (game: WishlistGame) => {
      if (busyAppIdsRef.current.has(game.appId)) return;
      uiStateCache.hotDealsLastAppId = game.appId;
      showModal(
        <IgnoreReasonModal
          gameName={game.name}
          onSelect={(reason) => {
            void executeQuickIgnore(game, reason);
          }}
        />
      );
    },
    [executeQuickIgnore]
  );

  const registerCardElement = useCallback((appId: number, el: HTMLDivElement | null) => {
    if (el) cardElementRefs.current.set(appId, el);
    else cardElementRefs.current.delete(appId);
  }, []);

  const registerCardNav = useCallback((appId: number, handle: any) => {
    if (handle) cardNavRefs.current.set(appId, handle);
    else cardNavRefs.current.delete(appId);
  }, []);

  const handleCardFocus = useCallback((appId: number) => {
    uiStateCache.hotDealsLastAppId = appId;
  }, []);

  const handleOpenCardDetails = useCallback(
    (game: WishlistGame) => {
      uiStateCache.hotDealsLastAppId = game.appId;
      if (scrollContainerRef.current) {
        uiStateCache.hotDealsScrollTop = scrollContainerRef.current.scrollTop;
      }
      onOpenDetails(game);
    },
    [onOpenDetails, scrollContainerRef]
  );

  const handleOpenCardStorePage = useCallback(
    (game: WishlistGame) => {
      uiStateCache.hotDealsLastAppId = game.appId;
      if (scrollContainerRef.current) {
        uiStateCache.hotDealsScrollTop = scrollContainerRef.current.scrollTop;
      }
      openSteamStorePage(game.appId);
    },
    [scrollContainerRef]
  );

  const handleQuickWishlistAction = useCallback(
    (game: WishlistGame) => {
      void handleQuickWishlist(game);
    },
    [handleQuickWishlist]
  );

  const ratingByAppId = useMemo(() => {
    const map = new Map<number, 1 | -1>();
    if (feedback) {
      for (const entry of feedback) map.set(entry.appId, entry.direction);
    }
    return map;
  }, [feedback]);

  const handleRate = useCallback(
    async (item: WishlistGame, direction: 1 | -1 | 0) => {
      if (!onRate) return;
      if (personal && !similar && direction) focusNeighbor(item.appId);
      if (!await onRate(item, direction)) pendingFocusAppIdRef.current = null;
    },
    [onRate, personal, similar, focusNeighbor]
  );

  useLayoutEffect(() => {
    if (!detailsRef) return;
    detailsRef.current = {
      games: visibleDeals,
      reveal: index => {
        uiStateCache.hotDealsLastAppId = visibleDeals[index]?.appId ?? null;
        setDisplayLimit(limit => Math.max(limit, Math.ceil((index + 1) / HOT_DEALS_RENDER_STEP) * HOT_DEALS_RENDER_STEP));
      },
      add: readOnly ? undefined : handleQuickWishlistAction,
      ignore: handleQuickIgnore,
      onHltbLoaded: (aid, hltb) => mergeHltbUpdates({ [String(aid)]: hltb }),
      onMetacriticLoaded: (aid, mc) => mergeMetacriticUpdates({ [String(aid)]: mc }),
    };
    return () => { detailsRef.current = null; };
  }, [detailsRef, visibleDeals, readOnly, handleQuickWishlistAction, handleQuickIgnore, mergeHltbUpdates, mergeMetacriticUpdates]);

  const hasBufferedMore = visibleDeals.length > displayedDeals.length;

  const handleLoadMoreDeals = () => {
    if (loadingMore) return;
    if (!hasBufferedMore && !hasMore) return;
    const container = scrollContainerRef.current;
    const savedScrollTop = container ? container.scrollTop : uiStateCache.hotDealsScrollTop;
    pendingLoadMoreRef.current = {
      prevCount: displayedDeals.length,
      savedScrollTop,
    };
    const activeEl = container?.ownerDocument?.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== container?.ownerDocument?.body) {
      activeEl.blur?.();
    }
    if (hasBufferedMore) {
      setDisplayLimit((prev) => prev + HOT_DEALS_RENDER_STEP);
      return;
    }
    setDisplayLimit((prev) => prev + HOT_DEALS_RENDER_STEP);
    fetchDealsPage({ offset: nextOffset, append: true, forceRefresh: false });
  };

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {personal && !needsItadKey && <Focusable flow-children="row"
        style={{ display: "flex", alignItems: "center", gap: 12, color: "#b8d6ec", fontSize: 14 }}>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {similar ? "Similar to " + similar.name : "For You · Wishlist" + (played.length ? " + " + played.length + " played games" : "") + (feedback?.length ? " · " + feedback.length + " ratings" : "")}
        </span>
        {similar && <DialogButton style={{ minWidth: 0, width: "auto", padding: "5px 12px" }} onClick={clearSimilar}>
          Back to For You
        </DialogButton>}
      </Focusable>}
      {loading ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "80px 20px",
            gap: "14px",
            color: "#c6d4df",
          }}
        >
          <Spinner style={{ width: "36px", height: "36px" }} />
          <div style={{ fontSize: "15px" }}>Loading games…</div>
        </div>
      ) : needsItadKey || statusMessage ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "10px",
            padding: "28px",
            maxWidth: "600px",
            margin: "32px auto",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
            {needsItadKey ? "IsThereAnyDeal API Key Required" : "Discover Unavailable"}
          </div>
          <div style={{ fontSize: "13px", color: "#c6d4df", lineHeight: 1.5, marginBottom: "16px" }}>
            {statusMessage}
          </div>
          {!needsItadKey && (
            <DialogButton
              onClick={() => fetchDealsPage({ offset: 0, append: false, forceRefresh: true })}
              style={{ width: "auto", padding: "8px 18px" }}
            >
              Retry
            </DialogButton>
          )}
        </div>
      ) : visibleDeals.length === 0 ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.09)",
            borderRadius: "10px",
            padding: "30px 24px",
            textAlign: "center",
            color: "#c6d4df",
          }}
        >
          <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px", color: "#ffffff" }}>
            {checkingPlaytimes || checkingRatings
              ? "Checking games against your filters..."
              : personal ? !sources.some(g => g.tags?.length) && !feedback?.some(f => f.direction === 1)
                ? "No Steam tags available yet. Try refreshing the browser."
                : "No close matches in these deals. Try loading more or changing filters."
              : sortMode === "ending_soon" ? "No upcoming expiries in these deals. Try loading more."
              : "No games match the current filters"}
          </div>
          <div style={{ fontSize: "13px", color: "#8f98a0", marginBottom: "16px" }}>
            {unexcludedItems.length} games loaded (owned, ignored, wishlisted, and DLC are
            hidden).
          </div>
          <Focusable
            flow-children="horizontal"
            style={{ display: "inline-flex", gap: "10px", justifyContent: "center" }}
          >
            {hasActiveFilters && (
              <DialogButton onClick={onResetFilters} style={{ width: "auto", padding: "8px 18px" }}>
                Reset Filters
              </DialogButton>
            )}
            {hasMore && (
              <DialogButton
                onClick={handleLoadMoreDeals}
                disabled={loadingMore}
                style={{ width: "auto", padding: "8px 18px" }}
              >
                {loadingMore ? "Loading..." : "Load More Games"}
              </DialogButton>
            )}
          </Focusable>
        </div>
      ) : (
        <>
          {rows.map((rowGames, rowIdx) => (
            <Focusable
              key={`hot-row-${rowIdx}`}
              flow-children="row"
              navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                gap: "16px",
              }}
            >
              {rowGames.map((game) => (
                <GameCard
                  key={game.appId}
                  game={game}
                  country={country}
                  hltbDisplay={hltbDisplay}
                  view={view}
                  discover
                  rating={ratingByAppId.get(game.appId)}
                  onRate={onRate ? handleRate : undefined}
                  onDismiss={personal && onDismiss ? dismiss : undefined}
                  reason={reasons.get(game.appId)} onSimilar={onSimilar}
                  nowEpochSec={nowEpochSec}
                  onOpenDetails={handleOpenCardDetails}
                  onAdd={readOnly ? undefined : handleQuickWishlistAction}
                  onRemoveOrIgnore={handleQuickIgnore}
                  onOpenStore={handleOpenCardStorePage}
                  onFocusCard={handleCardFocus}
                  registerCardElement={registerCardElement}
                  registerCardNav={registerCardNav}
                />
              ))}
            </Focusable>
          ))}

          {loadMoreError && (
            <div style={{ textAlign: "center", color: "#e5a3a3", fontSize: "13px", marginTop: "4px" }}>
              {loadMoreError}
            </div>
          )}

          {(hasBufferedMore || hasMore) && (
            <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
              <DialogButton
                disabled={loadingMore}
                onClick={handleLoadMoreDeals}
                style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
              >
                {loadingMore
                  ? "Loading More Games..."
                  : loadMoreError
                    ? "Retry Load More"
                    : hasBufferedMore
                      ? `Load More Games (${displayedDeals.length} of ${visibleDeals.length}${hasMore ? "+" : ""})`
                      : "Load More Games"}
              </DialogButton>
            </Focusable>
          )}
        </>
      )}
    </Focusable>
  );
};
