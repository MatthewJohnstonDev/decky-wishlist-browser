import { focusGamepadElement } from "./gamepadFocus";
import { DEFAULT_SETTINGS, DEFAULT_VIEW } from "./types";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  GamepadButton,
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
  FaDice,
  FaFolder,
  FaFilter,
  FaFire,
  FaHeart,
  FaSearch,
  FaSync,
  FaSlidersH,
  FaTimes,
} from "react-icons/fa";
import { CollectionsModal } from "./CollectionsModal";
import { collectionGames, randomGame, readOrganizer, storageKey, type Organizer, type Selection } from "./collections";
import { FiltersModal } from "./FiltersModal";
import { useCardMetadata, useMetadataUpdates } from "./metadata";
import { ViewModal } from "./ViewModal";
import { CARD_CSS, GameCard } from "./GameCard";
import { browserDownOrRight } from "./browserNavigation";
import { GameDetailsPage } from "./GameDetailsPage";
import { HOT_DEALS_SORT_OPTIONS, HotDealsTab, type HotDealsSummary } from "./HotDealsTab";
import { RecentReleasesTab } from "./RecentReleasesTab";
import { ReleaseCalendarTab } from "./ReleaseCalendarTab";
import { SearchModal } from "./SearchModal";
import {
  detectCountryCode,
  detectCurrentSteamId,
  enrichFamilyCopyCountsForApps,
  fetchSteamFamilyLibrary,
  openSteamStorePage,
  readClientFamilyLibrary,
  readClientWishlistAppIds,
  removeAppFromSteamWishlist,
} from "./steamClient";
import type {
  BrowserTab,
  CalendarSubTab,
  DiscoverDetails,
  HotDealsSortMode,
  SortMode,
  SteamFamilyLibrary,
  WishlistFilters,
  WishlistGame,
  WishlistResponse,
  WishlistSettings,
} from "./types";
import {
  applyWishlistResponseToCache,
  createResetFilters,
  getWishlistRequestKey,
  uiStateCache,
  WISHLIST_CACHE_TTL_MS,
} from "./uiStateCache";
import {
  chunkIntoRows,
  clearSingleFilter,
  computeLoadMoreScrollTop,
  countActiveModalFilters,
  filterAndSortWishlist,
  getActiveFilterTags,
  getRecentWishlistReleases,
  groupWishlistCalendar,
  isUnreleasedGame,
  summarizeWishlist,
  type ActiveFilterKey,
} from "./utils";

const PAGE_SIZE = 30;

const SORT_OPTIONS: { data: SortMode; label: string }[] = [
  { data: "discount", label: "Sort: Discount" },
  { data: "savings", label: "Sort: Savings" },
  { data: "priority", label: "Sort: Priority" },
  { data: "price_asc", label: "Sort: Price (Low → High)" },
  { data: "best_buys", label: "Sort: Best Buys" },
  { data: "ending_soon", label: "Sort: Ending Soon" },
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
    contain: layout style;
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
  ${CARD_CSS}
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
  /* Two lines of counters fit within the header, even during metadata scans. */
  .dwb-summary {
    min-width: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    font-size: 12px;
    line-height: 16px;
    color: #c6d4df;
    background: rgba(255,255,255,0.07);
    padding: 0 10px;
    border-block: 4px solid transparent;
    border-radius: 12px;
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
  .dwb-bumper {
    flex: none;
    padding: 2px 7px;
    border: 1.5px solid currentColor;
    border-radius: 10px 4px 4px 4px;
    color: #c6d4df;
    font-size: 12px;
    font-weight: 700;
    line-height: 1.1;
    user-select: none;
    pointer-events: none;
  }
  .dwb-bumper:last-child { border-radius: 4px 10px 4px 4px; }
  @media (max-width: 1120px) {
    .dwb-tab-bar { flex-wrap: wrap; }
    .dwb-tab-bar .dwb-tab-group { flex-wrap: wrap; }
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

const PageStyles = React.memo(() => <style>{PAGE_CSS}</style>);

export const WishlistPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<BrowserTab>(() => uiStateCache.activeTab);
  const [calendarSubTab, setCalendarSubTab] = useState<CalendarSubTab>(
    () => uiStateCache.calendarSubTab
  );
  const [settings, setSettings] = useState<WishlistSettings>(
    () => uiStateCache.settings ?? DEFAULT_SETTINGS
  );
  const [games, setGames] = useState<WishlistGame[]>(() => uiStateCache.games);
  const view = settings.cardView ?? DEFAULT_VIEW;
  const columns = view.layout === "list" ? 1 : settings.cardsPerRow;
  const [loading, setLoading] = useState(() => uiStateCache.games.length === 0);
  const [refreshing, setRefreshing] = useState(false);
  const [metadataReady, setMetadataReady] = useState(false);
  const [detailsPage, setDetailsPage] = useState<React.ReactElement | null>(null);
  const [country, setCountry] = useState(() => uiStateCache.country);
  const [itadConfigured, setItadConfigured] = useState(() => uiStateCache.itadConfigured);
  const [itadError, setItadError] = useState<string | null>(() => uiStateCache.itadError);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>(() => uiStateCache.sortMode);
  const [visibleLimit, setVisibleLimit] = useState(() => uiStateCache.visibleLimit);
  const [hotDealsRefreshNonce, setHotDealsRefreshNonce] = useState(0);
  const [familyLibrary, setFamilyLibrary] = useState<SteamFamilyLibrary>(
    () => uiStateCache.familyLibrary ?? readClientFamilyLibrary()
  );

  const [organizerKey] = useState(() => storageKey(detectCurrentSteamId()));
  const [organizer, setOrganizer] = useState(() => readOrganizer(organizerKey));
  const [filters, setFilters] = useState<WishlistFilters>(() => {
    const saved = uiStateCache.filters;
    return saved.collectionId && !organizer.groups.some(g => g.id === saved.collectionId)
      ? clearSingleFilter(saved, "collectionId") : { ...saved };
  });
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
    checkingPlaytimes: false,
    checkingRatings: false,
    loading: uiStateCache.hotDealsItems.length === 0,
    needsItadKey: false,
  }));
  const hotDealsUnexcludedRef = useRef<WishlistGame[]>([]);

  const enteringBrowser = useRef(true);
  const bumperTarget = useRef<HTMLElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const initialScrollTopRef = useRef(
    uiStateCache.activeTab === "calendar"
      ? uiStateCache.calendarSubTab === "recent"
        ? uiStateCache.recentScrollTop
        : uiStateCache.calendarScrollTop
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
  const familyEnrichedAppIdsRef = useRef<Set<number>>(new Set());
  const loadGenRef = useRef(0);
  const [nowEpochSec, setNowEpochSec] = useState<number>(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNowEpochSec(Date.now() / 1000), 60_000);
    return () => clearInterval(timer);
  }, []);

  const loadWishlist = useCallback(async (forceRefresh: boolean = false) => {
    const gen = ++loadGenRef.current;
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
        if (gen !== loadGenRef.current) return;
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
      if (gen !== loadGenRef.current) return;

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

      if (gen !== loadGenRef.current) return;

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
      if (gen !== loadGenRef.current) return;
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

  useLayoutEffect(() => {
    enteringBrowser.current = false;
    const target = bumperTarget.current;
    bumperTarget.current = null;
    if (target?.isConnected) focusGamepadElement(null, target);
  }, [activeTab]);

  useEffect(() => {
    uiStateCache.activeTab = activeTab;
  }, [activeTab]);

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
    if (games.length > 0) {
      uiStateCache.games = games;
    }
  }, [games]);

  useEffect(() => {
    if (activeTab === "hot_deals") return;
    if (loading || initialScrollTopRef.current <= 0) return;
    const savedTop = initialScrollTopRef.current;
    const frame = window.requestAnimationFrame(() => {
      initialScrollTopRef.current = 0;
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = savedTop;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, activeTab]);

  // Reset pagination only when filters or sort change after mount
  const prevFilterSortKeyRef = useRef(JSON.stringify({ filters, sortMode }));
  useEffect(() => {
    const nextKey = JSON.stringify({ filters, sortMode });
    if (prevFilterSortKeyRef.current !== nextKey) {
      prevFilterSortKeyRef.current = nextKey;
      setVisibleLimit(PAGE_SIZE);
    }
  }, [filters, sortMode]);

  const prevWishlistAppIdsRef = useRef<number[]>([]);
  const wishlistAppIds = useMemo(() => {
    const prev = prevWishlistAppIdsRef.current;
    if (prev.length === games.length) {
      let same = true;
      for (let i = 0; i < games.length; i += 1) {
        if (prev[i] !== games[i].appId) {
          same = false;
          break;
        }
      }
      if (same) return prev;
    }
    const next = games.map((g) => g.appId);
    prevWishlistAppIdsRef.current = next;
    return next;
  }, [games]);

  const gamesWithFamily = useMemo(() => {
    const copiesMap = familyLibrary.copiesByAppId;
    let anyChanged = false;
    for (let i = 0; i < games.length; i += 1) {
      const g = games[i];
      const copies = copiesMap[g.appId] ?? g.familyCopies ?? 0;
      if (copies !== (g.familyCopies ?? 0)) {
        anyChanged = true;
        break;
      }
    }
    if (!anyChanged) return games;
    return games.map((g) => {
      const copies = copiesMap[g.appId] ?? g.familyCopies ?? 0;
      return copies === (g.familyCopies ?? 0) ? g : { ...g, familyCopies: copies };
    });
  }, [games, familyLibrary.copiesByAppId]);

  const familyLibraryRef = useRef(familyLibrary);
  familyLibraryRef.current = familyLibrary;

  // Enrich copy counts via SteamClient.FamilySharing.GetAvailableLenders only once per appId
  useEffect(() => {
    if (loading || wishlistAppIds.length === 0 || !familyLibrary.inFamily) return;
    const uncheckedIds = wishlistAppIds.filter((id) => !familyEnrichedAppIdsRef.current.has(id));
    if (uncheckedIds.length === 0) return;
    for (const id of uncheckedIds) {
      familyEnrichedAppIdsRef.current.add(id);
    }

    let cancelled = false;
    const baseLib = familyLibraryRef.current;
    enrichFamilyCopyCountsForApps(uncheckedIds, baseLib)
      .then((enriched) => {
        if (cancelled) return;
        const currentCopies = familyLibraryRef.current.copiesByAppId;
        const changed = Object.entries(enriched).some(
          ([k, v]) => currentCopies[Number(k)] !== v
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
  }, [loading, wishlistAppIds, familyLibrary.inFamily]);

  const releasedGames = useMemo(
    () => gamesWithFamily.filter((g) => !isUnreleasedGame(g, nowEpochSec)),
    [gamesWithFamily, nowEpochSec]
  );

  // Background metadata patches replace game objects. Keep the card action stable.
  const releasedGamesRef = useRef(releasedGames);
  releasedGamesRef.current = releasedGames;

  const unreleasedCount = gamesWithFamily.length - releasedGames.length;

  const recentGames = useMemo(
    () => (activeTab === "calendar" ? getRecentWishlistReleases(gamesWithFamily, nowEpochSec, 30) : []),
    [activeTab, gamesWithFamily, nowEpochSec]
  );

  const calendarSections = useMemo(
    () =>
      activeTab === "calendar" && calendarSubTab === "upcoming"
        ? groupWishlistCalendar(games, nowEpochSec)
        : [],
    [activeTab, calendarSubTab, games, nowEpochSec]
  );

  const group = organizer.groups.find(g => g.id === filters.collectionId);
  const scopedGames = useMemo(() => collectionGames(releasedGames, group), [releasedGames, group]);

  const filteredGames = useMemo(
    () => activeTab === "wishlist"
      ? filterAndSortWishlist(scopedGames, filters, sortMode, nowEpochSec)
      : [],
    [activeTab, scopedGames, filters, sortMode, nowEpochSec]
  );

  const visibleGames = useMemo(
    () => filteredGames.slice(0, visibleLimit),
    [filteredGames, visibleLimit]
  );

  const rows = useMemo(
    () => chunkIntoRows(visibleGames, columns),
    [visibleGames, columns]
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

  const summary = useMemo(() => summarizeWishlist(gamesWithFamily, nowEpochSec), [gamesWithFamily, nowEpochSec]);
  const visibleGamesRef = useRef(visibleGames);
  visibleGamesRef.current = visibleGames;

  const registerCardElement = useCallback((appId: number, el: HTMLDivElement | null) => {
    if (el) {
      cardElementRefs.current.set(appId, el);
    } else {
      cardElementRefs.current.delete(appId);
    }
  }, []);

  const registerCardNav = useCallback((appId: number, handle: any) => {
    if (handle) {
      cardNavRefs.current.set(appId, handle);
    } else {
      cardNavRefs.current.delete(appId);
    }
  }, []);

  const handleOpenSteamStoreForGame = useCallback((game: WishlistGame) => {
    openSteamStorePage(game.appId);
  }, []);

  const { mergeHltbUpdates, mergeMetacriticUpdates } = useMetadataUpdates(setGames);

  const onWishlist = activeTab === "wishlist";
  const onRecent = activeTab === "calendar" && calendarSubTab === "recent";
  const scanHltb = onWishlist && (filters.lengthFilter !== "any" || sortMode === "hltb_asc");
  const scanMc = onWishlist && (filters.minMetacritic > 0 || sortMode === "metacritic");
  const { hltbRunning, mcRunning } = useCardMetadata({
    generation: loadGenRef,
    enabled: !detailsPage && metadataReady && !loading && !refreshing && (onWishlist || onRecent),
    visible: onRecent ? recentGames : visibleGames,
    nextRow: filteredGames.slice(visibleLimit, visibleLimit + columns),
    all: scopedGames,
    autoHltb: settings.autoFetchHltb && (settings.hltbDisplay !== "off" || scanHltb),
    scanHltb,
    scanMc,
    mergeHltb: mergeHltbUpdates,
    mergeMc: mergeMetacriticUpdates,
  });
  const mcLoadedReleasedCount = useMemo(
    () => scanMc ? scopedGames.filter((g) => g.metacriticLoaded).length : 0,
    [scanMc, scopedGames]
  );

  const openView = () => showModal(
    <ViewModal initial={view} onSave={async (cardView) => {
      const saved = await call<[Partial<WishlistSettings>], WishlistSettings>("save_settings", { cardView });
      uiStateCache.settings = saved;
      setSettings(saved);
    }} />
  );

  const pageCards = (direction: number) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const cards = Array.from(container.querySelectorAll<HTMLElement>(".dwb-card"));
    const current = cards.find(card => card.matches(".gpfocus, .dwb-focused, :focus"));
    if (!current) {
      if (direction > 0 && cards.length) focusGamepadElement(null, cards[0]);
      return;
    }
    const rect = current.getBoundingClientRect();
    const targetY = rect.top + direction * Math.max(rect.height, container.clientHeight - rect.height);
    let closest: HTMLElement | null = null;
    let distance = Infinity;
    for (const card of cards) {
      const { top, left } = card.getBoundingClientRect();
      if (direction * (top - rect.top) < rect.height / 2) continue;
      const score = Math.abs(top - targetY) + Math.abs(left - rect.left);
      if (score < distance) {
        closest = card;
        distance = score;
      }
    }
    if (closest) focusGamepadElement(null, closest);
  };

  const handleOpenSearch = () => {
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
        gamesForCount={scopedGames}
        nowEpochSec={nowEpochSec}
        onApply={(nextFilters) => setFilters(nextFilters)}
      />
    );
  };

  const executeRemoveFromWishlist = useCallback(async (game: WishlistGame) => {
    if (removingAppIdsRef.current.has(game.appId)) return;
    removingAppIdsRef.current.add(game.appId);
    try {
      const res = await removeAppFromSteamWishlist(game.appId);
      if (res.synced) {
        const currentVisible = visibleGamesRef.current;
        const idx = currentVisible.findIndex((g) => g.appId === game.appId);
        if (idx >= 0) {
          const neighbor = currentVisible[idx + 1] ?? currentVisible[idx - 1] ?? null;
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
  }, []);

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
  const hasActiveFilters = !!group || wishlistActiveModalCount > 0 || filters.searchQuery.trim().length > 0;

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

  const saveOrganizer = useCallback((next: Organizer) => {
    window.localStorage.setItem(organizerKey, JSON.stringify(next));
    setOrganizer(next);
    setFilters(prev => prev.collectionId && !next.groups.some(g => g.id === prev.collectionId)
      ? clearSingleFilter(prev, "collectionId") : prev);
  }, [organizerKey]);

  const applySelection = useCallback((selection: Selection) => {
    if (selection.mode === "wishlist") {
      uiStateCache.scrollTop = 0;
      uiStateCache.sortCustomized = true;
      setFilters(selection.filters);
      setSortMode(selection.sort);
      setVisibleLimit(PAGE_SIZE);
    } else {
      uiStateCache.hotDealsScrollTop = 0;
      uiStateCache.hotDealsLastAppId = null;
      setHotDealsFilters(selection.filters);
      setHotDealsSort(selection.sort);
      setHotDealsIncludeFamily(selection.includeFamily);
    }
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, []);

  const openCollections = useCallback((game?: WishlistGame) => {
    const discover = activeTab === "hot_deals";
    const current: Selection = discover
      ? { mode: "hot_deals", filters: hotDealsFilters, sort: hotDealsSort, includeFamily: hotDealsIncludeFamily }
      : { mode: "wishlist", filters, sort: sortMode };
    showModal(
      <CollectionsModal initial={organizer} game={game} current={current}
        country={country} itad={itadConfigured || discover} games={releasedGamesRef.current}
        sortLabels={discover ? HOT_DEALS_SORT_OPTIONS : SORT_OPTIONS}
        onSave={saveOrganizer} onApply={applySelection} />
    );
  }, [activeTab, hotDealsFilters, hotDealsSort, hotDealsIncludeFamily, filters, sortMode,
    organizer, country, itadConfigured, saveOrganizer, applySelection]);

  const discoverDetails = useRef<DiscoverDetails | null>(null);
  const detailGames = useRef<WishlistGame[]>([]);
  const collectionsAction = useRef(openCollections);
  collectionsAction.current = openCollections;
  detailGames.current = activeTab === "calendar"
    ? calendarSubTab === "recent" ? recentGames : calendarSections.flatMap(section => section.items)
    : filteredGames;

  const handleOpenDetails = useCallback((game: WishlistGame) => {
    const discover = activeTab === "hot_deals" ? discoverDetails.current : null;
    const results = discover?.games ?? detailGames.current;
    const returnToCard = (appId: number) => {
      setDetailsPage(null);
      const current = discover ? discoverDetails.current?.games ?? [] : detailGames.current;
      const index = current.findIndex(item => item.appId === appId);
      if (discover && index >= 0) discoverDetails.current?.reveal(index);
      else if (activeTab === "wishlist") setVisibleLimit(limit => Math.max(limit, Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE));
      // Wait for the browser to become visible and paginated rows to mount.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
        const browser = scrollContainerRef.current;
        if (!browser || !browser.getClientRects().length) return;
        const target = browser.querySelector<HTMLElement>(`[data-dwb-appid="${appId}"]`) ??
          browser.querySelector<HTMLElement>(".dwb-card") ??
          browser.querySelector<HTMLElement>(".dwb-tab-bar .dwb-chip-active");
        if (!target) return;
        target.scrollIntoView({ block: "nearest" });
        focusGamepadElement(cardNavRefs.current.get(Number(target.dataset.dwbAppid)), target);
      }));
    };
    setDetailsPage(
      <GameDetailsPage
        game={game} games={results} country={country} familyName={familyLibrary.familyName}
        onReturn={returnToCard} onLeave={() => setDetailsPage(null)}
        onAdd={discover?.add} onIgnore={discover?.ignore}
        onCollections={activeTab === "wishlist" ? item => collectionsAction.current(item) : undefined}
        onRequestRemoveFromWishlist={activeTab === "hot_deals" ? undefined : handleRequestRemoveFromWishlist}
        onHltbLoaded={(appId, hltb) => {
          mergeHltbUpdates({ [String(appId)]: hltb });
          discover?.onHltbLoaded(appId, hltb);
        }}
        onMetacriticLoaded={(appId, mc) => {
          mergeMetacriticUpdates({ [String(appId)]: mc });
          discover?.onMetacriticLoaded(appId, mc);
        }}
      />
    );
  }, [activeTab, country, familyLibrary.familyName, handleRequestRemoveFromWishlist,
    mergeHltbUpdates, mergeMetacriticUpdates]);

  const pickRandom = () => {
    const discover = activeTab === "hot_deals";
    const pool = discover ? discoverDetails.current?.games ?? [] : filteredGames;
    const game = randomGame(pool);
    if (game && !(discover && (hotDealsSummary.loading || hotDealsSummary.needsItadKey))) {
      handleOpenDetails(game);
    } else {
      toaster.toast({ title: "Random pick", body: "No matching games available yet." });
    }
  };

  const currentSearchQuery =
    activeTab === "hot_deals" ? hotDealsFilters.searchQuery.trim() : filters.searchQuery.trim();
  const currentModalFilterCount =
    activeTab === "hot_deals" ? hotDealsActiveModalCount : wishlistActiveModalCount;
  const currentActiveTags = activeTab === "hot_deals" ? hotDealsActiveTags : group
    ? [{ key: "collectionId" as const, label: group.name }, ...wishlistActiveTags]
    : wishlistActiveTags;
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
      <PageStyles />
      <Focusable
        ref={scrollContainerRef}
        aria-hidden={!!detailsPage}
        onOptionsActionDescription={<span className="dwb-display-hint">Display settings</span>}
        onOptionsButton={openView}
        onButtonDown={(event) => {
          const { button, is_repeat } = event.detail;
          const tabs: BrowserTab[] = ["wishlist", "hot_deals", "calendar"];
          if (button === GamepadButton.DIR_DOWN || button === GamepadButton.DIR_RIGHT) {
            const browser = scrollContainerRef.current;
            if (!browser) return;
            const target = browserDownOrRight(browser, event.target, button === GamepadButton.DIR_DOWN);
            if (!target) return;
            target.scrollIntoView({ block: "nearest" });
            focusGamepadElement(cardNavRefs.current.get(Number(target.dataset.dwbAppid)), target);
          } else if (button === GamepadButton.BUMPER_LEFT || button === GamepadButton.BUMPER_RIGHT) {
            const step = button === GamepadButton.BUMPER_LEFT ? -1 : 1;
            if (!is_repeat) {
              const index = (tabs.indexOf(activeTab) + step + tabs.length) % tabs.length;
              // Move focus before the previous tab's card tree unmounts.
              const tab = scrollContainerRef.current?.querySelectorAll<HTMLElement>(".dwb-tab-bar .dwb-tab-group:first-child > .dwb-chip")[index];
              bumperTarget.current = tab ?? null;
              if (tab) focusGamepadElement(null, tab);
              setActiveTab(tabs[index]);
            }
          } else if (button === GamepadButton.TRIGGER_LEFT || button === GamepadButton.TRIGGER_RIGHT) {
            pageCards(button === GamepadButton.TRIGGER_LEFT ? -1 : 1);
          } else if (activeTab !== "calendar" && button === GamepadButton.LSTICK_CLICK) {
            if (!is_repeat) handleOpenSearch();
          } else if (activeTab !== "calendar" && button === GamepadButton.RSTICK_CLICK) {
            if (!is_repeat) handleOpenFilters();
          } else return;
          event.stopPropagation();
          event.preventDefault();
        }}
        onScroll={(e) => {
          const top = (e.currentTarget as HTMLDivElement).scrollTop;
          if (activeTab === "hot_deals") {
            uiStateCache.hotDealsScrollTop = top;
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
          display: detailsPage ? "none" : undefined,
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
        className="dwb-browser-header"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        style={{
          display: "flex",
          minHeight: "40px",
          alignItems: "center",
          gap: "12px",
          marginBottom: "14px",
        }}
      >
        <div style={{ display: "flex", flex: 1, minWidth: 0, alignItems: "center", gap: "12px" }}>
          <DialogButton
            onClick={() => Navigation.NavigateBack()}
            style={{
              width: "auto",
              minWidth: "90px",
              flexShrink: 0,
              padding: "8px 14px",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <FaArrowLeft size={12} /> Back
          </DialogButton>

          <span style={{ fontSize: "24px", fontWeight: 800, letterSpacing: "0.2px" }}>
            Wishlist
          </span>

          {activeTab === "hot_deals" ? (
            !hotDealsSummary.loading &&
            !hotDealsSummary.needsItadKey && (
              <span className="dwb-summary">
                {hasActiveHotDealsFilters
                  ? `${hotDealsSummary.visibleCount} of ${hotDealsSummary.loadedCount} deals`
                  : `${hotDealsSummary.loadedCount} deals`}
                {hotDealsSummary.excludedCount > 0
                  ? ` · ${hotDealsSummary.excludedCount} hidden`
                  : ""}
                {` · ${country}`}
                {hotDealsSummary.checkingPlaytimes ? " · Checking playtimes" : ""}
                {hotDealsSummary.checkingRatings
                  ? ` · Scanning MC ${hotDealsSummary.mcLoadedCount}/${hotDealsSummary.loadedCount}`
                  : ""}
              </span>
            )
          ) : (
            games.length > 0 && (
              <span className="dwb-summary">
                {summary.total} games · {summary.onSaleCount} on sale
                {itadConfigured ? ` · ${summary.historicalLowCount} at all-time low` : ""}
                {summary.inFamilyCount > 0 ? ` · ${summary.inFamilyCount} in family` : ""}
                {` · ${country}`}
                {scanHltb && hltbRunning ? " · Checking playtimes" : ""}
                {scanMc && mcRunning
                  ? ` · Scanning MC ${mcLoadedReleasedCount}/${scopedGames.length}`
                  : ""}
              </span>
            )
          )}
        </div>

        <Focusable flow-children="row" style={{ display: "flex", flexShrink: 0, gap: 8 }}>
          <DialogButton onClick={openView} style={{ width: "auto", minWidth: 90, padding: "8px 14px" }}>
            <FaSlidersH size={12} /> Display settings
          </DialogButton>
          <DialogButton
            onClick={() => {
              if (activeTab === "hot_deals") {
                setHotDealsRefreshNonce((n) => n + 1);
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
      </Focusable>

      {/* Merged Navigation Tabs + Compact Controls */}
      <Focusable
        className="dwb-tab-bar"
        flow-children="row"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        style={{
          marginBottom:
            activeTab === "calendar"
              ? "10px"
              : currentHasAnyFilters
                ? "10px"
                : "14px",
        }}
      >
        <div className="dwb-tab-group">
          <span className="dwb-bumper" aria-label="Previous tab">LB</span>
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
            <FaFire size={11} color={activeTab === "hot_deals" ? "#ff9f43" : undefined} />{" "}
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
          <span className="dwb-bumper" aria-label="Next tab">RB</span>
        </div>

        {(activeTab === "wishlist" || activeTab === "hot_deals") && (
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

            <Focusable className="dwb-chip" focusClassName="dwb-focused"
              onActivate={() => openCollections()} onClick={() => openCollections()}>
              <FaFolder size={12} /> {activeTab === "wishlist" ? "Collections" : "Presets"}
            </Focusable>
            <Focusable className="dwb-chip" focusClassName="dwb-focused"
              onActivate={pickRandom} onClick={pickRandom} onOKActionDescription="Pick a random game">
              <FaDice size={14} /> Random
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
      </Focusable>

      {/* Sub-Tab Strip for Release Calendar (Upcoming / Recent) */}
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
      {(activeTab === "wishlist" || activeTab === "hot_deals") && currentHasAnyFilters && (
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
                Showing {filteredGames.length} of {scopedGames.length}
              </span>
            )
          )}
        </Focusable>
      )}

      {activeTab === "hot_deals" ? (
        <HotDealsTab
          detailsOpen={!!detailsPage}
          restoreCardFocus={enteringBrowser.current}
          wishlistAppIds={wishlistAppIds}
          familyLibrary={familyLibrary}
          country={country}
          settings={settings}
          hltbDisplay={settings.hltbDisplay}
          cardsPerRow={columns}
          nowEpochSec={nowEpochSec}
          refreshNonce={hotDealsRefreshNonce}
          sortMode={hotDealsSort}
          filters={hotDealsFilters}
          includeFamilyGames={hotDealsIncludeFamily}
          hasActiveFilters={hasActiveHotDealsFilters}
          onResetFilters={resetHotDealsFilters}
          detailsRef={discoverDetails}
          unexcludedItemsRef={hotDealsUnexcludedRef}
          onSummaryChange={setHotDealsSummary}
          scrollContainerRef={scrollContainerRef}
          onOpenDetails={handleOpenDetails}
          onGameWishlisted={handleGameWishlistedFromHotDeals}
        />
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
            view={view}
            cardsPerRow={columns}
            onOpenDetails={handleOpenDetails}
            onRequestRemoveFromWishlist={handleRequestRemoveFromWishlist}
          />
        ) : (
          <ReleaseCalendarTab
            nowEpochSec={nowEpochSec}
            sections={calendarSections}
            country={country}
            hltbDisplay={settings.hltbDisplay}
            view={view}
            cardsPerRow={columns}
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
                {(scanHltb && hltbRunning) || (scanMc && mcRunning)
                  ? "Checking games against your filters..."
                  : group && !scopedGames.length
                    ? "This collection has no released wishlist games. Add games from Game actions."
                    : "No games match the current filters"}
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
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                gap: "16px",
              }}
            >
              {rowGames.map((game) => (
                <GameCard
                  key={game.appId}
                  game={game}
                  country={country}
                  hltbDisplay={settings.hltbDisplay}
                  view={view}
                  onOpenDetails={handleOpenDetails}
                  nowEpochSec={nowEpochSec}
                  onOpenStore={handleOpenSteamStoreForGame}
                  onCollections={openCollections}
                  onRemoveOrIgnore={handleRequestRemoveFromWishlist}
                  registerCardElement={registerCardElement}
                  registerCardNav={registerCardNav}
                />
              ))}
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
      {detailsPage}
    </div>
  );
};
