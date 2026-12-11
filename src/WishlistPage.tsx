import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  ConfirmModal,
  DialogButton,
  Dropdown,
  Focusable,
  Navigation,
  NavEntryPositionPreferences,
  showModal,
  Spinner,
} from "@decky/ui";
import {
  FaArrowLeft,
  FaCalendarAlt,
  FaClock,
  FaCode,
  FaCompass,
  FaFilter,
  FaFire,
  FaHeart,
  FaLayerGroup,
  FaSearch,
  FaSteam,
  FaSync,
  FaTimes,
  FaUsers,
} from "react-icons/fa";
import {
  COLLECTION_SORT_OPTIONS,
  CollectionsTab,
  type CollectionsTabSummary,
} from "./CollectionsTab";
import { DeckCompatBadge } from "./DeckCompatIcon";
import { FiltersModal } from "./FiltersModal";
import { GameDetailModal } from "./GameDetailModal";
import { HOT_DEALS_SORT_OPTIONS, HotDealsTab, type HotDealsSummary } from "./HotDealsTab";
import { ItadIcon } from "./ItadIcon";
import { RecentReleasesTab } from "./RecentReleasesTab";
import { ReleaseCalendarTab } from "./ReleaseCalendarTab";
import { SearchModal } from "./SearchModal";
import {
  detectCountryCode,
  detectCurrentSteamId,
  enrichFamilyCopyCountsForApps,
  fetchSteamFamilyLibrary,
  focusGamepadElement,
  openSteamStorePage,
  readClientFamilyLibrary,
  readClientWishlistAppIds,
  removeAppFromSteamWishlist,
} from "./steamClient";
import type {
  BrowserTab,
  CalendarSubTab,
  CollectionGameSortMode,
  CollectionKind,
  CollectionKindFilter,
  CollectionSortMode,
  DiscoverSubTab,
  HltbData,
  HotDealsSortMode,
  SortMode,
  SteamFamilyLibrary,
  WishlistFilters,
  WishlistGame,
  WishlistResponse,
  WishlistSettings,
} from "./types";
import { createResetFilters, getWishlistRequestKey, uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  clearSingleFilter,
  computeDealMetrics,
  computeLoadMoreScrollTop,
  countActiveModalFilters,
  formatFamilyBadgeLabel,
  formatHltbPill,
  formatPrice,
  formatReleaseDateShort,
  formatReviewCount,
  filterAndSortWishlist,
  getActiveFilterTags,
  getMetacriticColor,
  getRecentWishlistReleases,
  getReviewColor,
  groupWishlistCalendar,
  isUnreleasedGame,
  summarizeWishlist,
  type ActiveFilterKey,
} from "./utils";

const PAGE_SIZE = 30;
const HLTB_BATCH_SIZE = 6;
const MC_BATCH_SIZE = 8;

const DEFAULT_SETTINGS: WishlistSettings = {
  itadApiKey: "",
  country: "AUTO",
  steamIdOverride: "",
  hltbDisplay: "main",
  autoFetchHltb: true,
  cardsPerRow: 3,
  defaultSort: "discount",
  itadShops: [],
  itadDrmFilter: "all",
};

const SORT_OPTIONS: { data: SortMode; label: string }[] = [
  { data: "discount", label: "Sort: Discount" },
  { data: "savings", label: "Sort: Savings" },
  { data: "priority", label: "Sort: Priority" },
  { data: "price_asc", label: "Sort: Price (Low → High)" },
  { data: "deal_score", label: "Sort: Best vs Low" },
  { data: "reviews", label: "Sort: Highest Rated" },
  { data: "metacritic", label: "Sort: Metacritic" },
  { data: "hltb_asc", label: "Sort: Shortest (HLTB)" },
  { data: "release_date", label: "Sort: Newest Releases" },
  { data: "release_date_asc", label: "Sort: Oldest Releases" },
  { data: "date_added", label: "Sort: Date Added" },
];

const PAGE_CSS = `
  .dwb-card {
    background: rgba(24, 34, 48, 0.92);
    border: 2px solid rgba(255, 255, 255, 0.08);
    border-radius: 10px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    min-width: 0;
    box-sizing: border-box;
    transition: transform 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
    cursor: pointer;
  }
  .dwb-card.dwb-focused,
  .dwb-card.gpfocus {
    transform: translateY(-2px) scale(1.015);
    border-color: #66c0f4 !important;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(102, 192, 244, 0.35);
    outline: none;
  }
  .dwb-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 8px 13px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    background: rgba(255, 255, 255, 0.08);
    color: #c6d4df;
    border: 2px solid transparent;
    cursor: pointer;
    user-select: none;
  }
  .dwb-chip.dwb-chip-active {
    background: rgba(102, 192, 244, 0.22);
    color: #ffffff;
    border-color: rgba(102, 192, 244, 0.65);
  }
  .dwb-chip.dwb-focused,
  .dwb-chip.gpfocus {
    border-color: #ffffff !important;
    box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.5);
    outline: none;
  }
  .dwb-active-tag {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    border-radius: 5px;
    font-size: 11.5px;
    font-weight: 600;
    line-height: 1.2;
    white-space: nowrap;
    flex-shrink: 0;
    background: rgba(102, 192, 244, 0.16);
    color: #d7eeff;
    border: 1.5px solid rgba(102, 192, 244, 0.45);
    cursor: pointer;
    user-select: none;
  }
  .dwb-active-tag.dwb-active-tag-clear {
    background: rgba(255, 255, 255, 0.08);
    color: #c6d4df;
    border-color: rgba(255, 255, 255, 0.14);
  }
  .dwb-active-tag.dwb-focused,
  .dwb-active-tag.gpfocus {
    border-color: #ffffff !important;
    box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.5);
    outline: none;
  }
  .dwb-filter-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 800;
    background: #66c0f4;
    color: #0d1622;
    box-sizing: border-box;
  }
  .dwb-tab-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: nowrap;
    gap: 8px;
  }
  .dwb-tab-group {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
  }
  .dwb-tab-bar .dwb-chip {
    padding: 7px 10px;
    font-size: 12px;
    gap: 5px;
  }
  .dwb-subtab-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    background: rgba(0, 0, 0, 0.22);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
    padding: 5px 8px;
  }
  .dwb-subtab-bar .dwb-chip {
    padding: 5px 10px;
    font-size: 11.5px;
    gap: 5px;
  }
  .dwb-sort-dropdown {
    width: 185px;
    min-width: 160px;
    max-width: 185px;
    flex-shrink: 0;
  }
  .dwb-sort-dropdown > div {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
  }
  .dwb-sort-dropdown button,
  .dwb-sort-dropdown [role="button"] {
    width: 100% !important;
    min-width: 0 !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
    padding-top: 6px !important;
    padding-bottom: 6px !important;
    font-size: 12px !important;
    white-space: nowrap !important;
    overflow: hidden !important;
  }
  .dwb-page .dcc-overlay,
  .dwb-card .dcc-overlay {
    display: none !important;
  }
`;

// Prevents decky-custom-cards from treating Wishlist Browser cards as Steam Library cards.
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

export const WishlistPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<BrowserTab>(() => uiStateCache.activeTab);
  const [discoverSubTab, setDiscoverSubTab] = useState<DiscoverSubTab>(
    () => uiStateCache.discoverSubTab
  );
  const [calendarSubTab, setCalendarSubTab] = useState<CalendarSubTab>(
    () => uiStateCache.calendarSubTab
  );
  const [settings, setSettings] = useState<WishlistSettings>(
    () => uiStateCache.settings ?? DEFAULT_SETTINGS
  );
  const [games, setGames] = useState<WishlistGame[]>(() => uiStateCache.games);
  const [loading, setLoading] = useState(() => uiStateCache.games.length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [country, setCountry] = useState(() => uiStateCache.country);
  const [itadConfigured, setItadConfigured] = useState(() => uiStateCache.itadConfigured);
  const [itadError, setItadError] = useState<string | null>(() => uiStateCache.itadError);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>(() => uiStateCache.sortMode);
  const [visibleLimit, setVisibleLimit] = useState(() => uiStateCache.visibleLimit);
  const [hotDealsRefreshNonce, setHotDealsRefreshNonce] = useState(0);
  const [collectionsRefreshNonce, setCollectionsRefreshNonce] = useState(0);
  const [collectionsKindFilter, setCollectionsKindFilter] = useState<CollectionKindFilter>(
    () => uiStateCache.collectionsKindFilter
  );
  const [collectionsSort, setCollectionsSort] = useState<CollectionSortMode>(
    () => uiStateCache.collectionsSort
  );
  const [collectionsSearchQuery, setCollectionsSearchQuery] = useState<string>(
    () => uiStateCache.collectionsSearchQuery
  );
  const [collectionsOnlyWithMissing, setCollectionsOnlyWithMissing] = useState<boolean>(
    () => uiStateCache.collectionsOnlyWithMissing
  );
  const [selectedCollection, setSelectedCollection] = useState<{
    id: string;
    kind: CollectionKind;
    name: string;
  } | null>(() => uiStateCache.selectedCollection);
  const [collectionGameSort, setCollectionGameSort] = useState<CollectionGameSortMode>(
    () => uiStateCache.collectionGameSort
  );
  const [collectionsSummary, setCollectionsSummary] = useState<CollectionsTabSummary>(() => ({
    totalCollections: uiStateCache.collectionsItems.length,
    franchiseCount: uiStateCache.collectionsItems.filter((c) => c.kind === "franchise").length,
    developerCount: uiStateCache.collectionsItems.filter((c) => c.kind === "developer").length,
    ownedCount: uiStateCache.collectionsOwnedCount,
    loading: uiStateCache.collectionsItems.length === 0,
    selectedName: uiStateCache.selectedCollection?.name ?? null,
    selectedMissingCount: 0,
  }));
  const [familyLibrary, setFamilyLibrary] = useState<SteamFamilyLibrary>(
    () => uiStateCache.familyLibrary ?? readClientFamilyLibrary()
  );

  const [filters, setFilters] = useState<WishlistFilters>(() => ({ ...uiStateCache.filters }));
  const [hotDealsSort, setHotDealsSort] = useState<HotDealsSortMode>(() =>
    HOT_DEALS_SORT_OPTIONS.some((opt) => opt.data === uiStateCache.hotDealsSort)
      ? uiStateCache.hotDealsSort
      : "hot"
  );
  const [hotDealsFilters, setHotDealsFilters] = useState<WishlistFilters>(() => ({
    ...uiStateCache.hotDealsFilters,
  }));
  const [hotDealsIncludeFamily, setHotDealsIncludeFamily] = useState<boolean>(
    () => uiStateCache.hotDealsIncludeFamily
  );
  const [hotDealsSummary, setHotDealsSummary] = useState<HotDealsSummary>(() => ({
    visibleCount: uiStateCache.hotDealsItems.length,
    loadedCount: uiStateCache.hotDealsItems.length,
    excludedCount: uiStateCache.hotDealsExcludedCount,
    mcLoadedCount: 0,
    loading: uiStateCache.hotDealsItems.length === 0,
    needsItadKey: false,
  }));
  const hotDealsUnexcludedRef = useRef<WishlistGame[]>([]);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const initialScrollTopRef = useRef(
    uiStateCache.activeTab === "calendar"
      ? uiStateCache.calendarSubTab === "recent"
        ? uiStateCache.recentScrollTop
        : uiStateCache.calendarScrollTop
      : uiStateCache.activeTab === "hot_deals" && uiStateCache.discoverSubTab === "collections"
        ? uiStateCache.selectedCollection
          ? 0
          : uiStateCache.collectionsScrollTop
        : uiStateCache.scrollTop
  );
  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const pendingLoadMoreRef = useRef<{
    prevVisibleCount: number;
    targetAppId: number | null;
    savedScrollTop: number;
  } | null>(null);
  const pendingRemoveFocusAppIdRef = useRef<number | null>(null);
  const removingAppIdsRef = useRef<Set<number>>(new Set());
  const hltbInflightRef = useRef<Set<number>>(new Set());
  const mcInflightRef = useRef<Set<number>>(new Set());
  const loadGenRef = useRef(0);

  const loadWishlist = useCallback(async (forceRefresh: boolean = false) => {
    const gen = ++loadGenRef.current;
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setStatusMessage(null);
    hltbInflightRef.current.clear();
    mcInflightRef.current.clear();

    try {
      const [savedSettings, detectedCountry, fetchedFamily] = await Promise.all([
        call<[], WishlistSettings>("get_settings").catch(() => null),
        detectCountryCode(),
        fetchSteamFamilyLibrary(forceRefresh).catch(() => readClientFamilyLibrary()),
      ]);
      if (gen !== loadGenRef.current) return;

      uiStateCache.familyLibrary = fetchedFamily;
      setFamilyLibrary(fetchedFamily);

      const loadedSettings = savedSettings ?? DEFAULT_SETTINGS;
      uiStateCache.settings = loadedSettings;
      setSettings(loadedSettings);
      if (!forceRefresh && !uiStateCache.sortCustomized) {
        const nextDefaultSort = loadedSettings.defaultSort || "discount";
        uiStateCache.sortMode = nextDefaultSort;
        setSortMode(nextDefaultSort);
      }

      const steamId = detectCurrentSteamId();
      const clientIds = readClientWishlistAppIds();
      const requestKey = savedSettings
        ? getWishlistRequestKey(savedSettings, steamId, detectedCountry, clientIds)
        : null;
      if (
        !forceRefresh &&
        requestKey !== null &&
        requestKey === uiStateCache.requestKey &&
        Date.now() - uiStateCache.fetchedAt < 5 * 60 * 1000
      ) {
        setGames(uiStateCache.games);
        setCountry(uiStateCache.country);
        setItadConfigured(uiStateCache.itadConfigured);
        setItadError(uiStateCache.itadError);
        return;
      }

      const resp = await call<
        [string, string, number[], boolean],
        WishlistResponse
      >("get_wishlist", steamId, detectedCountry, clientIds, forceRefresh);

      if (gen !== loadGenRef.current) return;

      const resolvedCountry = resp.country || detectedCountry || "US";
      const resolvedItadConfigured = Boolean(resp.itadConfigured);
      const resolvedItadError = resp.itadError || null;

      uiStateCache.country = resolvedCountry;
      uiStateCache.itadConfigured = resolvedItadConfigured;
      uiStateCache.itadError = resolvedItadError;

      setCountry(resolvedCountry);
      setItadConfigured(resolvedItadConfigured);
      setItadError(resolvedItadError);

      if (resp.status === "ok") {
        const nextItems = resp.items || [];
        uiStateCache.games = nextItems;
        uiStateCache.fetchedAt = Date.now();
        uiStateCache.requestKey = requestKey;
        setGames(nextItems);
        setStatusMessage(null);
      } else {
        uiStateCache.games = [];
        uiStateCache.fetchedAt = 0;
        uiStateCache.requestKey = null;
        setGames([]);
        setStatusMessage(resp.message || "Could not load wishlist.");
      }
    } catch (err) {
      if (gen !== loadGenRef.current) return;
      setGames([]);
      setStatusMessage(`Failed to load wishlist: ${String(err)}`);
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadWishlist(false);
    return () => {
      loadGenRef.current += 1;
    };
  }, [loadWishlist]);

  useEffect(() => {
    uiStateCache.activeTab = activeTab;
  }, [activeTab]);

  useEffect(() => {
    uiStateCache.discoverSubTab = discoverSubTab;
  }, [discoverSubTab]);

  useEffect(() => {
    uiStateCache.calendarSubTab = calendarSubTab;
  }, [calendarSubTab]);

  useEffect(() => {
    uiStateCache.filters = filters;
  }, [filters]);

  useEffect(() => {
    uiStateCache.sortMode = sortMode;
  }, [sortMode]);

  useEffect(() => {
    uiStateCache.visibleLimit = visibleLimit;
  }, [visibleLimit]);

  useEffect(() => {
    uiStateCache.hotDealsSort = hotDealsSort;
  }, [hotDealsSort]);

  useEffect(() => {
    uiStateCache.hotDealsFilters = hotDealsFilters;
  }, [hotDealsFilters]);

  useEffect(() => {
    uiStateCache.hotDealsIncludeFamily = hotDealsIncludeFamily;
  }, [hotDealsIncludeFamily]);

  useEffect(() => {
    uiStateCache.collectionsKindFilter = collectionsKindFilter;
  }, [collectionsKindFilter]);

  useEffect(() => {
    uiStateCache.collectionsSort = collectionsSort;
  }, [collectionsSort]);

  useEffect(() => {
    uiStateCache.collectionsSearchQuery = collectionsSearchQuery;
  }, [collectionsSearchQuery]);

  useEffect(() => {
    uiStateCache.collectionsOnlyWithMissing = collectionsOnlyWithMissing;
  }, [collectionsOnlyWithMissing]);

  useEffect(() => {
    uiStateCache.selectedCollection = selectedCollection;
  }, [selectedCollection]);

  useEffect(() => {
    uiStateCache.collectionGameSort = collectionGameSort;
  }, [collectionGameSort]);

  useEffect(() => {
    if (games.length > 0) {
      uiStateCache.games = games;
    }
  }, [games]);

  useEffect(() => {
    if (activeTab === "hot_deals" && discoverSubTab === "deals") return;
    if (loading || initialScrollTopRef.current <= 0) return;
    const savedTop = initialScrollTopRef.current;
    const frame = window.requestAnimationFrame(() => {
      initialScrollTopRef.current = 0;
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = savedTop;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, activeTab, discoverSubTab]);

  // Reset pagination only when filters or sort change after mount
  const prevFilterSortKeyRef = useRef(JSON.stringify({ filters, sortMode }));
  useEffect(() => {
    const nextKey = JSON.stringify({ filters, sortMode });
    if (prevFilterSortKeyRef.current !== nextKey) {
      prevFilterSortKeyRef.current = nextKey;
      setVisibleLimit(PAGE_SIZE);
    }
  }, [filters, sortMode]);

  const gamesWithFamily = useMemo(
    () =>
      games.map((g) => {
        const copies = familyLibrary.copiesByAppId[g.appId] ?? g.familyCopies ?? 0;
        return copies === (g.familyCopies ?? 0) ? g : { ...g, familyCopies: copies };
      }),
    [games, familyLibrary.copiesByAppId]
  );

  // Enrich copy counts via SteamClient.FamilySharing.GetAvailableLenders for wishlisted apps
  useEffect(() => {
    if (loading || games.length === 0 || !familyLibrary.inFamily) return;
    let cancelled = false;
    const ids = games.map((g) => g.appId);
    enrichFamilyCopyCountsForApps(ids, familyLibrary)
      .then((enriched) => {
        if (cancelled) return;
        const changed = Object.entries(enriched).some(
          ([k, v]) => familyLibrary.copiesByAppId[Number(k)] !== v
        );
        if (changed) {
          setFamilyLibrary((prev) => {
            const next: SteamFamilyLibrary = {
              ...prev,
              inFamily: prev.inFamily || Object.keys(enriched).length > 0,
              copiesByAppId: { ...prev.copiesByAppId, ...enriched },
            };
            uiStateCache.familyLibrary = next;
            return next;
          });
        }
      })
      .catch(() => {
        // Non-fatal family enrichment failure
      });
    return () => {
      cancelled = true;
    };
  }, [loading, games, familyLibrary.inFamily]);

  const nowEpochSec = useMemo(() => Date.now() / 1000, [gamesWithFamily]);
  const releasedGames = useMemo(
    () => gamesWithFamily.filter((g) => !isUnreleasedGame(g, nowEpochSec)),
    [gamesWithFamily, nowEpochSec]
  );

  const unreleasedCount = gamesWithFamily.length - releasedGames.length;

  const recentGames = useMemo(
    () => getRecentWishlistReleases(gamesWithFamily, nowEpochSec, 30),
    [gamesWithFamily, nowEpochSec]
  );

  const calendarSections = useMemo(
    () => groupWishlistCalendar(games, nowEpochSec),
    [games, nowEpochSec]
  );

  const filteredGames = useMemo(
    () => filterAndSortWishlist(gamesWithFamily, filters, sortMode, nowEpochSec),
    [gamesWithFamily, filters, sortMode, nowEpochSec]
  );

  const visibleGames = useMemo(
    () => filteredGames.slice(0, visibleLimit),
    [filteredGames, visibleLimit]
  );

  const rows = useMemo(
    () => chunkIntoRows(visibleGames, settings.cardsPerRow),
    [visibleGames, settings.cardsPerRow]
  );

  // Keep viewport anchored near the newly revealed row when clicking Load More
  // instead of following the shifted/unmounted button to the bottom of the new page.
  useLayoutEffect(() => {
    const pending = pendingLoadMoreRef.current;
    if (!pending) return;
    if (visibleGames.length <= pending.prevVisibleCount) return;

    pendingLoadMoreRef.current = null;
    const container = scrollContainerRef.current;
    const targetAppId =
      pending.targetAppId !== null &&
      visibleGames.some((g) => g.appId === pending.targetAppId)
        ? pending.targetAppId
        : visibleGames[pending.prevVisibleCount]?.appId ?? null;

    const getDesiredScrollTop = (cardEl: HTMLDivElement | null): number => {
      if (!container || !cardEl) {
        return pending.savedScrollTop;
      }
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

      if (container) {
        container.scrollTop = pending.savedScrollTop;
      }

      if (cardEl || navHandle) {
        focusGamepadElement(navHandle, cardEl);
      }

      if (container) {
        const nextScrollTop = getDesiredScrollTop(cardEl);
        container.scrollTop = nextScrollTop;
        uiStateCache.scrollTop = nextScrollTop;
      }
    };

    alignToFirstNewCard();

    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      const cardEl = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
      const desired = getDesiredScrollTop(cardEl);
      if (!isCardFocused(cardEl) || (container && Math.abs(container.scrollTop - desired) > 8)) {
        alignToFirstNewCard();
      }

      frame2 = window.requestAnimationFrame(() => {
        const el = targetAppId !== null ? cardElementRefs.current.get(targetAppId) ?? null : null;
        const targetTop = getDesiredScrollTop(el);
        if (!isCardFocused(el) || (container && Math.abs(container.scrollTop - targetTop) > 8)) {
          alignToFirstNewCard();
        }
      });
    });

    return () => {
      window.cancelAnimationFrame(frame1);
      if (frame2) {
        window.cancelAnimationFrame(frame2);
      }
    };
  }, [visibleGames]);

  // Restore focus to a neighboring card after removing a game from Wishlist.
  useLayoutEffect(() => {
    const nextAppId = pendingRemoveFocusAppIdRef.current;
    if (nextAppId === null) return;
    pendingRemoveFocusAppIdRef.current = null;
    const frame = window.requestAnimationFrame(() => {
      const cardEl = cardElementRefs.current.get(nextAppId) ?? null;
      const navHandle = cardNavRefs.current.get(nextAppId) ?? null;
      if (cardEl || navHandle) {
        focusGamepadElement(navHandle, cardEl);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [visibleGames]);

  const handleLoadMore = () => {
    const container = scrollContainerRef.current;
    const savedScrollTop = container ? container.scrollTop : uiStateCache.scrollTop;
    const prevVisibleCount = visibleGames.length;
    const targetAppId = filteredGames[prevVisibleCount]?.appId ?? null;

    pendingLoadMoreRef.current = {
      prevVisibleCount,
      targetAppId,
      savedScrollTop,
    };

    // Blur Load More before rows are inserted above it so the browser does not
    // auto-scroll to keep the shifted button in view.
    const activeEl = container?.ownerDocument?.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== container?.ownerDocument?.body) {
      activeEl.blur?.();
    }

    setVisibleLimit((prev) => prev + PAGE_SIZE);
  };

  const summary = useMemo(() => summarizeWishlist(games), [games]);
  const wishlistAppIds = useMemo(() => games.map((g) => g.appId), [games]);

  const mergeHltbUpdates = useCallback((updates: Record<string, HltbData>) => {
    setGames((prev) =>
      prev.map((g) => {
        const next = updates[String(g.appId)];
        return next ? { ...g, hltb: next } : g;
      })
    );
  }, []);

  const mergeMetacriticUpdates = useCallback(
    (updates: Record<string, { score: number | null; url: string | null; loaded: boolean }>) => {
      setGames((prev) =>
        prev.map((g) => {
          const next = updates[String(g.appId)];
          return next
            ? {
                ...g,
                metacriticScore: next.score,
                metacriticUrl: next.url,
                metacriticLoaded: next.loaded,
              }
            : g;
        })
      );
    },
    []
  );

  const activeWishlistCards =
    activeTab === "calendar" && calendarSubTab === "recent" ? recentGames : visibleGames;

  // Polite background HLTB fetching for visible cards lacking HLTB data
  useEffect(() => {
    if (!settings.autoFetchHltb || settings.hltbDisplay === "off" || loading) {
      return;
    }

    const candidates = activeWishlistCards
      .filter(
        (g) =>
          g.appId > 0 &&
          g.name &&
          g.hltb === null &&
          !g.isComingSoon &&
          !hltbInflightRef.current.has(g.appId)
      )
      .slice(0, HLTB_BATCH_SIZE);

    if (candidates.length === 0) return;

    let cancelled = false;
    const gen = loadGenRef.current;
    for (const c of candidates) {
      hltbInflightRef.current.add(c.appId);
    }

    const payload = candidates.map((c) => ({ appId: c.appId, name: c.name }));
    call<[{ appId: number; name: string }[]], { results: Record<string, HltbData> }>(
      "fetch_hltb_batch",
      payload
    )
      .then((res) => {
        if (cancelled || gen !== loadGenRef.current) return;
        if (res && res.results && Object.keys(res.results).length > 0) {
          mergeHltbUpdates(res.results);
        }
      })
      .catch(() => {
        // Ignore non-fatal background HLTB error
      });

    return () => {
      cancelled = true;
    };
  }, [activeWishlistCards, settings.autoFetchHltb, settings.hltbDisplay, loading, mergeHltbUpdates]);

  const mcTrackableReleasedGames = useMemo(
    () => releasedGames.filter((g) => g.appId > 0),
    [releasedGames]
  );
  const mcLoadedReleasedCount = useMemo(
    () => mcTrackableReleasedGames.filter((g) => g.metacriticLoaded).length,
    [mcTrackableReleasedGames]
  );

  // Polite background Metacritic fetching: visible games first, full list when MC filter/sort is active
  useEffect(() => {
    if (loading || games.length === 0) {
      return;
    }

    const visibleCandidates = activeWishlistCards
      .filter(
        (g) =>
          g.appId > 0 &&
          !g.isComingSoon &&
          !g.metacriticLoaded &&
          !mcInflightRef.current.has(g.appId)
      )
      .map((g) => g.appId);

    const needsFullScan = filters.minMetacritic > 0 || sortMode === "metacritic";
    const fullScanCandidates = needsFullScan
      ? mcTrackableReleasedGames
          .filter((g) => !g.metacriticLoaded && !mcInflightRef.current.has(g.appId))
          .map((g) => g.appId)
      : [];

    const batchIds = (visibleCandidates.length > 0 ? visibleCandidates : fullScanCandidates).slice(
      0,
      MC_BATCH_SIZE
    );
    if (batchIds.length === 0) return;

    let cancelled = false;
    const gen = loadGenRef.current;
    for (const id of batchIds) {
      mcInflightRef.current.add(id);
    }

    call<
      [number[]],
      { results: Record<string, { score: number | null; url: string | null; loaded: boolean }> }
    >("fetch_metacritic_batch", batchIds)
      .then((res) => {
        if (cancelled || gen !== loadGenRef.current) return;
        if (res && res.results && Object.keys(res.results).length > 0) {
          mergeMetacriticUpdates(res.results);
        }
      })
      .catch(() => {
        // Ignore non-fatal background Metacritic error
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeWishlistCards,
    mcTrackableReleasedGames,
    games.length,
    filters.minMetacritic,
    sortMode,
    loading,
    mergeMetacriticUpdates,
  ]);

  const handleOpenSearch = () => {
    if (activeTab === "hot_deals" && discoverSubTab === "collections") {
      showModal(
        <SearchModal
          initialQuery={collectionsSearchQuery}
          title="Search Collections"
          onApply={(q) => setCollectionsSearchQuery(q)}
        />
      );
      return;
    }
    if (activeTab === "hot_deals") {
      showModal(
        <SearchModal
          initialQuery={hotDealsFilters.searchQuery}
          title="Search Discover"
          onApply={(q) => setHotDealsFilters((prev) => ({ ...prev, searchQuery: q }))}
        />
      );
      return;
    }
    showModal(
      <SearchModal
        initialQuery={filters.searchQuery}
        onApply={(q) => setFilters((prev) => ({ ...prev, searchQuery: q }))}
      />
    );
  };

  const handleOpenFilters = () => {
    if (activeTab === "hot_deals") {
      showModal(
        <FiltersModal
          mode="hot_deals"
          initialFilters={hotDealsFilters}
          country={country}
          itadConfigured
          showFamilyOption={familyLibrary.inFamily || hotDealsIncludeFamily}
          initialIncludeFamilyGames={hotDealsIncludeFamily}
          gamesForCount={hotDealsUnexcludedRef.current}
          nowEpochSec={nowEpochSec}
          onApply={(nextFilters, nextIncludeFamily) => {
            if (
              typeof nextIncludeFamily === "boolean" &&
              nextIncludeFamily !== hotDealsIncludeFamily
            ) {
              uiStateCache.hotDealsScrollTop = 0;
              uiStateCache.hotDealsLastAppId = null;
              setHotDealsIncludeFamily(nextIncludeFamily);
            }
            setHotDealsFilters(nextFilters);
          }}
        />
      );
      return;
    }

    showModal(
      <FiltersModal
        mode="wishlist"
        initialFilters={filters}
        country={country}
        itadConfigured={itadConfigured}
        showFamilyOption={summary.inFamilyCount > 0 || (filters.familyFilter ?? "all") !== "all"}
        gamesForCount={gamesWithFamily}
        nowEpochSec={nowEpochSec}
        onApply={(nextFilters) => setFilters(nextFilters)}
      />
    );
  };

  const executeRemoveFromWishlist = useCallback(
    async (game: WishlistGame) => {
      if (removingAppIdsRef.current.has(game.appId)) return;
      removingAppIdsRef.current.add(game.appId);
      try {
        const res = await removeAppFromSteamWishlist(game.appId);
        if (res.synced) {
          const idx = visibleGames.findIndex((g) => g.appId === game.appId);
          if (idx >= 0) {
            const neighbor = visibleGames[idx + 1] ?? visibleGames[idx - 1] ?? null;
            pendingRemoveFocusAppIdRef.current = neighbor ? neighbor.appId : null;
          }
          setGames((prev) => {
            const next = prev.filter((g) => g.appId !== game.appId);
            uiStateCache.games = next;
            return next;
          });
          toaster.toast({
            title: "Wishlist Browser",
            body: `Removed "${game.name}" from your Steam Wishlist.`,
          });
        } else {
          const detail = res.debug ? ` (${res.debug})` : "";
          toaster.toast({
            title: "Wishlist Browser",
            body: `Could not remove "${game.name}" from wishlist${detail}.`,
          });
        }
      } finally {
        removingAppIdsRef.current.delete(game.appId);
      }
    },
    [visibleGames]
  );

  const handleRequestRemoveFromWishlist = useCallback(
    (game: WishlistGame) => {
      if (removingAppIdsRef.current.has(game.appId)) return;
      showModal(
        <ConfirmModal
          strTitle="Remove from Wishlist?"
          strDescription={`Are you sure you want to remove "${game.name}" from your Steam Wishlist?`}
          strOKButtonText="Remove"
          strCancelButtonText="Cancel"
          bDestructiveWarning
          onOK={() => {
            void executeRemoveFromWishlist(game);
          }}
        />
      );
    },
    [executeRemoveFromWishlist]
  );

  const handleOpenDetails = (
    game: WishlistGame,
    extraCallbacks?: {
      onHltbLoaded?: (appId: number, hltb: HltbData) => void;
      onMetacriticLoaded?: (
        appId: number,
        mc: { score: number | null; url: string | null; loaded: boolean }
      ) => void;
    },
    canRemoveFromWishlist?: boolean
  ) => {
    const allowRemove =
      typeof canRemoveFromWishlist === "boolean"
        ? canRemoveFromWishlist
        : activeTab !== "hot_deals";
    showModal(
      <GameDetailModal
        game={game}
        country={country}
        familyName={familyLibrary.familyName}
        onRequestRemoveFromWishlist={allowRemove ? handleRequestRemoveFromWishlist : undefined}
        onHltbLoaded={(appId, hltb) => {
          mergeHltbUpdates({ [String(appId)]: hltb });
          extraCallbacks?.onHltbLoaded?.(appId, hltb);
        }}
        onMetacriticLoaded={(appId, mc) => {
          mergeMetacriticUpdates({ [String(appId)]: mc });
          extraCallbacks?.onMetacriticLoaded?.(appId, mc);
        }}
      />
    );
  };

  const handleGameWishlistedFromHotDeals = useCallback((game: WishlistGame) => {
    setGames((prev) => {
      if (prev.some((g) => g.appId === game.appId)) return prev;
      const next = [
        {
          ...game,
          dateAdded: Math.floor(Date.now() / 1000),
          wishlistOrder: prev.length,
        },
        ...prev,
      ];
      uiStateCache.games = next;
      return next;
    });
  }, []);

  const wishlistActiveModalCount = useMemo(
    () => countActiveModalFilters(filters, { mode: "wishlist" }),
    [filters]
  );
  const wishlistActiveTags = useMemo(
    () => getActiveFilterTags(filters, { mode: "wishlist", country }),
    [filters, country]
  );
  const hasActiveFilters = wishlistActiveModalCount > 0 || filters.searchQuery.trim().length > 0;

  const hotDealsActiveModalCount = useMemo(
    () =>
      countActiveModalFilters(hotDealsFilters, {
        mode: "hot_deals",
        includeFamilyGames: hotDealsIncludeFamily,
      }),
    [hotDealsFilters, hotDealsIncludeFamily]
  );
  const hotDealsActiveTags = useMemo(
    () =>
      getActiveFilterTags(hotDealsFilters, {
        mode: "hot_deals",
        country,
        includeFamilyGames: hotDealsIncludeFamily,
      }),
    [hotDealsFilters, country, hotDealsIncludeFamily]
  );
  const hasActiveHotDealsFilters =
    hotDealsActiveModalCount > 0 || hotDealsFilters.searchQuery.trim().length > 0;

  const resetFilters = () => {
    uiStateCache.scrollTop = 0;
    setFilters(createResetFilters());
  };

  const resetHotDealsFilters = useCallback(() => {
    uiStateCache.hotDealsScrollTop = 0;
    uiStateCache.hotDealsLastAppId = null;
    setHotDealsIncludeFamily(false);
    setHotDealsFilters(createResetFilters());
  }, []);

  const handleRemoveFilterTag = (key: ActiveFilterKey) => {
    if (activeTab === "hot_deals") {
      if (key === "includeFamilyGames") {
        uiStateCache.hotDealsScrollTop = 0;
        uiStateCache.hotDealsLastAppId = null;
        setHotDealsIncludeFamily(false);
      } else {
        setHotDealsFilters((prev) => clearSingleFilter(prev, key));
      }
      return;
    }
    setFilters((prev) => clearSingleFilter(prev, key));
  };

  const currentSearchQuery =
    activeTab === "hot_deals" ? hotDealsFilters.searchQuery.trim() : filters.searchQuery.trim();
  const currentModalFilterCount =
    activeTab === "hot_deals" ? hotDealsActiveModalCount : wishlistActiveModalCount;
  const currentActiveTags =
    activeTab === "hot_deals" ? hotDealsActiveTags : wishlistActiveTags;
  const currentHasAnyFilters =
    activeTab === "hot_deals" ? hasActiveHotDealsFilters : hasActiveFilters;

  return (
    <div
      className="dwb-page"
      data-dcc-ignore="true"
      data-dlp-ignore="true"
      style={{
        position: "fixed",
        inset: 0,
        background: "linear-gradient(180deg, #131b26 0%, #0d1219 100%)",
        color: "#ffffff",
      }}
    >
      {/* Suppress decky-library-preview hover popups while Wishlist Browser is open. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-hidden="true"
        data-dlp-ignore="true"
        style={{
          position: "fixed",
          top: 0,
          left: 0,
          width: "1px",
          height: "1px",
          opacity: 0,
          pointerEvents: "none",
        }}
      />
      <style>{PAGE_CSS}</style>
      <Focusable
        ref={scrollContainerRef}
        onScroll={(e) => {
          const top = (e.currentTarget as HTMLDivElement).scrollTop;
          if (activeTab === "hot_deals") {
            if (discoverSubTab === "collections") {
              if (!selectedCollection) {
                uiStateCache.collectionsScrollTop = top;
              }
            } else {
              uiStateCache.hotDealsScrollTop = top;
            }
          } else if (activeTab === "calendar") {
            if (calendarSubTab === "recent") {
              uiStateCache.recentScrollTop = top;
            } else {
              uiStateCache.calendarScrollTop = top;
            }
          } else {
            uiStateCache.scrollTop = top;
          }
        }}
        flow-children="column"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: "48px",
          overflowY: "auto",
          overflowX: "hidden",
          overflowAnchor: "none",
          scrollPaddingTop: "60px",
          scrollPaddingBottom: "32px",
          padding: "54px 28px 36px",
          boxSizing: "border-box",
        }}
      >

      {/* Top Header */}
      <Focusable
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "14px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <DialogButton
            onClick={() => Navigation.NavigateBack()}
            style={{
              width: "auto",
              minWidth: "90px",
              padding: "8px 14px",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <FaArrowLeft size={12} /> Back
          </DialogButton>

          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <FaHeart color="#66c0f4" size={20} />
            <span style={{ fontSize: "24px", fontWeight: 800, letterSpacing: "0.2px" }}>
              Wishlist Browser
            </span>
          </div>

          {activeTab === "hot_deals" && discoverSubTab === "collections" ? (
            !collectionsSummary.loading && (
              <span
                style={{
                  fontSize: "12px",
                  color: "#c6d4df",
                  backgroundColor: "rgba(255,255,255,0.07)",
                  padding: "4px 10px",
                  borderRadius: "999px",
                }}
              >
                {collectionsSummary.selectedName
                  ? `${collectionsSummary.selectedName} · ${collectionsSummary.selectedMissingCount} missing · ${country}`
                  : `${collectionsSummary.franchiseCount} franchises · ${collectionsSummary.developerCount} developers · ${collectionsSummary.ownedCount} owned · ${country}`}
              </span>
            )
          ) : activeTab === "hot_deals" ? (
            !hotDealsSummary.loading &&
            !hotDealsSummary.needsItadKey && (
              <span
                style={{
                  fontSize: "12px",
                  color: "#c6d4df",
                  backgroundColor: "rgba(255,255,255,0.07)",
                  padding: "4px 10px",
                  borderRadius: "999px",
                }}
              >
                {hasActiveHotDealsFilters
                  ? `${hotDealsSummary.visibleCount} of ${hotDealsSummary.loadedCount} deals`
                  : `${hotDealsSummary.loadedCount} deals`}
                {hotDealsSummary.excludedCount > 0
                  ? ` · ${hotDealsSummary.excludedCount} hidden`
                  : ""}
                {` · ${country}`}
                {hotDealsFilters.minMetacritic > 0 &&
                hotDealsSummary.mcLoadedCount < hotDealsSummary.loadedCount
                  ? ` · Scanning MC ${hotDealsSummary.mcLoadedCount}/${hotDealsSummary.loadedCount}`
                  : ""}
              </span>
            )
          ) : (
            games.length > 0 && (
              <span
                style={{
                  fontSize: "12px",
                  color: "#c6d4df",
                  backgroundColor: "rgba(255,255,255,0.07)",
                  padding: "4px 10px",
                  borderRadius: "999px",
                }}
              >
                {summary.total} games · {summary.onSaleCount} on sale
                {itadConfigured ? ` · ${summary.historicalLowCount} at all-time low` : ""}
                {summary.inFamilyCount > 0 ? ` · ${summary.inFamilyCount} in family` : ""}
                {` · ${country}`}
                {(filters.minMetacritic > 0 || sortMode === "metacritic") &&
                mcLoadedReleasedCount < mcTrackableReleasedGames.length
                  ? ` · Scanning MC ${mcLoadedReleasedCount}/${mcTrackableReleasedGames.length}`
                  : ""}
              </span>
            )
          )}
        </div>

        <DialogButton
          onClick={() => {
            if (activeTab === "hot_deals") {
              if (discoverSubTab === "collections") {
                setCollectionsRefreshNonce((n) => n + 1);
              } else {
                setHotDealsRefreshNonce((n) => n + 1);
              }
            } else {
              loadWishlist(true);
            }
          }}
          disabled={refreshing || loading}
          style={{
            width: "auto",
            minWidth: "120px",
            padding: "8px 14px",
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <FaSync size={12} /> {refreshing ? "Refreshing..." : "Refresh"}
        </DialogButton>
      </Focusable>

      {/* Merged Navigation Tabs + Compact Controls */}
      <Focusable
        className="dwb-tab-bar"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        style={{
          marginBottom:
            activeTab === "hot_deals" || activeTab === "calendar"
              ? "10px"
              : currentHasAnyFilters
                ? "10px"
                : "14px",
        }}
      >
        <div className="dwb-tab-group">
          <Focusable
            className={`dwb-chip ${activeTab === "wishlist" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setActiveTab("wishlist")}
            onClick={() => setActiveTab("wishlist")}
          >
            <FaHeart size={11} /> Wishlist ({releasedGames.length})
          </Focusable>

          <Focusable
            className={`dwb-chip ${activeTab === "hot_deals" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setActiveTab("hot_deals")}
            onClick={() => setActiveTab("hot_deals")}
          >
            <FaCompass size={11} color={activeTab === "hot_deals" ? "#66c0f4" : undefined} />{" "}
            Discover
          </Focusable>

          <Focusable
            className={`dwb-chip ${activeTab === "calendar" ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => setActiveTab("calendar")}
            onClick={() => setActiveTab("calendar")}
          >
            <FaCalendarAlt size={11} /> Release Calendar
          </Focusable>
        </div>

        {(activeTab === "wishlist" ||
          (activeTab === "hot_deals" && discoverSubTab === "deals")) && (
          <div className="dwb-tab-group">
            <Focusable
              className={`dwb-chip ${currentSearchQuery ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={handleOpenSearch}
              onClick={handleOpenSearch}
              style={{ maxWidth: "120px" }}
            >
              <FaSearch size={11} style={{ flexShrink: 0 }} />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {currentSearchQuery ? `"${currentSearchQuery}"` : "Search"}
              </span>
            </Focusable>

            <Focusable
              className={`dwb-chip ${currentModalFilterCount > 0 ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={handleOpenFilters}
              onClick={handleOpenFilters}
            >
              <FaFilter size={11} />
              <span>Filters</span>
              {currentModalFilterCount > 0 && (
                <span className="dwb-filter-badge">{currentModalFilterCount}</span>
              )}
            </Focusable>

            <div className="dwb-sort-dropdown">
              {activeTab === "hot_deals" ? (
                <Dropdown
                  key="hot-deals-sort"
                  rgOptions={HOT_DEALS_SORT_OPTIONS}
                  selectedOption={hotDealsSort}
                  onChange={(opt) => {
                    if (opt?.data && opt.data !== hotDealsSort) {
                      uiStateCache.hotDealsScrollTop = 0;
                      uiStateCache.hotDealsLastAppId = null;
                      setHotDealsSort(opt.data as HotDealsSortMode);
                    }
                  }}
                />
              ) : (
                <Dropdown
                  key="wishlist-sort"
                  rgOptions={SORT_OPTIONS}
                  selectedOption={sortMode}
                  onChange={(opt) => {
                    if (opt?.data) {
                      uiStateCache.sortCustomized = true;
                      setSortMode(opt.data as SortMode);
                    }
                  }}
                />
              )}
            </div>
          </div>
        )}

        {activeTab === "hot_deals" &&
          discoverSubTab === "collections" &&
          selectedCollection === null && (
            <div className="dwb-tab-group">
              <Focusable
                className={`dwb-chip ${collectionsSearchQuery.trim() ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={handleOpenSearch}
                onClick={handleOpenSearch}
                style={{ maxWidth: "120px" }}
              >
                <FaSearch size={11} style={{ flexShrink: 0 }} />
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {collectionsSearchQuery.trim() ? `"${collectionsSearchQuery.trim()}"` : "Search"}
                </span>
              </Focusable>

              {collectionsSearchQuery.trim() && (
                <Focusable
                  className="dwb-chip"
                  focusClassName="dwb-focused"
                  onActivate={() => setCollectionsSearchQuery("")}
                  onClick={() => setCollectionsSearchQuery("")}
                  title="Clear search"
                >
                  <FaTimes size={10} />
                </Focusable>
              )}

              <div className="dwb-sort-dropdown">
                <Dropdown
                  key="collections-sort"
                  rgOptions={COLLECTION_SORT_OPTIONS}
                  selectedOption={collectionsSort}
                  onChange={(opt) => {
                    if (opt?.data) {
                      setCollectionsSort(opt.data as CollectionSortMode);
                    }
                  }}
                />
              </div>
            </div>
          )}
      </Focusable>

      {/* Sub-Tab Strip for Discover (Deals / Collections) and Release Calendar (Upcoming / Recent) */}
      {activeTab === "hot_deals" && (
        <Focusable
          className="dwb-subtab-bar"
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{
            marginBottom:
              discoverSubTab === "deals" && hasActiveHotDealsFilters ? "10px" : "14px",
          }}
        >
          <div className="dwb-tab-group">
            <Focusable
              className={`dwb-chip ${discoverSubTab === "deals" ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => setDiscoverSubTab("deals")}
              onClick={() => setDiscoverSubTab("deals")}
            >
              <FaFire size={10} /> Deals
            </Focusable>

            <Focusable
              className={`dwb-chip ${discoverSubTab === "collections" ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => setDiscoverSubTab("collections")}
              onClick={() => setDiscoverSubTab("collections")}
            >
              <FaLayerGroup size={10} /> Collections
            </Focusable>
          </div>

          {discoverSubTab === "collections" && selectedCollection === null && (
            <div className="dwb-tab-group">
              <Focusable
                className={`dwb-chip ${collectionsKindFilter === "franchise" ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={() => setCollectionsKindFilter("franchise")}
                onClick={() => setCollectionsKindFilter("franchise")}
              >
                <FaLayerGroup size={10} /> Franchises ({collectionsSummary.franchiseCount})
              </Focusable>

              <Focusable
                className={`dwb-chip ${collectionsKindFilter === "developer" ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={() => setCollectionsKindFilter("developer")}
                onClick={() => setCollectionsKindFilter("developer")}
              >
                <FaCode size={10} /> Developers ({collectionsSummary.developerCount})
              </Focusable>

              <Focusable
                className={`dwb-chip ${collectionsKindFilter === "all" ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={() => setCollectionsKindFilter("all")}
                onClick={() => setCollectionsKindFilter("all")}
              >
                All ({collectionsSummary.totalCollections})
              </Focusable>

              <Focusable
                className={`dwb-chip ${collectionsOnlyWithMissing ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={() => setCollectionsOnlyWithMissing((v) => !v)}
                onClick={() => setCollectionsOnlyWithMissing((v) => !v)}
              >
                Hide Completed
              </Focusable>
            </div>
          )}
        </Focusable>
      )}

      {activeTab === "calendar" && (
        <Focusable
          className="dwb-subtab-bar"
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{ marginBottom: "14px" }}
        >
          <div className="dwb-tab-group">
            <Focusable
              className={`dwb-chip ${calendarSubTab === "upcoming" ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => setCalendarSubTab("upcoming")}
              onClick={() => setCalendarSubTab("upcoming")}
            >
              <FaCalendarAlt size={10} /> Upcoming ({unreleasedCount})
            </Focusable>

            <Focusable
              className={`dwb-chip ${calendarSubTab === "recent" ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => setCalendarSubTab("recent")}
              onClick={() => setCalendarSubTab("recent")}
            >
              <FaClock size={10} /> Recent · Last 30 Days ({recentGames.length})
            </Focusable>
          </div>
        </Focusable>
      )}

      {/* Slim Active Filters Strip (only visible when at least one filter or search is active) */}
      {(activeTab === "wishlist" ||
        (activeTab === "hot_deals" && discoverSubTab === "deals")) &&
        currentHasAnyFilters && (
        <Focusable
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "8px",
            backgroundColor: "rgba(0, 0, 0, 0.24)",
            border: "1px solid rgba(102, 192, 244, 0.2)",
            borderRadius: "8px",
            padding: "6px 10px",
            marginBottom: "14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
            <span style={{ fontSize: "11px", fontWeight: 700, color: "#8f98a0", marginRight: "2px" }}>
              Active:
            </span>

            {currentSearchQuery && (
              <Focusable
                className="dwb-active-tag"
                focusClassName="dwb-focused"
                onActivate={() =>
                  activeTab === "hot_deals"
                    ? setHotDealsFilters((prev) => ({ ...prev, searchQuery: "" }))
                    : setFilters((prev) => ({ ...prev, searchQuery: "" }))
                }
                onClick={() =>
                  activeTab === "hot_deals"
                    ? setHotDealsFilters((prev) => ({ ...prev, searchQuery: "" }))
                    : setFilters((prev) => ({ ...prev, searchQuery: "" }))
                }
              >
                <span>&ldquo;{currentSearchQuery}&rdquo;</span>
                <FaTimes size={9} />
              </Focusable>
            )}

            {currentActiveTags.map((tag) => (
              <Focusable
                key={tag.key}
                className="dwb-active-tag"
                focusClassName="dwb-focused"
                onActivate={() => handleRemoveFilterTag(tag.key)}
                onClick={() => handleRemoveFilterTag(tag.key)}
              >
                <span>{tag.label}</span>
                <FaTimes size={9} />
              </Focusable>
            ))}

            <Focusable
              className="dwb-active-tag dwb-active-tag-clear"
              focusClassName="dwb-focused"
              onActivate={activeTab === "hot_deals" ? resetHotDealsFilters : resetFilters}
              onClick={activeTab === "hot_deals" ? resetHotDealsFilters : resetFilters}
            >
              Clear All
            </Focusable>
          </div>

          {activeTab === "hot_deals" ? (
            !hotDealsSummary.loading &&
            !hotDealsSummary.needsItadKey && (
              <span style={{ fontSize: "11.5px", color: "#9eb4c8", whiteSpace: "nowrap" }}>
                Showing {hotDealsSummary.visibleCount} of {hotDealsSummary.loadedCount}
              </span>
            )
          ) : (
            releasedGames.length > 0 && (
              <span style={{ fontSize: "11.5px", color: "#9eb4c8", whiteSpace: "nowrap" }}>
                Showing {filteredGames.length} of {releasedGames.length}
              </span>
            )
          )}
        </Focusable>
      )}

      {activeTab === "hot_deals" ? (
        discoverSubTab === "collections" ? (
          <CollectionsTab
            wishlistAppIds={wishlistAppIds}
            familyLibrary={familyLibrary}
            country={country}
            settings={settings}
            hltbDisplay={settings.hltbDisplay}
            cardsPerRow={settings.cardsPerRow}
            refreshNonce={collectionsRefreshNonce}
            kindFilter={collectionsKindFilter}
            onKindFilterChange={setCollectionsKindFilter}
            sortMode={collectionsSort}
            searchQuery={collectionsSearchQuery}
            onlyWithMissing={collectionsOnlyWithMissing}
            onOnlyWithMissingChange={setCollectionsOnlyWithMissing}
            selectedCollection={selectedCollection}
            onSelectCollection={setSelectedCollection}
            gameSortMode={collectionGameSort}
            onGameSortModeChange={setCollectionGameSort}
            onSummaryChange={setCollectionsSummary}
            scrollContainerRef={scrollContainerRef}
            onOpenDetails={handleOpenDetails}
            onGameWishlisted={handleGameWishlistedFromHotDeals}
            onRequestRemoveFromWishlist={handleRequestRemoveFromWishlist}
            hideFilterBar
          />
        ) : (
          <HotDealsTab
            wishlistAppIds={wishlistAppIds}
            familyLibrary={familyLibrary}
            country={country}
            settings={settings}
            hltbDisplay={settings.hltbDisplay}
            cardsPerRow={settings.cardsPerRow}
            refreshNonce={hotDealsRefreshNonce}
            sortMode={hotDealsSort}
            filters={hotDealsFilters}
            includeFamilyGames={hotDealsIncludeFamily}
            hasActiveFilters={hasActiveHotDealsFilters}
            onResetFilters={resetHotDealsFilters}
            unexcludedItemsRef={hotDealsUnexcludedRef}
            onSummaryChange={setHotDealsSummary}
            scrollContainerRef={scrollContainerRef}
            onOpenDetails={handleOpenDetails}
            onGameWishlisted={handleGameWishlistedFromHotDeals}
          />
        )
      ) : activeTab === "calendar" ? (
        loading ? (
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
            <div style={{ fontSize: "15px", fontWeight: 600 }}>Loading your Steam Wishlist...</div>
          </div>
        ) : calendarSubTab === "recent" ? (
          <RecentReleasesTab
            games={recentGames}
            nowEpochSec={nowEpochSec}
            country={country}
            hltbDisplay={settings.hltbDisplay}
            cardsPerRow={settings.cardsPerRow}
            onOpenDetails={handleOpenDetails}
            onRequestRemoveFromWishlist={handleRequestRemoveFromWishlist}
          />
        ) : (
          <ReleaseCalendarTab
            sections={calendarSections}
            country={country}
            hltbDisplay={settings.hltbDisplay}
            cardsPerRow={settings.cardsPerRow}
            onOpenDetails={handleOpenDetails}
            onRequestRemoveFromWishlist={handleRequestRemoveFromWishlist}
          />
        )
      ) : (
        <>

      {/* Optional Setup / Warning Strips */}
      {!loading && !itadConfigured && games.length > 0 && (
        <div
          style={{
            backgroundColor: "rgba(102, 192, 244, 0.1)",
            border: "1px solid rgba(102, 192, 244, 0.3)",
            borderRadius: "8px",
            padding: "8px 14px",
            marginBottom: "12px",
            fontSize: "12px",
            color: "#c6d4df",
          }}
        >
          Tip: Add a free IsThereAnyDeal API key (from isthereanydeal.com/dev/app/) in Quick Access
          Menu → Wishlist Browser to unlock <strong>Historical Lows</strong> and multi-store deal
          comparisons.
        </div>
      )}

      {itadError && (
        <div
          style={{
            backgroundColor: "rgba(229, 115, 115, 0.14)",
            border: "1px solid rgba(229, 115, 115, 0.4)",
            borderRadius: "8px",
            padding: "8px 14px",
            marginBottom: "12px",
            fontSize: "12px",
            color: "#ffb4b4",
          }}
        >
          {itadError}
        </div>
      )}

      {/* Main Content */}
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
          <div style={{ fontSize: "15px" }}>Loading your Steam Wishlist & deals...</div>
        </div>
      ) : statusMessage ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "10px",
            padding: "28px",
            maxWidth: "620px",
            margin: "40px auto",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "17px", fontWeight: 700, marginBottom: "8px" }}>
            Wishlist Unavailable
          </div>
          <div style={{ fontSize: "13px", color: "#c6d4df", lineHeight: 1.5, marginBottom: "18px" }}>
            {statusMessage}
          </div>
          <Focusable style={{ display: "inline-flex", gap: "10px" }} flow-children="horizontal">
            <DialogButton onClick={() => loadWishlist(true)}>Retry</DialogButton>
          </Focusable>
        </div>
      ) : filteredGames.length === 0 ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "10px",
            padding: "28px",
            maxWidth: "560px",
            margin: "40px auto",
            textAlign: "center",
          }}
        >
          {releasedGames.length === 0 && unreleasedCount > 0 ? (
            <>
              <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
                No released games on your wishlist
              </div>
              <div style={{ fontSize: "13px", color: "#8f98a0", marginBottom: "16px" }}>
                All {unreleasedCount} wishlisted games are upcoming or TBA and can be viewed in the
                Release Calendar tab.
              </div>
              <DialogButton
                onClick={() => {
                  setCalendarSubTab("upcoming");
                  setActiveTab("calendar");
                }}
              >
                Open Release Calendar
              </DialogButton>
            </>
          ) : (
            <>
              <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
                No games match the current filters
              </div>
              <div style={{ fontSize: "13px", color: "#8f98a0", marginBottom: "16px" }}>
                {releasedGames.length} released games are on your wishlist
                {unreleasedCount > 0 ? ` (${unreleasedCount} upcoming in Release Calendar)` : ""}.
              </div>
              <DialogButton onClick={resetFilters}>Reset Filters</DialogButton>
            </>
          )}
        </div>
      ) : (
        <Focusable
          flow-children="column"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{ display: "flex", flexDirection: "column", gap: "16px" }}
        >
          {rows.map((rowGames, rowIdx) => (
            <Focusable
              key={`row-${rowIdx}`}
              flow-children="row"
              navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${settings.cardsPerRow}, minmax(0, 1fr))`,
                gap: "16px",
              }}
            >
              {rowGames.map((game) => {
                const deals = computeDealMetrics(game);
                const hltbText = formatHltbPill(game.hltb, settings.hltbDisplay);
                const releaseDateLabel = formatReleaseDateShort(
                  game.releaseDate,
                  game.releaseText
                );
                const hasMc =
                  game.metacriticScore !== null && game.metacriticScore !== undefined;
                const steamPriceStr = game.isFree
                  ? "Free"
                  : formatPrice(game.priceCents, country, game.formattedPrice) ||
                    "Price unavailable";
                const showItadPrice = Boolean(
                  deals.bestPriceSource === "itad" && game.itad?.current
                );
                const displayPriceStr =
                  showItadPrice && game.itad?.current
                    ? formatPrice(game.itad.current.priceCents, game.itad.current.currency)
                    : steamPriceStr;
                const displayOriginalPriceStr =
                  showItadPrice && game.itad?.current
                    ? game.itad.current.regularCents !== null &&
                      game.itad.current.priceCents !== null &&
                      game.itad.current.regularCents > game.itad.current.priceCents
                      ? formatPrice(game.itad.current.regularCents, game.itad.current.currency)
                      : null
                    : game.discountPct > 0 && game.formattedOriginalPrice
                      ? game.formattedOriginalPrice
                      : null;
                const isDiscounted = Boolean(
                  displayOriginalPriceStr ||
                    (showItadPrice ? (game.itad?.current?.cut ?? 0) > 0 : game.discountPct > 0)
                );
                const lowest = game.itad?.lowest;

                return (
                  <Focusable
                    key={game.appId}
                    ref={(el) => {
                      if (el) {
                        cardElementRefs.current.set(game.appId, el);
                      } else {
                        cardElementRefs.current.delete(game.appId);
                      }
                    }}
                    className={`dwb-card ${DCC_IGNORE_CLASS}`}
                    focusClassName="dwb-focused"
                    onOKActionDescription="Deals & Details"
                    onSecondaryActionDescription="Open Steam Store"
                    onSecondaryButton={() => openSteamStorePage(game.appId)}
                    onOptionsActionDescription="Remove from Wishlist"
                    onOptionsButton={() => handleRequestRemoveFromWishlist(game)}
                    onActivate={() => handleOpenDetails(game)}
                    onClick={() => handleOpenDetails(game)}
                    {...({
                      "data-dcc-ignore": "true",
                      navRef: (handle: any) => {
                        if (handle) {
                          cardNavRefs.current.set(game.appId, handle);
                        } else {
                          cardNavRefs.current.delete(game.appId);
                        }
                      },
                    } as Record<string, unknown>)}
                  >
                    {/* Cover Image */}
                    <div
                      className={`dwb-card-cover ${DCC_IGNORE_CLASS}`}
                      data-dcc-ignore="true"
                      style={{
                        position: "relative",
                        width: "100%",
                        aspectRatio: "460 / 215",
                        backgroundColor: "#101720",
                        overflow: "hidden",
                      }}
                    >
                      <img
                        src={game.headerImage}
                        alt={game.name}
                        loading="lazy"
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "cover",
                          display: "block",
                        }}
                      />

                      <div
                        style={{
                          position: "absolute",
                          top: "8px",
                          left: "8px",
                          right: "8px",
                          display: "flex",
                          alignItems: "flex-start",
                          gap: "6px",
                        }}
                      >
                        {/* Top-left Historical Low badge */}
                        {(deals.isHistoricalLow || deals.isNearHistoricalLow) && (
                          <span
                            style={{
                              minWidth: 0,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              backgroundColor: deals.isHistoricalLow
                                ? "#ffd75e"
                                : "rgba(255, 215, 94, 0.9)",
                              color: "#1a1400",
                              fontSize: "10px",
                              fontWeight: deals.isHistoricalLow ? 800 : 700,
                              padding: "2px 6px",
                              borderRadius: "4px",
                            }}
                          >
                            {deals.isHistoricalLow ? "★ ALL-TIME LOW" : "NEAR LOW"}
                          </span>
                        )}

                        {/* Top-right Discount badge */}
                        {deals.bestDiscountPct > 0 && (
                          <span
                            title={
                              deals.bestDiscountSource === "itad"
                                ? `Third-party deal (${deals.bestDiscountShopName})`
                                : "Steam discount"
                            }
                            style={{
                              flexShrink: 0,
                              marginLeft: "auto",
                              backgroundColor: "#4c6b22",
                              color: "#beee11",
                              border: "none",
                              fontSize: "11px",
                              fontWeight: 800,
                              padding: "2px 6px",
                              borderRadius: "4px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              whiteSpace: "nowrap",
                              boxSizing: "border-box",
                            }}
                          >
                            {deals.bestDiscountSource === "itad" ? (
                              <ItadIcon size={10} color="currentColor" />
                            ) : (
                              <FaSteam size={10} style={{ flexShrink: 0 }} />
                            )}
                            <span>-{deals.bestDiscountPct}%</span>
                          </span>
                        )}
                      </div>

                      {/* Bottom-left Steam Family badge */}
                      {(game.familyCopies ?? 0) > 0 && (
                        <span
                          style={{
                            position: "absolute",
                            bottom: "8px",
                            left: "8px",
                            backgroundColor: "rgba(18, 42, 66, 0.92)",
                            color: "#8ed1fc",
                            border: "1px solid rgba(102, 192, 244, 0.65)",
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: "4px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            whiteSpace: "nowrap",
                          }}
                        >
                          <FaUsers size={10} />
                          <span>{formatFamilyBadgeLabel(game.familyCopies ?? 0)}</span>
                        </span>
                      )}

                      {/* Bottom-right Controller + Deck compatibility badge */}
                      <DeckCompatBadge
                        category={game.deckCategory}
                        controllerSupport={game.controllerSupport}
                      />
                    </div>

                    {/* Body */}
                    <div
                      style={{
                        padding: "10px 12px 12px",
                        display: "flex",
                        flexDirection: "column",
                        gap: "7px",
                        flex: 1,
                        minWidth: 0,
                        justifyContent: "space-between",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "14px",
                          fontWeight: 700,
                          color: "#ffffff",
                          lineHeight: 1.25,
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {game.name}
                      </div>

                      {/* Lowest Price Row (Steam or ITAD) */}
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "baseline",
                            flexWrap: "wrap",
                            rowGap: "3px",
                            columnGap: "8px",
                            minWidth: 0,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "5px",
                              minWidth: 0,
                            }}
                          >
                            {showItadPrice ? (
                              <ItadIcon size={12} />
                            ) : (
                              <FaSteam size={12} color="#66c0f4" style={{ flexShrink: 0 }} />
                            )}
                            <span
                              style={{
                                fontSize: "15px",
                                fontWeight: 800,
                                color: isDiscounted ? "#beee11" : "#ffffff",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {displayPriceStr}
                            </span>
                            {displayOriginalPriceStr && (
                              <span
                                style={{
                                  fontSize: "11px",
                                  color: "#76808c",
                                  textDecoration: "line-through",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {displayOriginalPriceStr}
                              </span>
                            )}
                          </div>

                          {lowest && lowest.priceCents !== null && (
                            <span
                              style={{
                                fontSize: "11px",
                                color: "#8f98a0",
                                whiteSpace: "nowrap",
                                flexShrink: 0,
                              }}
                            >
                              Low: {formatPrice(lowest.priceCents, lowest.currency)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Footer Metadata: Reviews + Release Date + MC + HLTB */}
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          rowGap: "5px",
                          columnGap: "6px",
                          paddingTop: "6px",
                          borderTop: "1px solid rgba(255,255,255,0.06)",
                          fontSize: "11px",
                          minWidth: 0,
                        }}
                      >
                        <span
                          style={{
                            color: getReviewColor(game.reviewPercent),
                            fontWeight: 600,
                            whiteSpace: "nowrap",
                          }}
                        >
                          {game.reviewPercent !== null
                            ? `${game.reviewPercent}% (${formatReviewCount(game.reviewCount)})`
                            : game.isComingSoon
                              ? game.releaseText || "Upcoming"
                              : "No reviews"}
                        </span>

                        {releaseDateLabel && (
                          <span
                            style={{
                              color: "#8f98a0",
                              fontWeight: 500,
                              whiteSpace: "nowrap",
                            }}
                          >
                            {releaseDateLabel}
                          </span>
                        )}

                        {(hasMc || hltbText) && (
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              flexWrap: "wrap",
                              gap: "5px",
                              minWidth: 0,
                            }}
                          >
                            {hasMc && (
                              <span
                                style={{
                                  backgroundColor: "rgba(0, 0, 0, 0.35)",
                                  color: getMetacriticColor(game.metacriticScore!),
                                  border: `1px solid ${getMetacriticColor(game.metacriticScore!)}`,
                                  padding: "1px 5px",
                                  borderRadius: "4px",
                                  fontWeight: 700,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                MC {game.metacriticScore}
                              </span>
                            )}
                            {hltbText && (
                              <span
                                style={{
                                  backgroundColor: "rgba(102, 192, 244, 0.16)",
                                  color: "#9fd6f9",
                                  padding: "2px 6px",
                                  borderRadius: "4px",
                                  fontWeight: 600,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                ⏱ {hltbText}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </Focusable>
                );
              })}
            </Focusable>
          ))}

          {filteredGames.length > visibleGames.length && (
            <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
              <DialogButton
                onClick={handleLoadMore}
                style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
              >
                Load More ({visibleGames.length} of {filteredGames.length})
              </DialogButton>
            </Focusable>
          )}
        </Focusable>
      )}
        </>
      )}
      </Focusable>
    </div>
  );
};
