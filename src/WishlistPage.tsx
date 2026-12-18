import { getSession, publishSettings, updateSession, useSessionField } from "./browserSession";
import { StoreSearch } from "./StoreSearch";
import { addAppToSteamWishlist, ownedSteamIds } from "./steamClient";
import { ChangeLog, markNewDealsSeen, nextNewDealsFilter, useJournal, useNewDealsSince } from "./ChangeLog";
import { dealPriceScope, newDealsSections, normalizeNewDealsFilter } from "./changes";
import { useHeroic } from "./heroic";
import { PAGE_CSS } from "./browserStyles";
import { useOrganizer } from "./useOrganizer";
import { useWishlistNavigation, useWishlistPagination } from "./useWishlistNavigation";
import { useWishlistData } from "./useWishlistData";
import { BrowserToolbar, SORT_OPTIONS } from "./BrowserToolbar";
import { focusGamepadElement } from "./gamepadFocus";
import { DEFAULT_VIEW } from "./types";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  FaArrowUp,
  FaSync,
  FaSlidersH,
} from "react-icons/fa";
import { CollectionsModal } from "./CollectionsModal";
import { collectionGames, randomGame, type Selection } from "./collections";
import { FiltersModal } from "./FiltersModal";
import { useCardMetadata, useMetadataUpdates } from "./metadata";
import { openSettings } from "./ViewModal";
import { useWheelHidesFocus } from "./wheelFocus";
import { GameCard, setCountdownClockPaused } from "./GameCard";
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
  DiscoverDetails,
  HotDealsSortMode,
  NewDealsFilterMode,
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
const PageStyles = React.memo(() => <style>{PAGE_CSS}</style>);

export const WishlistPage: React.FC = () => {
  const [account] = useState(() => selectBrowserAccount(detectCurrentSteamId()));
  const [activeTab, setActiveTab] = useSessionField("activeTab");
  const [wishlistSubTab, setWishlistSubTab] = useSessionField("wishlistSubTab");
  const [calendarSubTab, setCalendarSubTab] = useSessionField("calendarSubTab");
  const [detailsPage, setDetailsPage] = useState<React.ReactElement | null>(null);
  const { settings, games, setGames, loading, refreshing, metadataReady, country, itadConfigured,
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
  const [visibleLimit, setVisibleLimit] = useSessionField("visibleLimit");
  const [calendarVisibleLimit, setCalendarVisibleLimit] = useSessionField("calendarVisibleLimit");
  const loadMoreCalendar = useCallback(() => setCalendarVisibleLimit(prev => prev + PAGE_SIZE), []);
  const [hotDealsRefreshNonce, setHotDealsRefreshNonce] = useSessionField("discoverRevision");

  const [libraryRefresh, setLibraryRefresh] = useSessionField("libraryRefresh");
  const heroic = useHeroic(account, settings, libraryRefresh);
  const [filters, setFilters] = useSessionField("filters");
  const { organizer, revision, saveOrganizer, rateMatch, dismissMatch } = useOrganizer(account);
  const [similar, setSimilar] = useState<WishlistGame>();
  const [hotDealsSort] = useSessionField("hotDealsSort");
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
    if (!settings.itadApiKey && hotDealsSort === "for_you" && !similar) chooseFeed("trending");
  }, [metadataReady, settings.itadApiKey, hotDealsSort, similar, chooseFeed]);
  const chart = hotDealsSort === "popular" || hotDealsSort === "trending";
  const [sharedFilters, setHotDealsFilters] = useSessionField("hotDealsFilters");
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
  const [hotDealsIncludeFamily, setHotDealsIncludeFamily] = useSessionField("hotDealsIncludeFamily");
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

  const {
    enteringBrowser, bumperTarget, scrollContainerRef, restoringScrollRef, setScrollTopGuarded,
    handleSelectTab, handleSelectCalendarSubTab, chooseNewDeals,
  } = useWishlistNavigation(loading, isNewDeals, restoreFeed);
  const removingAppIdsRef = useRef<Set<number>>(new Set());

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
    dealPriceScope(itadConfigured, settings),
    !itadError,
    settings.newDealsFilter,
    settings.newDealsNotify,
    nowEpochSec
  );
  const newDealsSince = useNewDealsSince(journal.account, journal.log);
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

  const {
    cardNavRefs, pendingRemoveFocusAppIdRef, handleLoadMore, registerCardElement, registerCardNav,
  } = useWishlistPagination(visibleGames, filteredGames, scrollContainerRef, PAGE_SIZE);

  const summary = useMemo(() => summarizeWishlist(filteredGames, nowEpochSec), [filteredGames, nowEpochSec]);
  const visibleGamesRef = useRef(visibleGames);
  visibleGamesRef.current = visibleGames;

  const handleOpenSteamStoreForGame = useCallback((game: WishlistGame) => {
    openSteamStorePage(game.appId);
  }, []);

  // The New Deals filter is the same setting as Settings → Show in New Deals,
  // so the tab count always matches the list.
  const chooseNewDealsFilter = useCallback(async (mode: NewDealsFilterMode) => {
    const before = getSession().settings;
    if (normalizeNewDealsFilter(before.newDealsFilter) === mode) return;
    publishSettings({ ...before, newDealsFilter: mode });
    try {
      publishSettings(await call<[Partial<WishlistSettings>], WishlistSettings>("save_settings", { newDealsFilter: mode }));
    } catch {
      if (getSession().settings.newDealsFilter === mode) publishSettings({ ...getSession().settings, newDealsFilter: before.newDealsFilter });
      toaster.toast({ title: "Wishlist Browser", body: "Couldn’t save the New Deals filter." });
    }
  }, []);

  const { mergeHltbUpdates, mergeMetacriticUpdates } = useMetadataUpdates(setGames);

  const newDealsMetadataGames = useMemo(() => {
    if (!isNewDeals || !journal.log?.events?.length) return visibleGames;
    // Load card details in the order New Deals shows them.
    const out = newDealsSections(journal.log, gamesWithFamily, normalizeNewDealsFilter(settings.newDealsFilter),
      journal.complete, nowEpochSec, newDealsSince).flatMap(s => s.deals.map(deal => deal.game)).slice(0, PAGE_SIZE);
    return out.length ? out : visibleGames;
  }, [isNewDeals, journal.log, journal.complete, gamesWithFamily, visibleGames, settings.newDealsFilter, nowEpochSec,
    newDealsSince]);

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

  const scanStatus = [
    scanHltb && hltbRunning && "Checking playtimes",
    scanMc && mcRunning && `Scanning MC ${mcLoadedReleasedCount}/${scopedGames.length}`,
  ].filter(Boolean).join(" · ");

  const openView = () => openSettings("display");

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
          onAdd={readOnly || existing || ownedSteamIds().has(item.appId) ? undefined : g => { void add(g).then(back); }}
          onReturn={back} onLeave={() => setDetailsPage(null)} onSimilar={findSimilar}
          onHltbLoaded={() => {}} onMetacriticLoaded={() => {}} />);
      }} />);
  };
  const handleOpenSearch = () => {
    if (activeTab === "calendar" || isNewDeals) {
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
        showFamilyOption={allScoped.some(game => !!game.familyCopies) || (filters.familyFilter ?? "all") !== "all"}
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
        setGames(prev => prev.filter(g => g.appId !== game.appId));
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

  const applySelection = useCallback((selection: Selection) => {
    if (selection.mode === "wishlist") {
      uiStateCache.scrollTop = 0;
      updateSession({ sortCustomized: true });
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
      setOrder(selection.order ?? "default");
      setHotDealsIncludeFamily(selection.includeFamily);
    }
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  }, []);

  const openCollections = useCallback((game?: WishlistGame, recommendations = false) => {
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
        initial={organizer} game={game} current={current} recommendations={recommendations}
        country={country} itad={discover ? !chart : itadConfigured} games={collectionGamesRef.current}
        sortLabels={discover ? [...DISCOVER_FEEDS, ...DISCOVER_ORDERS] : SORT_OPTIONS}
        onSave={saveOrganizer} onApply={applySelection} />
    );
  }, [activeTab, hotDealsFilters, hotDealsSort, order, chart, hotDealsIncludeFamily, filters, sortMode,
    account, organizer, country, itadConfigured, saveOrganizer, applySelection]);

  const discoverDetails = useRef<DiscoverDetails | null>(null);
  const newDealsGamesRef = useRef<WishlistGame[]>([]);
  const pageRef = useRef<HTMLDivElement>(null);
  // Offer a way back once the list has scrolled more than a screen.
  const [scrolledDown, setScrolledDown] = useState(false);
  const jumpToTop = () => {
    const browser = scrollContainerRef.current;
    if (!browser) return;
    const card = browser.querySelector<HTMLElement>(".dwb-card");
    const target = card ?? browser.querySelector<HTMLElement>(".dwb-tab-bar .dwb-chip-active");
    if (target) focusGamepadElement(card ? cardNavRefs.current.get(Number(card.dataset.dwbAppid)) : null, target);
    browser.scrollTop = 0;
  };
  useWheelHidesFocus(pageRef);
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
        onReturn={returnToCard} onLeave={() => setDetailsPage(null)}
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
  const currentHasAnyFilters =
    activeTab === "hot_deals" ? hasActiveHotDealsFilters : hasActiveFilters;

  return (
    <div
      ref={pageRef}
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
        actionDescriptionMap={scrolledDown ? { [GamepadButton.SELECT]: "Back to top" } : undefined}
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
              if (tab) focusGamepadElement(null, tab);
              handleSelectTab(tabs[index]);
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
                handleSelectCalendarSubTab(next ? "recent" : "upcoming");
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
          } else if (button === GamepadButton.SELECT) {
            if (!is_repeat) jumpToTop();
          } else if (button === GamepadButton.LSTICK_CLICK) {
            if (!is_repeat) handleOpenSearch();
          } else if (isNewDeals && button === GamepadButton.SECONDARY) {
            if (!is_repeat) {
              // Keep focus on the same game as its card moves out of the New section.
              const doc = scrollContainerRef.current?.ownerDocument;
              const appId = Number((doc?.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-dwb-appid]")?.dataset.dwbAppid);
              markNewDealsSeen(journal.account, journal.log);
              if (appId) window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
                const card = doc?.querySelector<HTMLElement>(`[data-dwb-appid="${appId}"]`) ?? null;
                if (card) focusGamepadElement(cardNavRefs.current.get(appId), card);
              }));
            }
          } else if (isNewDeals && button === GamepadButton.RSTICK_CLICK) {
            if (!is_repeat) void chooseNewDealsFilter(nextNewDealsFilter(settings.newDealsFilter));
          } else if ((activeTab === "wishlist" && !isNewDeals || activeTab === "hot_deals") && button === GamepadButton.RSTICK_CLICK) {
            if (!is_repeat) handleOpenFilters();
          } else if ((activeTab === "wishlist" && !isNewDeals || activeTab === "hot_deals") && button === GamepadButton.SECONDARY) {
            if (!is_repeat) openCollections();
          } else return;
          event.stopPropagation();
          event.preventDefault();
        }}
        onScroll={(e) => {
          const container = e.currentTarget as HTMLDivElement;
          setScrolledDown(container.scrollTop > container.clientHeight);
          if (restoringScrollRef.current) return;
          const top = container.scrollTop;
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
          marginBottom: "8px",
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
            {isNewDeals ? "New Deals" : returnSection}
          </span>

          {activeTab === "hot_deals" ? (
            !hotDealsSummary.loading &&
            !hotDealsSummary.needsItadKey && (
              <span className="dwb-summary">
                {hotDealsSummary.visibleCount === hotDealsSummary.loadedCount
                  ? `${hotDealsSummary.visibleCount} games`
                  : `${hotDealsSummary.visibleCount} matches from ${hotDealsSummary.loadedCount} eligible games`}
                {chart && (hotDealsSort === "trending" ? " · Biggest weekly rank gains" : " · Most players online now")}
                {` · ${chart ? "Steam " : ""}${country}`}
                {hotDealsSummary.checkingPlaytimes ? " · Checking playtimes" : ""}
                {hotDealsSummary.checkingRatings
                  ? ` · Scanning MC ${hotDealsSummary.mcLoadedCount}/${hotDealsSummary.loadedCount}`
                  : ""}
              </span>
            )
          ) : activeTab === "calendar" ? (
            <span className="dwb-summary">{calendarSubTab === "recent"
              ? `${recentGames.length} released in the last 30 days` : `${unreleasedCount} upcoming releases`} · {country}</span>
          ) : isNewDeals ? (
            <span className="dwb-summary">Wishlist price drops · Last 30 days · {country}</span>
          ) : (
            games.length > 0 && (
              <span className="dwb-summary">
                {summary.total !== scopedGames.length && `${summary.total} of `}
                {scopedGames.length} {filters.releaseScope === "all" ? "games" : filters.releaseScope === "upcoming" ? "upcoming" : "released"}
                {!group && !hasActiveFilters && unreleasedCount > 0 && ` · ${unreleasedCount} upcoming`}
                {" · "}{summary.onSaleCount} on sale
                {itadConfigured ? ` · ${summary.historicalLowCount} at all-time low` : ""}
                {summary.inFamilyCount > 0 ? ` · ${summary.inFamilyCount} in family` : ""}
                {` · ${country}`}
                {scanStatus && <span className="dwb-scan-status">{scanStatus}</span>}
              </span>
            )
          )}
        </div>

        <Focusable flow-children="row" style={{ display: "flex", flexShrink: 0, gap: 8 }}>
          <DialogButton onClick={openView} style={{ width: "auto", minWidth: 90, padding: "8px 14px" }}>
            <span className="dwb-settings-button-label">
              <FaSlidersH size={12} /> Settings <span className="dwb-bumper dwb-bumper-hint" aria-label="Y button">Y</span>
            </span>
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
            disabled={refreshing || loading || (activeTab === "hot_deals" && hotDealsSummary.loading)}
            aria-label="Refresh" onOKActionDescription="Refresh"
            style={{
              width: "40px",
              minWidth: "40px",
              justifyContent: "center",
              padding: "8px",
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            {refreshing || (activeTab === "hot_deals" && hotDealsSummary.loading)
              ? <Spinner style={{ width: 14, height: 14 }} /> : <FaSync size={14} title="Refresh" />}
          </DialogButton>
        </Focusable>
      </Focusable>

      <BrowserToolbar unseen={journal.unseen} readOnly={readOnly} wishlistSubTab={wishlistSubTab} chooseNewDeals={chooseNewDeals}
        collections={organizer.groups} activeCollection={group?.id} chooseCollection={chooseCollection}
        activeTab={activeTab} setActiveTab={handleSelectTab} calendarSubTab={calendarSubTab} setCalendarSubTab={handleSelectCalendarSubTab}
        itadConfigured={!!settings.itadApiKey} recentCount={recentGames.length} unreleasedCount={unreleasedCount}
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
          onFilterChange={chooseNewDealsFilter}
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
        : activeTab === "hot_deals" ? (
        <HotDealsTab key={hotDealsSort} order={order} onSetup={() => openSettings("services")}
          onRecommendations={() => openCollections(undefined, true)}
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
          Tip: Add a free IsThereAnyDeal API key (from isthereanydeal.com/dev/app/) in Settings →
          Services &amp; data to unlock <strong>all-time lows</strong> and multi-store deal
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
      {scrolledDown && !detailsPage && (
        // Plain button: for mouse and touch only, so D-pad navigation never lands on it.
        <button type="button" className="dwb-back-to-top" onClick={jumpToTop}>
          <FaArrowUp size={12} aria-hidden="true" /> Back to top
          <span className="dwb-bumper dwb-bumper-hint" aria-label="View button">View</span>
        </button>
      )}
      {detailsPage}
    </div>
  );
};
