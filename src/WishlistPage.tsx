import { StoreSearch } from "./StoreSearch";
import { addAppToSteamWishlist, ownedSteamIds } from "./steamClient";
import { ChangeLog, useJournal } from "./ChangeLog";
import { isDealStillActive, matchesDealThreshold, normalizeNewDealsFilter } from "./changes";
import { Bundles } from "./Bundles";
import { Waitlist, autoPush } from "./Waitlist";
import { heroicChanged, useHeroic } from "./heroic";
import { titleKey, updateFeedback } from "./discovery";
import { useWishlistData } from "./useWishlistData";
import { BrowserToolbar, SORT_OPTIONS } from "./BrowserToolbar";
import { focusGamepadElement } from "./gamepadFocus";
import { DEFAULT_VIEW } from "./types";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  GamepadButton,
  ConfirmModal,
  DialogButton,
  Focusable,
  Navigation,
  NavEntryPositionPreferences,
  showModal,
  Spinner,
} from "@decky/ui";
import {
  FaArrowLeft,
  FaSync,
  FaSlidersH,
} from "react-icons/fa";
import { readDocument, writeDocument } from "./userData";
import { CollectionsModal } from "./CollectionsModal";
import { collectionGames, randomGame, readOrganizer, storageKey, type Organizer, type Selection } from "./collections";
import { FiltersModal } from "./FiltersModal";
import { useCardMetadata, useMetadataUpdates } from "./metadata";
import { ViewModal } from "./ViewModal";
import { CARD_CSS, GameCard, setCountdownClockPaused } from "./GameCard";
import { browserDownOrRight } from "./browserNavigation";
import { GameDetailsPage } from "./GameDetailsPage";
import { DISCOVER_FEEDS, DISCOVER_ORDERS, HotDealsTab, type HotDealsSummary } from "./HotDealsTab";
import { RecentReleasesTab } from "./RecentReleasesTab";
import { ReleaseCalendarTab } from "./ReleaseCalendarTab";
import { SearchModal } from "./SearchModal";
import {
  detectCurrentSteamId,
  enrichFamilyCopyCountsForApps,
  openSteamStorePage,
  removeAppFromSteamWishlist,
} from "./steamClient";
import type {
  BrowserTab,
  CalendarSubTab,
  WishlistSubTab,
  DiscoverDetails,
  HotDealsSortMode,
  SteamFamilyLibrary,
  WishlistFilters,
  WishlistGame,
  WishlistSettings,
} from "./types";
import {
  createResetFilters,
  selectBrowserAccount, switchDiscoverFeed,
  uiStateCache,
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
  withFamilyCopies,
  type ActiveFilterKey,
} from "./utils";

const PAGE_SIZE = 30;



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
    flex-wrap: wrap;
    gap: 8px;
    padding-inline: 9px;
    box-sizing: border-box;
  }
  .dwb-tab-group {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
  }
  .dwb-bumper {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    min-width: 2.35em;
    box-sizing: border-box;
    padding: 2px 6px;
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
  .dwb-feed-bar {
    margin-bottom: 12px;
    justify-content: center;
    gap: 5px;
  }
  .dwb-subtab-items { display:flex; gap:inherit; flex:1; min-width:0; overflow-x:auto; scrollbar-width:none; padding:3px; }
  .dwb-feed-bar .dwb-chip { flex:1 0 auto; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; justify-content:center; }
  @media (max-width: 800px) {
    .dwb-feed-bar .dwb-chip { padding: 5px 6px; }
    .dwb-feed-bar { gap: 3px; }
  }
  .dwb-deals-tabs {
    display: flex !important;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
    background: rgba(0, 0, 0, 0.24);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
  }
  .dwb-deals-tab-list {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 2px;
  }
  .dwb-deals-tab {
    flex: 1 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 7px 12px;
    border-radius: 6px;
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.2;
    white-space: nowrap;
    color: #a9bfd2;
    background: transparent;
    border: 2px solid transparent;
    cursor: pointer;
    user-select: none;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .dwb-deals-tab.is-active {
    background: rgba(102, 192, 244, 0.22);
    border-color: rgba(102, 192, 244, 0.6);
    color: #ffffff;
  }
  .dwb-deals-tab.dwb-focused,
  .dwb-deals-tab.gpfocus {
    border-color: #ffffff !important;
    box-shadow: 0 0 0 2px rgba(102, 192, 244, 0.5);
    outline: none;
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
  const [account] = useState(() => selectBrowserAccount(detectCurrentSteamId()));
  const [activeTab, setActiveTab] = useState<BrowserTab>(() => uiStateCache.activeTab);
  const [wishlistSubTab, setWishlistSubTab] = useState<WishlistSubTab>(() => uiStateCache.wishlistSubTab);
  const [calendarSubTab, setCalendarSubTab] = useState<CalendarSubTab>(
    () => uiStateCache.calendarSubTab
  );
  const [detailsPage, setDetailsPage] = useState<React.ReactElement | null>(null);
  const { settings, setSettings, games, setGames, loading, refreshing, metadataReady, country, itadConfigured,
    itadError, statusMessage, sortMode, setSortMode, familyLibrary, setFamilyLibrary, familyEnrichedAppIdsRef,
    loadGenRef, nowEpochSec, loadWishlist } = useWishlistData(Boolean(detailsPage));
  useEffect(() => {
    if (typeof setCountdownClockPaused === "function") {
      setCountdownClockPaused(Boolean(detailsPage));
      return () => setCountdownClockPaused(false);
    }
  }, [detailsPage]);
  const view = settings.cardView ?? DEFAULT_VIEW;
  const readOnly = !!settings.steamIdOverride && settings.steamIdOverride !== account;
  const isNewDeals = activeTab === "wishlist" && !readOnly && wishlistSubTab === "new_deals";
  const columns = view.layout === "list" ? 1 : settings.cardsPerRow;
  const [visibleLimit, setVisibleLimit] = useState(() => uiStateCache.visibleLimit);
  const [calendarVisibleLimit, setCalendarVisibleLimit] = useState(() => uiStateCache.calendarVisibleLimit);
  const loadMoreCalendar = useCallback(() => setCalendarVisibleLimit(prev => prev + PAGE_SIZE), []);
  const [hotDealsRefreshNonce, setHotDealsRefreshNonce] = useState(0);

  const [libraryRefresh, setLibraryRefresh] = useState(0);
  const heroic = useHeroic(account, settings, libraryRefresh);
  useEffect(() => {
    const reload = () => {
      if (uiStateCache.settings) setSettings(uiStateCache.settings);
      setLibraryRefresh(n => n + 1);
    };
    window.addEventListener?.(heroicChanged, reload);
    return () => window.removeEventListener?.(heroicChanged, reload);
  }, [setSettings]);

  const [organizer, setOrganizer] = useState<Organizer>({ groups: [], presets: [] });
  const revision = useRef(0);
  const [filters, setFilters] = useState<WishlistFilters>(() =>
    account ? { ...uiStateCache.filters } : clearSingleFilter(uiStateCache.filters, "collectionId"));
  useEffect(() => {
    if (!account) return;
    let active = true;
    void readDocument(account, "organizer", () => readOrganizer(storageKey(account), true)).then(doc => {
      if (!active) return;
      revision.current = doc.revision;
      void call<[string, string], unknown>("backups", account, "weekly").catch(() => {});
      setOrganizer(doc.data);
      setFilters(prev => prev.collectionId && !doc.data.groups.some(g => g.id === prev.collectionId)
        ? clearSingleFilter(prev, "collectionId") : prev);
    }).catch(() => {
      if (active) toaster.toast({ title: "Collections unavailable", body: "Reopen the browser to retry." });
    });
    return () => { active = false; };
  }, [account]);
  const [similar, setSimilar] = useState<WishlistGame>();
  const [hotDealsSort, setHotDealsSort] = useState<HotDealsSortMode>(() =>
    DISCOVER_FEEDS.some((opt) => opt.data === uiStateCache.hotDealsSort)
      ? uiStateCache.hotDealsSort
      : "for_you"
  );
  const [order, setOrder] = useState(() => uiStateCache.discoverOrder);
  const restoreFeed = useRef(false);
  const chooseFeed = useCallback((next: HotDealsSortMode) => {
    if (next === uiStateCache.hotDealsSort) return;
    setSimilar(undefined);
    setOrder(switchDiscoverFeed(next));
    setHotDealsSort(next);
    restoreFeed.current = uiStateCache.hotDealsLastAppId != null;
  }, []);
  const pickedDefault = useRef(false);
  useEffect(() => {
    if (!metadataReady || pickedDefault.current) return;
    pickedDefault.current = true;
    if (!settings.itadApiKey && hotDealsSort === "for_you" && !similar) chooseFeed("trending");
  }, [metadataReady, settings.itadApiKey, hotDealsSort, similar, chooseFeed]);
  const chart = hotDealsSort === "popular" || hotDealsSort === "trending";
  const [sharedFilters, setHotDealsFilters] = useState<WishlistFilters>(() => ({
    ...uiStateCache.hotDealsFilters,
  }));
  useEffect(() => {
    if (heroic.enabled) return;
    const reset = (previous: WishlistFilters) => previous.externalFilter && previous.externalFilter !== "all"
      ? clearSingleFilter(previous, "externalFilter") : previous;
    setFilters(reset);
    setHotDealsFilters(reset);
  }, [heroic.enabled, filters.externalFilter, sharedFilters.externalFilter]);
  // Price history is unavailable on Steam-only charts. Keep those filters for ITAD feeds.
  const hotDealsFilters = useMemo(() => chart
    ? { ...sharedFilters, historicalLowOnly: false, nearLowOnly: false } : sharedFilters, [chart, sharedFilters]);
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
  const hotDealsCountGamesRef = useRef<((draft: WishlistFilters, includeFamilyGames: boolean) => number) | null>(null);

  const enteringBrowser = useRef(true);
  const bumperTarget = useRef<HTMLElement | null>(null);
  const shouldRestoreScrollRef = useRef(true);
  const keepToolbarVisibleRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const restoringScrollRef = useRef(false);
  const restoringScrollFrameRef = useRef(0);
  const setScrollTopGuarded = useCallback((container: HTMLDivElement | null, top: number) => {
    if (!container) return;
    restoringScrollRef.current = true;
    container.scrollTop = top;
    if (typeof window.requestAnimationFrame !== "function") {
      restoringScrollRef.current = false;
      return;
    }
    if (restoringScrollFrameRef.current) {
      window.cancelAnimationFrame(restoringScrollFrameRef.current);
    }
    restoringScrollFrameRef.current = window.requestAnimationFrame(() => {
      restoringScrollFrameRef.current = 0;
      restoringScrollRef.current = false;
    });
  }, []);
  useEffect(() => () => {
    if (restoringScrollFrameRef.current) {
      window.cancelAnimationFrame(restoringScrollFrameRef.current);
    }
  }, []);
  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const pendingLoadMoreRef = useRef<{
    prevVisibleCount: number;
    targetAppId: number | null;
    savedScrollTop: number;
  } | null>(null);
  const pendingRemoveFocusAppIdRef = useRef<number | null>(null);
  const removingAppIdsRef = useRef<Set<number>>(new Set());

  useLayoutEffect(() => {
    enteringBrowser.current = false;
    restoreFeed.current = false;
    const target = bumperTarget.current;
    bumperTarget.current = null;
    if (target?.isConnected) focusGamepadElement(null, target);
  }, [activeTab, hotDealsSort]);

  useEffect(() => {
    uiStateCache.activeTab = activeTab;
  }, [activeTab]);

  useEffect(() => {
    uiStateCache.wishlistSubTab = wishlistSubTab;
  }, [wishlistSubTab]);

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
    uiStateCache.calendarVisibleLimit = calendarVisibleLimit;
  }, [calendarVisibleLimit]);

  useEffect(() => {
    uiStateCache.discoverOrder = order;
  }, [order]);

  useEffect(() => {
    uiStateCache.hotDealsFilters = sharedFilters;
  }, [sharedFilters]);

  useEffect(() => {
    uiStateCache.hotDealsIncludeFamily = hotDealsIncludeFamily;
  }, [hotDealsIncludeFamily]);

  useEffect(() => {
    if (games.length > 0) {
      uiStateCache.games = games;
    }
  }, [games]);

  const handleSelectTab = useCallback((tab: BrowserTab) => {
    shouldRestoreScrollRef.current = false;
    keepToolbarVisibleRef.current = true;
    setActiveTab(tab);
  }, []);

  const handleSelectCalendarSubTab = useCallback((subTab: CalendarSubTab) => {
    shouldRestoreScrollRef.current = false;
    keepToolbarVisibleRef.current = true;
    setCalendarSubTab(subTab);
  }, []);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const keepToolbar = keepToolbarVisibleRef.current;
    keepToolbarVisibleRef.current = false;
    if (keepToolbar) {
      setScrollTopGuarded(container, 0);
      return;
    }
    if (activeTab === "hot_deals") {
      shouldRestoreScrollRef.current = false;
      if (uiStateCache.hotDealsScrollTop <= 0 && uiStateCache.hotDealsLastAppId === null) {
        setScrollTopGuarded(container, 0);
      }
      return;
    }
    if (loading || !shouldRestoreScrollRef.current) return;
    shouldRestoreScrollRef.current = false;
    const savedTop = isNewDeals ? 0 :
      activeTab === "calendar"
        ? calendarSubTab === "recent"
          ? uiStateCache.recentScrollTop
          : uiStateCache.calendarScrollTop
        : uiStateCache.scrollTop;
    setScrollTopGuarded(container, savedTop);
    if (savedTop <= 0 || typeof window.requestAnimationFrame !== "function") return;
    const frame = window.requestAnimationFrame(() => {
      setScrollTopGuarded(scrollContainerRef.current, savedTop);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, activeTab, wishlistSubTab, isNewDeals, calendarSubTab, setScrollTopGuarded]);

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

  const gamesWithFamily = useMemo(() => games.map(game => {
    const annotated = heroic.index.annotate(game);
    const copies = familyLibrary.copiesByAppId[game.appId] ?? annotated.familyCopies ?? 0;
    return withFamilyCopies(annotated, copies);
  }), [games, familyLibrary.copiesByAppId, heroic.index]);

  const journal = useJournal(
    readOnly ? "" : account,
    metadataReady && !loading && !refreshing,
    gamesWithFamily,
    country,
    JSON.stringify([itadConfigured, settings.itadDrmFilter, settings.itadShops]),
    !itadError,
    settings.newDealsFilter,
    settings.newDealsNotify,
    nowEpochSec
  );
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
  const collectionGamesRef = useRef(gamesWithFamily);
  collectionGamesRef.current = gamesWithFamily;

  const unreleasedCount = gamesWithFamily.length - releasedGames.length;

  const recentGames = useMemo(
    () => (activeTab === "calendar" ? getRecentWishlistReleases(gamesWithFamily, nowEpochSec, 30) : []),
    [activeTab, gamesWithFamily, nowEpochSec]
  );

  const calendarSections = useMemo(
    () =>
      activeTab === "calendar" && calendarSubTab === "upcoming"
        ? groupWishlistCalendar(gamesWithFamily, nowEpochSec)
        : [],
    [activeTab, calendarSubTab, gamesWithFamily, nowEpochSec]
  );

  const group = organizer.groups.find(g => g.id === filters.collectionId);
  const allScoped = useMemo(() => filters.collectionId && !group ? [] : collectionGames(gamesWithFamily, group),
    [gamesWithFamily, group, filters.collectionId]);
  const scopedGames = useMemo(() => filters.releaseScope === "all" ? allScoped :
    allScoped.filter(g => isUnreleasedGame(g, nowEpochSec) === (filters.releaseScope === "upcoming")),
    [allScoped, filters.releaseScope, nowEpochSec]);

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

  const newDealsMetadataGames = useMemo(() => {
    if (!isNewDeals || !journal.log?.events?.length) return visibleGames;
    const byId = new Map(gamesWithFamily.map((g) => [g.appId, g]));
    const mode = normalizeNewDealsFilter(settings.newDealsFilter);
    const out: WishlistGame[] = [];
    const seen = new Set<number>();
    for (const e of journal.log.events) {
      if (seen.has(e.appId) || !matchesDealThreshold(e, mode)) continue;
      const game = byId.get(e.appId);
      if (!game || !isDealStillActive(e, game, nowEpochSec)) continue;
      seen.add(e.appId);
      out.push(game);
      if (out.length >= PAGE_SIZE) break;
    }
    return out.length ? out : visibleGames;
  }, [isNewDeals, journal.log?.events, gamesWithFamily, visibleGames, settings.newDealsFilter, nowEpochSec]);

  const onWishlist = activeTab === "wishlist";
  const onRecent = activeTab === "calendar" && calendarSubTab === "recent";
  const scanHltb = onWishlist && !isNewDeals && (filters.lengthFilter !== "any" || sortMode === "hltb_asc");
  const scanMc = onWishlist && !isNewDeals && (filters.minMetacritic > 0 || sortMode === "metacritic");
  const scanScope = useMemo(() => ({ wishlistAppIds, group }), [wishlistAppIds, group]);
  const { hltbRunning, mcRunning } = useCardMetadata({
    scope: scanScope,
    showMc: view.fields.includes("metacritic"),
    generation: loadGenRef,
    enabled: !detailsPage && metadataReady && !loading && !refreshing && (onWishlist || onRecent),
    visible: onRecent ? recentGames : isNewDeals ? newDealsMetadataGames : visibleGames,
    nextRow: isNewDeals ? [] : filteredGames.slice(visibleLimit, visibleLimit + columns),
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
    <ViewModal initial={view} settings={settings} onSave={async (changes) => {
      const saved = await call<[Partial<WishlistSettings>], WishlistSettings>("save_settings", changes);
      uiStateCache.settings = saved;
      setSettings(saved);
      if (changes.defaultSort) {
        uiStateCache.sortCustomized = false;
        setSortMode(saved.defaultSort);
      }
      if (saved.country !== settings.country || saved.itadDrmFilter !== settings.itadDrmFilter) {
        void loadWishlist(true);
      }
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

  const openStoreSearch = (initial: string) => {
    const add = async (game: WishlistGame) => {
      if (readOnly || !account || account !== detectCurrentSteamId()) return false;
      const ok = await addAppToSteamWishlist(game.appId).then(r => r.synced).catch(() => false);
      if (account !== detectCurrentSteamId()) return false;
      if (ok) handleGameWishlistedFromHotDeals(game);
      toaster.toast({ title: "Steam Wishlist", body: ok ? "Added " + game.name : "Couldn’t confirm " + game.name });
      return ok;
    };
    showModal(<StoreSearch initial={initial} country={country} games={uiStateCache.games}
      add={readOnly ? undefined : add}
      open={(item, query) => {
        const game = { ...heroic.index.annotate(item), familyCopies: familyLibrary.copiesByAppId[item.appId] };
        const back = () => { setDetailsPage(null); openStoreSearch(query); };
        const existing = uiStateCache.games.some(g => g.appId === item.appId);
        setDetailsPage(<GameDetailsPage game={game} games={[game]} country={country}
          familyName={familyLibrary.familyName} returnSection="Steam Store" returnTab={query}
          readOnly={readOnly} onAdd={readOnly || existing || ownedSteamIds().has(item.appId) ? undefined : g => { void add(g).then(back); }}
          onReturn={back} onLeave={() => setDetailsPage(null)} onSimilar={findSimilar}
          onHltbLoaded={() => {}} onMetacriticLoaded={() => {}} />);
      }} />);
  };
  const handleOpenSearch = () => {
    if (activeTab === "calendar" || isNewDeals || activeTab === "hot_deals" && hotDealsSort === "bundles") {
      openStoreSearch("");
      return;
    }
    if (activeTab === "hot_deals") {
      showModal(
        <SearchModal store={openStoreSearch}
          initialQuery={hotDealsFilters.searchQuery}
          title="Search Discover"
          onApply={(q) => setHotDealsFilters((prev) => ({ ...prev, searchQuery: q }))}
        />
      );
      return;
    }
    showModal(
      <SearchModal store={openStoreSearch}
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
          itadConfigured={!chart}
          showHeroic={heroic.enabled}
          showFamilyOption={familyLibrary.inFamily || hotDealsIncludeFamily}
          initialIncludeFamilyGames={hotDealsIncludeFamily}
          gamesForCount={hotDealsUnexcludedRef.current}
          countGames={hotDealsCountGamesRef.current ?? undefined}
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
            setHotDealsFilters(chart ? { ...nextFilters, historicalLowOnly: sharedFilters.historicalLowOnly,
              nearLowOnly: sharedFilters.nearLowOnly } : nextFilters);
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
        showHeroic={heroic.enabled}
        showFamilyOption={summary.inFamilyCount > 0 || (filters.familyFilter ?? "all") !== "all"}
        gamesForCount={allScoped}
        nowEpochSec={nowEpochSec}
        onApply={(nextFilters) => setFilters(nextFilters)}
      />
    );
  };

  const executeRemoveFromWishlist = useCallback(async (game: WishlistGame) => {
    if (account !== detectCurrentSteamId() || readOnly || removingAppIdsRef.current.has(game.appId)) return;
    removingAppIdsRef.current.add(game.appId);
    try {
      const res = await removeAppFromSteamWishlist(game.appId);
      if (res.synced) {
        if (account !== detectCurrentSteamId()) return;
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
      } else if (res.method !== "account_changed") {
        const detail = res.debug ? ` (${res.debug})` : "";
        toaster.toast({
          title: "Wishlist Browser",
          body: `Could not remove "${game.name}" from wishlist${detail}.`,
        });
      }
    } finally {
      removingAppIdsRef.current.delete(game.appId);
    }
  }, [account, readOnly]);

  const requestRemove = useCallback(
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
  const handleRequestRemoveFromWishlist = readOnly ? undefined : requestRemove;

  const handleGameWishlistedFromHotDeals = useCallback((game: WishlistGame) => {
    if (account !== detectCurrentSteamId()) return;
    autoPush(account, game.appId);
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
  }, [account]);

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

  const saveOrganizer = useCallback(async (next: Organizer) => {
    if (!revision.current) throw new Error("Collections unavailable");
    revision.current = await writeDocument(account, "organizer", revision.current, next);
    setOrganizer(next);
    setFilters(prev => prev.collectionId && !next.groups.some(g => g.id === prev.collectionId)
      ? clearSingleFilter(prev, "collectionId") : prev);
  }, [account]);

  const rateMatch = useCallback(async (game: WishlistGame, direction: 1 | -1 | 0) => {
    if (!account || account !== detectCurrentSteamId()) return false;
    try {
      await saveOrganizer({ ...organizer, feedback: updateFeedback(organizer.feedback, game, direction) });
      toaster.toast({ title: direction ? "For You updated" : "Feedback removed", body: game.name });
      return true;
    } catch {
      toaster.toast({ title: "Couldn’t save feedback", body: "Reopen the browser and try again." });
      return false;
    }
  }, [account, organizer, saveOrganizer]);

  const dismissMatch = useCallback(async (game: WishlistGame) => {
    const hidden = new Set(organizer.hiddenRecommendations);
    hidden.add(titleKey(game.name));
    try {
      await saveOrganizer({ ...organizer, hiddenRecommendations: [...hidden] });
      toaster.toast({ title: "Hidden from For You", body: "Restore hidden games in Discover → Presets." });
      return true;
    } catch {
      toaster.toast({ title: "Couldn’t hide recommendation", body: "Reopen the browser and try again." });
      return false;
    }
  }, [organizer, saveOrganizer]);

  const applySelection = useCallback((selection: Selection) => {
    if (selection.mode === "wishlist") {
      uiStateCache.scrollTop = 0;
      uiStateCache.sortCustomized = true;
      setWishlistSubTab("all");
      setFilters(selection.filters);
      setSortMode(selection.sort);
      setVisibleLimit(PAGE_SIZE);
    } else {
      switchDiscoverFeed(selection.sort);
      uiStateCache.hotDealsScrollTop = 0;
      uiStateCache.hotDealsLastAppId = null;
      setHotDealsFilters(selection.filters);
      setSimilar(undefined);
      setHotDealsSort(selection.sort);
      setOrder(selection.order ?? "default");
      setHotDealsIncludeFamily(selection.includeFamily);
    }
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, []);

  const openCollections = useCallback((game?: WishlistGame) => {
    if (!revision.current || account !== detectCurrentSteamId()) {
      toaster.toast({ title: "Collections unavailable", body: "Sign in to Steam and reopen the browser." });
      return;
    }
    const discover = activeTab === "hot_deals";
    const current: Selection = discover
      ? { mode: "hot_deals", filters: hotDealsFilters, sort: hotDealsSort, order, includeFamily: hotDealsIncludeFamily }
      : { mode: "wishlist", filters, sort: sortMode };
    showModal(
      <CollectionsModal
        initial={organizer} game={game} current={current}
        country={country} itad={discover ? !chart : itadConfigured} games={collectionGamesRef.current}
        sortLabels={discover ? [...DISCOVER_FEEDS, ...DISCOVER_ORDERS] : SORT_OPTIONS}
        onSave={saveOrganizer} onApply={applySelection} />
    );
  }, [activeTab, hotDealsFilters, hotDealsSort, order, chart, hotDealsIncludeFamily, filters, sortMode,
    account, organizer, country, itadConfigured, saveOrganizer, applySelection]);

  const discoverDetails = useRef<DiscoverDetails | null>(null);
  const newDealsGamesRef = useRef<WishlistGame[]>([]);
  const newDealsRevealRef = useRef<((index: number) => void) | null>(null);
  const detailGames = useRef<WishlistGame[]>([]);
  const collectionsAction = useRef(openCollections);
  collectionsAction.current = openCollections;
  const handleOpenCollections = useCallback((game?: WishlistGame) => {
    collectionsAction.current(game);
  }, []);
  detailGames.current = isNewDeals ? newDealsGamesRef.current : activeTab === "calendar"
    ? calendarSubTab === "recent" ? recentGames : calendarSections.flatMap(section => section.items)
    : filteredGames;

  const findSimilar = useCallback((game: WishlistGame) => {
    switchDiscoverFeed("for_you");
    setOrder("default");
    uiStateCache.hotDealsScrollTop = 0;
    uiStateCache.hotDealsLastAppId = null;
    setSimilar(game);
    setHotDealsSort("for_you");
    setActiveTab("hot_deals");
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, []);
  const returnSection = activeTab === "calendar" ? "Release Calendar" : activeTab === "hot_deals" ? "Discover" : "Wishlist";
  const returnTab = activeTab === "calendar" ? (calendarSubTab === "recent" ? "Recent" : "Upcoming")
    : activeTab === "hot_deals"
      ? (hotDealsSort === "for_you" && similar ? "Similar to " + similar.name : DISCOVER_FEEDS.find(feed => feed.data === hotDealsSort)?.label)
      : isNewDeals ? "New Deals" : group?.name ?? "All";
  const handleOpenDetails = useCallback((game: WishlistGame) => {
    const discover = activeTab === "hot_deals" ? discoverDetails.current : null;
    const results = discover?.games ?? (isNewDeals ? newDealsGamesRef.current : detailGames.current);
    const returnToCard = (appId: number) => {
      setDetailsPage(null);
      const current = discover ? discoverDetails.current?.games ?? [] : (isNewDeals ? newDealsGamesRef.current : detailGames.current);
      const index = current.findIndex(item => item.appId === appId);
      if (discover && index >= 0) discoverDetails.current?.reveal(index);
      else if (isNewDeals && index >= 0) newDealsRevealRef.current?.(index);
      else if (activeTab === "wishlist" && !isNewDeals) setVisibleLimit(limit => Math.max(limit, Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE));
      else if (activeTab === "calendar" && calendarSubTab === "upcoming" && index >= 0) {
        setCalendarVisibleLimit(limit => Math.max(limit, Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE));
      }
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
        returnSection={returnSection} returnTab={returnTab}
        game={game} games={results} country={country} familyName={familyLibrary.familyName}
        readOnly={readOnly} onReturn={returnToCard} onLeave={() => setDetailsPage(null)}
        onSimilar={findSimilar} onAdd={discover?.add} onIgnore={discover?.ignore}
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
  }, [activeTab, isNewDeals, readOnly, calendarSubTab, returnSection, returnTab, country, familyLibrary.familyName, handleRequestRemoveFromWishlist,
    findSimilar, mergeHltbUpdates, mergeMetacriticUpdates]);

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
  const currentActiveTags = activeTab === "hot_deals" ? hotDealsActiveTags : wishlistActiveTags;
  const chooseCollection = (collectionId?: string) => {
    setWishlistSubTab("all");
    setFilters(previous => ({ ...previous, collectionId }));
  };
  const chooseNewDeals = () => {
    shouldRestoreScrollRef.current = false;
    keepToolbarVisibleRef.current = true;
    setWishlistSubTab("new_deals");
  };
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
        onOptionsActionDescription={<span className="dwb-display-hint">Settings</span>}
        onOptionsButton={openView}
        onButtonDown={(event) => {
          if (event.defaultPrevented) return;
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
              shouldRestoreScrollRef.current = false;
              keepToolbarVisibleRef.current = true;
              if (tab) focusGamepadElement(null, tab);
              setActiveTab(tabs[index]);
            }
          } else if (button === GamepadButton.TRIGGER_LEFT || button === GamepadButton.TRIGGER_RIGHT) {
            const step = button === GamepadButton.TRIGGER_LEFT ? -1 : 1;
            if (activeTab === "wishlist" && readOnly && !organizer.groups.length) pageCards(step);
            else if (!is_repeat) {
              let next: number;
              if (activeTab === "hot_deals") {
                const index = DISCOVER_FEEDS.findIndex(f => f.data === hotDealsSort);
                next = (index + step + DISCOVER_FEEDS.length) % DISCOVER_FEEDS.length;
                chooseFeed(DISCOVER_FEEDS[next].data);
              } else if (activeTab === "calendar") {
                next = calendarSubTab === "upcoming" ? 1 : 0;
                shouldRestoreScrollRef.current = false;
                keepToolbarVisibleRef.current = true;
                setCalendarSubTab(next ? "recent" : "upcoming");
              } else {
                const sections: Array<string | undefined> = readOnly
                  ? [undefined, ...organizer.groups.map(g => g.id)]
                  : [undefined, "__new_deals__", ...organizer.groups.map(g => g.id)];
                const currentId = isNewDeals ? "__new_deals__" : group?.id;
                const index = Math.max(0, sections.indexOf(currentId));
                next = (index + step + sections.length) % sections.length;
                const chosen = sections[next];
                if (chosen === "__new_deals__") {
                  chooseNewDeals();
                } else {
                  uiStateCache.scrollTop = 0;
                  chooseCollection(chosen);
                }
              }
              const bar = scrollContainerRef.current;
              if (bar && !restoreFeed.current) {
                setScrollTopGuarded(bar, 0);
                const target = bar.querySelectorAll<HTMLElement>(".dwb-feed-bar .dwb-chip")[next];
                if (target) focusGamepadElement(null, target);
              }
            }
          } else if (button === GamepadButton.LSTICK_CLICK) {
            if (!is_repeat) handleOpenSearch();
          } else if ((activeTab === "wishlist" && !isNewDeals || activeTab === "hot_deals" && hotDealsSort !== "bundles") && button === GamepadButton.RSTICK_CLICK) {
            if (!is_repeat) handleOpenFilters();
          } else return;
          event.stopPropagation();
          event.preventDefault();
        }}
        onScroll={(e) => {
          if (restoringScrollRef.current) return;
          const top = (e.currentTarget as HTMLDivElement).scrollTop;
          if (activeTab === "hot_deals") {
            // The spinner can shrink the scroll range and clamp the previous tab's offset.
            if (!hotDealsSummary.loading) uiStateCache.hotDealsScrollTop = top;
          } else if (activeTab === "calendar") {
            if (calendarSubTab === "recent") {
              uiStateCache.recentScrollTop = top;
            } else {
              uiStateCache.calendarScrollTop = top;
            }
          } else if (activeTab === "wishlist" && !isNewDeals) {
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
            hotDealsSort !== "bundles" && !hotDealsSummary.loading &&
            !hotDealsSummary.needsItadKey && (
              <span className="dwb-summary">
                {hotDealsSummary.visibleCount !== hotDealsSummary.loadedCount
                  ? `${hotDealsSummary.visibleCount} of ${hotDealsSummary.loadedCount} games`
                  : `${hotDealsSummary.loadedCount} games`}
                {hotDealsSummary.excludedCount > 0
                  ? ` · ${hotDealsSummary.excludedCount} hidden`
                  : ""}
                {` · ${chart ? "Steam " : ""}${country}`}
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
            <FaSlidersH size={12} /> Settings
          </DialogButton>
          <DialogButton
            onClick={() => {
              setLibraryRefresh(n => n + 1);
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

      <BrowserToolbar unseen={journal.unseen} readOnly={readOnly} wishlistSubTab={wishlistSubTab} chooseNewDeals={chooseNewDeals}
        waitlist={() => showModal(<Waitlist games={gamesWithFamily}
          readOnly={readOnly} refresh={() => void loadWishlist(true)} />)}
        collections={organizer.groups} activeCollection={group?.id} chooseCollection={chooseCollection}
        activeTab={activeTab} setActiveTab={handleSelectTab} calendarSubTab={calendarSubTab} setCalendarSubTab={handleSelectCalendarSubTab}
        releasedCount={filters.releaseScope === "all" ? games.length : filters.releaseScope === "upcoming" ? unreleasedCount : releasedGames.length} recentCount={recentGames.length} unreleasedCount={unreleasedCount}
        filteredCount={filteredGames.length} scopedCount={scopedGames.length} hotDealsSummary={hotDealsSummary}
        currentSearchQuery={currentSearchQuery} currentModalFilterCount={currentModalFilterCount}
        currentHasAnyFilters={currentHasAnyFilters} currentActiveTags={currentActiveTags}
        handleOpenSearch={handleOpenSearch} handleOpenFilters={handleOpenFilters} openCollections={openCollections}
        pickRandom={pickRandom} handleRemoveFilterTag={handleRemoveFilterTag}
        reset={activeTab === "hot_deals" ? resetHotDealsFilters : resetFilters}
        clearSearch={() => (activeTab === "hot_deals" ? setHotDealsFilters : setFilters)(prev => ({ ...prev, searchQuery: "" }))}
        sortMode={sortMode} setSortMode={setSortMode} hotDealsSort={hotDealsSort} setHotDealsSort={chooseFeed} order={order} setOrder={setOrder}
      />

      {readOnly && <div style={{ color: "#becedb" }}>Viewing another account’s wishlist · Read only</div>}
      {isNewDeals ?
        <ChangeLog
          journal={journal}
          games={gamesWithFamily}
          filterMode={settings.newDealsFilter}
          country={country}
          hltbDisplay={settings.hltbDisplay}
          view={view}
          cardsPerRow={columns}
          nowEpochSec={nowEpochSec}
          open={handleOpenDetails}
          onOpenStore={handleOpenSteamStoreForGame}
          onSimilar={findSimilar}
          onCollections={handleOpenCollections}
          onRemoveOrIgnore={handleRequestRemoveFromWishlist}
          registerCardElement={registerCardElement}
          registerCardNav={registerCardNav}
          gamesRef={newDealsGamesRef}
          revealRef={newDealsRevealRef}
        />
        : activeTab === "hot_deals" && hotDealsSort === "bundles" ?
          <Bundles key={hotDealsRefreshNonce} country={country} configured={!!settings.itadApiKey} games={gamesWithFamily} />
        : activeTab === "hot_deals" ? (
        <HotDealsTab key={hotDealsSort} order={order}
          readOnly={readOnly}
          detailsOpen={!!detailsPage}
          restoreCardFocus={enteringBrowser.current || restoreFeed.current}
          playtimeAccount={revision.current && organizer.usePlaytime !== false ? account : ""}
          feedback={organizer.feedback} onRate={revision.current ? rateMatch : undefined}
          hidden={organizer.hiddenRecommendations} onDismiss={dismissMatch}
          wishlist={games} similar={similar} onSimilar={findSimilar} clearSimilar={() => setSimilar(undefined)}
          wishlistAppIds={wishlistAppIds}
          heroic={heroic.index}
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
          countGamesRef={hotDealsCountGamesRef}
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
            visibleLimit={calendarVisibleLimit}
            onLoadMore={loadMoreCalendar}
            scrollContainerRef={scrollContainerRef}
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
      ) : statusMessage && !games.length ? (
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
            <DialogButton onClick={() => openStoreSearch("")}>Search Steam Store</DialogButton>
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
              <DialogButton onClick={() => openStoreSearch(filters.searchQuery)}>Search Steam Store</DialogButton>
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
                  calendar={isUnreleasedGame(game, nowEpochSec) ? "upcoming" : undefined}
                  country={country}
                  hltbDisplay={settings.hltbDisplay}
                  view={view}
                  onOpenDetails={handleOpenDetails}
                  nowEpochSec={nowEpochSec}
                  onOpenStore={handleOpenSteamStoreForGame}
                  onSimilar={findSimilar}
                  onCollections={handleOpenCollections}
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
