import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSession, useSessionField } from "./browserSession";
import type { Selection } from "./collections";
import type { HotDealsSummary } from "./HotDealsTab";
import type { DiscoverDetails, HotDealsSortMode, WishlistFilters, WishlistGame, WishlistSettings } from "./types";
import { createResetFilters, switchDiscoverFeed, uiStateCache } from "./uiStateCache";
import { clearSingleFilter, countActiveModalFilters, getActiveFilterTags, type ActiveFilterTag } from "./utils";

// Changed results start from the top instead of the last opened card.
function forgetPosition() {
  uiStateCache.hotDealsScrollTop = 0;
  uiStateCache.hotDealsLastAppId = null;
}

/** Discover's feed, sort order, filters and what its list reports back to the browser. */
export function useDiscoverControls(settings: WishlistSettings, country: string, metadataReady: boolean) {
  const [similar, setSimilar] = useState<WishlistGame>();
  const [sort] = useSessionField("hotDealsSort");
  const [order, setOrder] = useSessionField("discoverOrder");
  const restoreFeed = useRef(false);
  const chooseFeed = useCallback((next: HotDealsSortMode) => {
    if (next === getSession().hotDealsSort) return;
    setSimilar(undefined);
    switchDiscoverFeed(next);
    restoreFeed.current = uiStateCache.hotDealsLastAppId != null;
  }, []);
  const pickedDefault = useRef(false);
  useEffect(() => {
    if (!metadataReady || pickedDefault.current) return;
    pickedDefault.current = true;
    if (!settings.itadApiKey && sort === "for_you" && !similar) chooseFeed("trending");
  }, [metadataReady, settings.itadApiKey, sort, similar, chooseFeed]);

  const chart = sort === "popular" || sort === "trending";
  const [savedFilters, setFilters] = useSessionField("hotDealsFilters");
  // Price history is unavailable on Steam-only charts. Keep those filters for ITAD feeds.
  const filters = useMemo(() => chart
    ? { ...savedFilters, historicalLowOnly: false, nearLowOnly: false } : savedFilters, [chart, savedFilters]);
  const [includeFamily, setIncludeFamily] = useSessionField("hotDealsIncludeFamily");
  const [summary, setSummary] = useState<HotDealsSummary>(() => ({
    visibleCount: uiStateCache.hotDealsItems.length,
    loadedCount: uiStateCache.hotDealsItems.length,
    excludedCount: uiStateCache.hotDealsExcludedCount,
    mcLoadedCount: 0,
    checkingPlaytimes: false,
    checkingRatings: false,
    loading: uiStateCache.hotDealsItems.length === 0,
    needsItadKey: false,
  }));

  const activeFilterCount = useMemo(
    () => countActiveModalFilters(filters, { mode: "hot_deals", includeFamilyGames: includeFamily }),
    [filters, includeFamily]
  );
  const activeTags = useMemo(
    () => getActiveFilterTags(filters, { mode: "hot_deals", country, includeFamilyGames: includeFamily }),
    [filters, country, includeFamily]
  );

  const applyFilters = (next: WishlistFilters, nextIncludeFamily?: boolean) => {
    if (typeof nextIncludeFamily === "boolean" && nextIncludeFamily !== includeFamily) {
      forgetPosition();
      setIncludeFamily(nextIncludeFamily);
    }
    setFilters(chart ? { ...next, historicalLowOnly: savedFilters.historicalLowOnly,
      nearLowOnly: savedFilters.nearLowOnly } : next);
  };
  const resetFilters = useCallback(() => {
    forgetPosition();
    setIncludeFamily(false);
    setFilters(createResetFilters());
  }, []);
  const removeTag = ({ key, value }: ActiveFilterTag) => {
    if (key === "includeFamilyGames") {
      forgetPosition();
      setIncludeFamily(false);
    } else {
      setFilters((prev) => clearSingleFilter(prev, key, value));
    }
  };
  const applySelection = useCallback((selection: Extract<Selection, { mode: "hot_deals" }>) => {
    switchDiscoverFeed(selection.sort);
    forgetPosition();
    setFilters(selection.filters);
    setSimilar(undefined);
    setOrder(selection.order ?? "default");
    setIncludeFamily(selection.includeFamily);
  }, []);
  const showSimilar = useCallback((game: WishlistGame) => {
    switchDiscoverFeed("for_you");
    setOrder("default");
    forgetPosition();
    setSimilar(game);
  }, []);
  const clearSimilar = () => setSimilar(undefined);

  // Filled in by the mounted Discover list.
  const unexcludedRef = useRef<WishlistGame[]>([]);
  const countGamesRef = useRef<((draft: WishlistFilters, includeFamilyGames: boolean) => number) | null>(null);
  const detailsRef = useRef<DiscoverDetails | null>(null);

  return {
    sort, chooseFeed, restoreFeed, order, setOrder, chart,
    similar, showSimilar, clearSimilar,
    savedFilters, filters, setFilters, includeFamily, applyFilters, resetFilters, removeTag, applySelection,
    activeFilterCount, activeTags,
    hasActiveFilters: activeFilterCount > 0 || filters.searchQuery.trim().length > 0,
    summary, setSummary, unexcludedRef, countGamesRef, detailsRef,
  };
}

export type DiscoverControls = ReturnType<typeof useDiscoverControls>;
