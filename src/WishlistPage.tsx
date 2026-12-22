import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toaster } from "@decky/api";
import {
  DialogButton,
  Focusable,
  GamepadButton,
  Navigation,
  NavEntryPositionPreferences,
  showModal,
  Spinner,
} from "@decky/ui";
import { FaArrowUp } from "react-icons/fa";
import { handleBrowserButton } from "./browserButtons";
import { afterRender, focusCard, jumpToTop, pageCards, returnToCard } from "./browserCards";
import { browserDownOrRight } from "./browserNavigation";
import { updateSession, useSessionField } from "./browserSession";
import { PAGE_CSS } from "./browserStyles";
import { discoverSummary, READ_ONLY_NOTE, wishlistSummary } from "./browserSummary";
import { BrowserToolbar, browserTabs, SORT_OPTIONS } from "./BrowserToolbar";
import { ChangeLog } from "./ChangeLog";
import { NEW_DEALS_FILTERS, stepNewDealsFilter } from "./changes";
import { CollectionsModal } from "./CollectionsModal";
import { randomGame, type Selection } from "./collections";
import { FiltersModal } from "./FiltersModal";
import { setCountdownClockPaused } from "./GameCard";
import { GameDetailsPage } from "./GameDetailsPage";
import { focusGamepadElement } from "./gamepadFocus";
import { useHeroic } from "./heroic";
import { DISCOVER_FEEDS, DISCOVER_ORDERS, HotDealsTab } from "./HotDealsTab";
import { useInputMode, useInputWatcher } from "./inputMode";
import { useCardMetadata, useMetadataUpdates } from "./metadata";
import { RecentReleasesTab } from "./RecentReleasesTab";
import { ReleaseCalendarTab } from "./ReleaseCalendarTab";
import { SearchModal } from "./SearchModal";
import { showStoreSearch } from "./showStoreSearch";
import { detectCurrentSteamId, openSteamStorePage } from "./steamClient";
import { DEFAULT_VIEW, type WishlistFilters, type WishlistGame } from "./types";
import { createResetFilters, selectBrowserAccount, uiStateCache, useCachedField } from "./uiStateCache";
import { useDiscoverControls } from "./useDiscoverControls";
import { useFamilyGames } from "./useFamilyGames";
import { useNewDeals } from "./useNewDeals";
import { useOpenDetailsRequest } from "./useOpenDetailsRequest";
import { useOrganizer } from "./useOrganizer";
import { useWishlistData } from "./useWishlistData";
import { useWishlistLists } from "./useWishlistLists";
import { useWishlistNavigation, useWishlistPagination } from "./useWishlistNavigation";
import { useWishlistRemoval } from "./useWishlistRemoval";
import { clearSingleFilter, countActiveModalFilters, getActiveFilterTags, type ActiveFilterTag } from "./utils";
import { openSettings } from "./ViewModal";
import { useWheelHidesFocus } from "./wheelFocus";
import { WishlistTab } from "./WishlistTab";

const PAGE_SIZE = 30;
const PageStyles = React.memo(() => <style>{PAGE_CSS}</style>);
const openStore = (game: WishlistGame) => openSteamStorePage(game.appId);
const openView = () => openSettings("display");
/** Enough pages to include the game at this position. */
const pagesFor = (index: number) => Math.ceil((index + 1) / PAGE_SIZE) * PAGE_SIZE;

export const WishlistPage: React.FC = () => {
  const [account] = useState(() => selectBrowserAccount(detectCurrentSteamId()));
  const [refreshFailed] = useCachedField("refreshFailed");
  const [fetchedAt] = useCachedField("fetchedAt");
  const [activeTab, setActiveTab] = useSessionField("activeTab");
  const [calendarSubTab, setCalendarSubTab] = useSessionField("calendarSubTab");
  const [detailsPage, setDetailsPage] = useState<React.ReactElement | null>(null);
  const wishlistData = useWishlistData(Boolean(detailsPage));
  const { settings, games, setGames, loading, refreshing, metadataReady, country, itadConfigured,
    itadError, statusMessage, sortMode, setSortMode, familyLibrary, loadGenRef, nowEpochSec,
    loadWishlist } = wishlistData;
  useEffect(() => {
    if (typeof setCountdownClockPaused === "function") {
      setCountdownClockPaused(Boolean(detailsPage));
      return () => setCountdownClockPaused(false);
    }
  }, [detailsPage]);
  const view = settings.cardView ?? DEFAULT_VIEW;
  const columns = view.layout === "list" ? 1 : settings.cardsPerRow;
  const readOnly = !!settings.steamIdOverride && settings.steamIdOverride !== account;
  const isNewDeals = activeTab === "new_deals" && !readOnly;
  const onWishlist = activeTab === "wishlist";
  const onDiscover = activeTab === "hot_deals";
  // Another account's wishlist has no deal history of ours to show.
  useLayoutEffect(() => {
    if (readOnly && activeTab === "new_deals") setActiveTab("wishlist");
  }, [readOnly, activeTab]);
  const [visibleLimit, setVisibleLimit] = useSessionField("visibleLimit");
  const [calendarVisibleLimit, setCalendarVisibleLimit] = useSessionField("calendarVisibleLimit");
  const loadMoreCalendar = useCallback(() => setCalendarVisibleLimit(prev => prev + PAGE_SIZE), []);
  const [discoverRevision, setDiscoverRevision] = useSessionField("discoverRevision");

  const [libraryRefresh, setLibraryRefresh] = useSessionField("libraryRefresh");
  const heroic = useHeroic(account, settings, libraryRefresh);
  const [filters, setFilters] = useSessionField("filters");
  const { organizer, revision, saveOrganizer, rateMatch, dismissMatch } = useOrganizer(account);
  const discover = useDiscoverControls(settings, country, metadataReady);
  const { showSimilar, applySelection: applyDiscoverSelection, detailsRef: discoverDetailsRef } = discover;
  useEffect(() => {
    if (heroic.enabled) return;
    const reset = (previous: WishlistFilters) => previous.externalFilter && previous.externalFilter !== "all"
      ? clearSingleFilter(previous, "externalFilter") : previous;
    setFilters(reset);
    discover.setFilters(reset);
  }, [heroic.enabled, filters.externalFilter, discover.savedFilters.externalFilter]);

  const {
    enteringBrowser, bumperTarget, scrollContainerRef, restoringScrollRef, setScrollTopGuarded,
    handleSelectTab, handleSelectCalendarSubTab,
  } = useWishlistNavigation(loading, isNewDeals, discover.restoreFeed);

  // Reset pagination only when filters or sort change after mount
  const prevFilterSortKeyRef = useRef(JSON.stringify({ filters, sortMode }));
  useEffect(() => {
    const nextKey = JSON.stringify({ filters, sortMode });
    if (prevFilterSortKeyRef.current !== nextKey) {
      prevFilterSortKeyRef.current = nextKey;
      setVisibleLimit(PAGE_SIZE);
    }
  }, [filters, sortMode]);

  const { wishlistAppIds, gamesWithFamily } = useFamilyGames({ ...wishlistData, heroic: heroic.index });
  const newDeals = useNewDeals({
    account: readOnly ? "" : account, open: isNewDeals, ready: metadataReady && !loading && !refreshing && !refreshFailed,
    games: gamesWithFamily, country, settings, itadConfigured, itadError, nowEpochSec,
  });

  const group = organizer.groups.find(g => g.id === filters.collectionId);
  const lists = useWishlistLists({ games: gamesWithFamily, activeTab, calendarSubTab, filters, sortMode, group, nowEpochSec });
  const { unreleasedCount, recentGames, calendarSections, scopedGames, filteredGames } = lists;
  const visibleGames = useMemo(
    () => filteredGames.slice(0, visibleLimit),
    [filteredGames, visibleLimit]
  );
  const {
    cardNavRefs, pendingRemoveFocusAppIdRef, handleLoadMore, registerCardElement, registerCardNav,
  } = useWishlistPagination(visibleGames, filteredGames, scrollContainerRef, PAGE_SIZE);
  const requestRemove = useWishlistRemoval({ account, readOnly, setGames, visibleGames, pendingRemoveFocusAppIdRef });

  const { mergeHltbUpdates, mergeMetacriticUpdates } = useMetadataUpdates(setGames);
  // Load card details in the order New Deals shows them.
  const newDealsMetadataGames = useMemo(() => newDeals.listed.length ? newDeals.listed.slice(0, PAGE_SIZE) : visibleGames,
    [newDeals.listed, visibleGames]);
  const onRecent = activeTab === "calendar" && calendarSubTab === "recent";
  const scanHltb = onWishlist && (filters.lengthFilter !== "any" || sortMode === "hltb_asc");
  const scanMc = onWishlist && (filters.minMetacritic > 0 || sortMode === "metacritic");
  const scanScope = useMemo(() => ({ wishlistAppIds, group }), [wishlistAppIds, group]);
  const { hltbRunning, mcRunning } = useCardMetadata({
    scope: scanScope,
    showMc: view.fields.includes("metacritic"),
    generation: loadGenRef,
    enabled: !detailsPage && metadataReady && !loading && !refreshing && (onWishlist || isNewDeals || onRecent),
    visible: onRecent ? recentGames : isNewDeals ? newDealsMetadataGames : visibleGames,
    nextRow: isNewDeals ? [] : filteredGames.slice(visibleLimit, visibleLimit + columns),
    all: scopedGames,
    autoHltb: settings.autoFetchHltb && (settings.hltbDisplay !== "off" || scanHltb),
    scanHltb,
    scanMc,
    mergeHltb: mergeHltbUpdates,
    mergeMc: mergeMetacriticUpdates,
  });
  const mcLoadedCount = useMemo(
    () => scanMc ? scopedGames.filter((g) => g.metacriticLoaded).length : 0,
    [scanMc, scopedGames]
  );
  const scanStatus = [
    scanHltb && hltbRunning && "Checking playtimes",
    scanMc && mcRunning && `Scanning MC ${mcLoadedCount}/${scopedGames.length}`,
  ].filter(Boolean).join(" · ");

  const activeFilterCount = useMemo(() => countActiveModalFilters(filters, { mode: "wishlist" }), [filters]);
  const activeTags = useMemo(() => getActiveFilterTags(filters, { mode: "wishlist", country }), [filters, country]);
  const hasActiveFilters = activeFilterCount > 0 || filters.searchQuery.trim().length > 0;
  const resetFilters = () => {
    uiStateCache.scrollTop = 0;
    setFilters(createResetFilters());
  };
  const removeTag = ({ key, value }: ActiveFilterTag) => setFilters((prev) => clearSingleFilter(prev, key, value));
  const chooseCollection = (collectionId?: string) => {
    setFilters(previous => ({ ...previous, collectionId }));
  };

  const addToList = useCallback((game: WishlistGame) => {
    if (account !== detectCurrentSteamId()) return;
    setGames((prev) => {
      if (prev.some((g) => g.appId === game.appId)) return prev;
      return [{ ...game, dateAdded: Math.floor(Date.now() / 1000), wishlistOrder: prev.length }, ...prev];
    });
  }, [account]);

  const scrollToTop = () => {
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
  };
  const findSimilar = useCallback((game: WishlistGame) => {
    showSimilar(game);
    setActiveTab("hot_deals");
    scrollToTop();
  }, [showSimilar]);

  const openStoreSearch = (initial: string) => showStoreSearch(initial, { account, readOnly, country,
    heroic: heroic.index, familyLibrary, setDetailsPage, onAdded: addToList, onSimilar: findSimilar });
  const openSearch = () => {
    if (activeTab === "calendar" || isNewDeals) {
      openStoreSearch("");
      return;
    }
    const { searchQuery } = onDiscover ? discover.filters : filters;
    const apply = onDiscover ? discover.setFilters : setFilters;
    showModal(
      <SearchModal store={openStoreSearch}
        initialQuery={searchQuery}
        title={onDiscover ? "Search Discover" : undefined}
        onApply={(q) => apply((prev) => ({ ...prev, searchQuery: q }))}
      />
    );
  };

  const openFilters = () => {
    if (onDiscover) {
      showModal(
        <FiltersModal
          mode="hot_deals"
          initialFilters={discover.filters}
          country={country}
          itadConfigured={!discover.chart}
          showHeroic={heroic.enabled}
          showFamilyOption={familyLibrary.inFamily || discover.includeFamily}
          initialIncludeFamilyGames={discover.includeFamily}
          gamesForCount={discover.unexcludedRef.current}
          countGames={discover.countGamesRef.current ?? undefined}
          nowEpochSec={nowEpochSec}
          onApply={discover.applyFilters}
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
        showFamilyOption={lists.allScoped.some(game => !!game.familyCopies) || (filters.familyFilter ?? "all") !== "all"}
        gamesForCount={lists.allScoped}
        nowEpochSec={nowEpochSec}
        onApply={(nextFilters) => setFilters(nextFilters)}
      />
    );
  };

  const applySelection = useCallback((selection: Selection) => {
    if (selection.mode === "wishlist") {
      uiStateCache.scrollTop = 0;
      updateSession({ sortCustomized: true });
      // Game actions can open Collections from a New Deals card.
      setActiveTab("wishlist");
      setFilters(selection.filters);
      setSortMode(selection.sort);
      setVisibleLimit(PAGE_SIZE);
    } else {
      applyDiscoverSelection(selection);
    }
    scrollToTop();
  }, [applyDiscoverSelection]);

  const openCollections = (game?: WishlistGame, recommendations = false) => {
    if (!revision.current || account !== detectCurrentSteamId()) {
      toaster.toast({ title: "Collections unavailable", body: "Sign in to Steam and reopen the browser." });
      return;
    }
    const current: Selection = onDiscover
      ? { mode: "hot_deals", filters: discover.filters, sort: discover.sort, order: discover.order,
        includeFamily: discover.includeFamily }
      : { mode: "wishlist", filters, sort: sortMode };
    showModal(
      <CollectionsModal
        initial={organizer} game={game} current={current} recommendations={recommendations}
        country={country} itad={onDiscover ? !discover.chart : itadConfigured} games={gamesWithFamily}
        sortLabels={onDiscover ? [...DISCOVER_FEEDS, ...DISCOVER_ORDERS] : SORT_OPTIONS}
        onSave={saveOrganizer} onApply={applySelection} />
    );
  };
  // Background metadata patches replace game objects. Keep the card action stable.
  const collectionsAction = useRef(openCollections);
  collectionsAction.current = openCollections;
  const openGameCollections = useCallback((game: WishlistGame) => collectionsAction.current(game), []);

  const pageRef = useRef<HTMLDivElement>(null);
  // Offer a way back once the list has scrolled more than a screen.
  const [scrolledDown, setScrolledDown] = useState(false);
  const backToTop = () => jumpToTop(scrollContainerRef.current, cardNavRefs);
  useWheelHidesFocus(pageRef);
  useInputWatcher(pageRef);
  const inputMode = useInputMode();

  // The list that Deals & Details pages through, read again when it closes.
  const newDealsGamesRef = useRef<WishlistGame[]>([]);
  const newDealsRevealRef = useRef<((index: number) => void) | null>(null);
  const listedGames = useRef<WishlistGame[]>([]);
  listedGames.current = activeTab === "calendar"
    ? onRecent ? recentGames : calendarSections.flatMap(section => section.items)
    : filteredGames;
  const returnSection = activeTab === "calendar" ? "Release Calendar" : onDiscover ? "Discover"
    : isNewDeals ? "New Deals" : "Wishlist";
  const returnTab = activeTab === "calendar" ? (onRecent ? "Recent" : "Upcoming")
    : onDiscover
      ? (discover.sort === "for_you" && discover.similar ? "Similar to " + discover.similar.name
        : DISCOVER_FEEDS.find(feed => feed.data === discover.sort)?.label)
      : isNewDeals ? NEW_DEALS_FILTERS.find(f => f.mode === newDeals.filter)?.label
        : group?.name ?? "All";
  const openDetails = useCallback((game: WishlistGame) => {
    const feed = onDiscover ? discoverDetailsRef.current : null;
    const currentGames = () => feed ? discoverDetailsRef.current?.games ?? []
      : isNewDeals ? newDealsGamesRef.current : listedGames.current;
    const onReturn = (appId: number) => {
      setDetailsPage(null);
      const index = currentGames().findIndex(item => item.appId === appId);
      if (feed && index >= 0) discoverDetailsRef.current?.reveal(index);
      else if (isNewDeals && index >= 0) newDealsRevealRef.current?.(index);
      else if (onWishlist) setVisibleLimit(limit => Math.max(limit, pagesFor(index)));
      else if (activeTab === "calendar" && !onRecent && index >= 0) {
        setCalendarVisibleLimit(limit => Math.max(limit, pagesFor(index)));
      }
      afterRender(() => returnToCard(scrollContainerRef.current, cardNavRefs, appId));
    };
    setDetailsPage(
      <GameDetailsPage
        returnSection={returnSection} returnTab={returnTab}
        game={game} games={currentGames()} country={country} familyName={familyLibrary.familyName}
        onReturn={onReturn} onLeave={() => setDetailsPage(null)}
        onSimilar={findSimilar} onAdd={feed?.add} onIgnore={feed?.ignore}
        onCollections={onWishlist ? openGameCollections : undefined}
        onRequestRemoveFromWishlist={onDiscover ? undefined : requestRemove}
        onHltbLoaded={(appId, hltb) => {
          mergeHltbUpdates({ [String(appId)]: hltb });
          feed?.onHltbLoaded(appId, hltb);
        }}
        onMetacriticLoaded={(appId, mc) => {
          mergeMetacriticUpdates({ [String(appId)]: mc });
          feed?.onMetacriticLoaded(appId, mc);
        }}
      />
    );
  }, [activeTab, isNewDeals, onRecent, returnSection, returnTab, country, familyLibrary.familyName, requestRemove,
    discoverDetailsRef, findSimilar, mergeHltbUpdates, mergeMetacriticUpdates]);
  useOpenDetailsRequest({ ready: !loading && !detailsPage, settled: metadataReady && !refreshing,
    newDeals: newDeals.listed, games: gamesWithFamily, open: openDetails });

  const pickRandom = () => {
    const pool = onDiscover ? discoverDetailsRef.current?.games ?? [] : filteredGames;
    const game = randomGame(pool);
    if (game && !(onDiscover && (discover.summary.loading || discover.summary.needsItadKey))) {
      openDetails(game);
    } else {
      toaster.toast({ title: "Random pick", body: "No matching games available yet." });
    }
  };

  const refresh = () => {
    setLibraryRefresh(n => n + 1);
    if (onDiscover) setDiscoverRevision(n => n + 1);
    else loadWishlist(true);
  };

  // New Deals and Calendar show their counts on their sections, so they only need a line for a warning.
  const summary = onDiscover ? discoverSummary(discover, country)
    : onWishlist && games.length > 0
      ? wishlistSummary({ ...lists, releaseScope: filters.releaseScope, inCollection: !!group, hasActiveFilters,
        itadConfigured, country, readOnly, scanStatus })
      : readOnly ? <>{READ_ONLY_NOTE}</> : null;

  const stepTab = (step: -1 | 1) => {
    const tabs = browserTabs(readOnly);
    const index = (Math.max(0, tabs.indexOf(activeTab)) + step + tabs.length) % tabs.length;
    // Move focus before the previous tab's card tree unmounts.
    const tab = scrollContainerRef.current?.querySelectorAll<HTMLElement>(".dwb-main-tabs > .dwb-chip")[index];
    bumperTarget.current = tab ?? null;
    if (tab) focusGamepadElement(null, tab);
    handleSelectTab(tabs[index]);
  };
  /** Select the next section of the open tab, and return its position in the section bar. */
  const chooseNextSection = (step: -1 | 1) => {
    if (onDiscover) {
      const index = DISCOVER_FEEDS.findIndex(f => f.data === discover.sort);
      const next = (index + step + DISCOVER_FEEDS.length) % DISCOVER_FEEDS.length;
      discover.chooseFeed(DISCOVER_FEEDS[next].data);
      return next;
    }
    if (activeTab === "calendar") {
      const next = calendarSubTab === "upcoming" ? 1 : 0;
      handleSelectCalendarSubTab(next ? "recent" : "upcoming");
      return next;
    }
    if (isNewDeals) {
      const mode = stepNewDealsFilter(newDeals.filter, step);
      void newDeals.chooseFilter(mode);
      return NEW_DEALS_FILTERS.findIndex(filter => filter.mode === mode);
    }
    const sections: Array<string | undefined> = [undefined, ...organizer.groups.map(g => g.id)];
    const index = Math.max(0, sections.indexOf(group?.id));
    const next = (index + step + sections.length) % sections.length;
    uiStateCache.scrollTop = 0;
    chooseCollection(sections[next]);
    return next;
  };
  const stepSection = (step: -1 | 1, repeat: boolean) => {
    // Without collections, Wishlist has a single section, so the triggers page through the cards.
    if (onWishlist && !organizer.groups.length) {
      pageCards(scrollContainerRef.current, step);
      return;
    }
    if (repeat) return;
    const next = chooseNextSection(step);
    const browser = scrollContainerRef.current;
    if (!browser || discover.restoreFeed.current) return;
    setScrollTopGuarded(browser, 0);
    const target = browser.querySelectorAll<HTMLElement>(".dwb-feed-bar .dwb-chip")[next];
    if (target) focusGamepadElement(null, target);
  };
  const moveDownOrRight = (source: EventTarget | null, down: boolean) => {
    const browser = scrollContainerRef.current;
    const target = browser && browserDownOrRight(browser, source, down);
    if (!target) return false;
    target.scrollIntoView({ block: "nearest" });
    focusCard(cardNavRefs, target);
    return true;
  };
  const markAllSeen = () => {
    // Keep focus on the same game as its card moves out of the New section.
    const doc = scrollContainerRef.current?.ownerDocument;
    const appId = Number((doc?.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-dwb-appid]")?.dataset.dwbAppid);
    newDeals.markSeen();
    if (appId) afterRender(() => {
      const card = doc?.querySelector<HTMLElement>(`[data-dwb-appid="${appId}"]`);
      if (card) focusCard(cardNavRefs, card);
    });
  };
  const hasListTools = onWishlist || onDiscover;

  const saveScroll = (container: HTMLDivElement) => {
    setScrolledDown(container.scrollTop > container.clientHeight);
    if (restoringScrollRef.current) return;
    const top = container.scrollTop;
    if (onDiscover) {
      // The spinner can shrink the scroll range and clamp the previous tab's offset.
      if (!discover.summary.loading) uiStateCache.hotDealsScrollTop = top;
    } else if (activeTab === "calendar") {
      if (onRecent) uiStateCache.recentScrollTop = top;
      else uiStateCache.calendarScrollTop = top;
    } else if (onWishlist) {
      uiStateCache.scrollTop = top;
    }
  };

  // What every tab's cards need.
  const cards = { nowEpochSec, country, hltbDisplay: settings.hltbDisplay, view };

  return (
    <div
      ref={pageRef}
      className="dwb-page"
      data-dcc-ignore="true"
      data-dlp-ignore="true"
      style={{ position: "fixed", inset: 0 }}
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
        className="dwb-scroll"
        aria-hidden={!!detailsPage}
        onOptionsActionDescription={<span className="dwb-display-hint">Settings</span>}
        onOptionsButton={openView}
        actionDescriptionMap={scrolledDown ? { [GamepadButton.SELECT]: "Back to top" } : undefined}
        onButtonDown={(event) => handleBrowserButton(event, {
          moveDownOrRight, stepTab, stepSection, jumpToTop: backToTop, openSearch,
          openFilters: hasListTools ? openFilters : undefined,
          secondary: isNewDeals ? markAllSeen : hasListTools ? () => openCollections() : undefined,
        })}
        onScroll={(e) => saveScroll(e.currentTarget as HTMLDivElement)}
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
          padding: "42px 28px 36px",
          boxSizing: "border-box",
        }}
      >

      <BrowserToolbar unseen={newDeals.journal.unseen} readOnly={readOnly}
        onBack={() => Navigation.NavigateBack()} openSettings={openView} summary={summary}
        onRefresh={refresh} refreshing={refreshing || (onDiscover && discover.summary.loading)}
        refreshDisabled={refreshing || loading || (onDiscover && discover.summary.loading)}
        collections={organizer.groups} activeCollection={group?.id} chooseCollection={chooseCollection}
        newDealsFilter={newDeals.filter} newDealsCounts={newDeals.counts} chooseNewDealsFilter={newDeals.chooseFilter}
        activeTab={activeTab} setActiveTab={handleSelectTab} calendarSubTab={calendarSubTab} setCalendarSubTab={handleSelectCalendarSubTab}
        itadConfigured={!!settings.itadApiKey} recentCount={recentGames.length} unreleasedCount={unreleasedCount}
        currentSearchQuery={(onDiscover ? discover.filters : filters).searchQuery.trim()}
        currentModalFilterCount={onDiscover ? discover.activeFilterCount : activeFilterCount}
        currentHasAnyFilters={onDiscover ? discover.hasActiveFilters : hasActiveFilters}
        currentActiveTags={onDiscover ? discover.activeTags : activeTags}
        handleOpenSearch={openSearch} handleOpenFilters={openFilters} openCollections={openCollections}
        pickRandom={pickRandom} handleRemoveFilterTag={onDiscover ? discover.removeTag : removeTag}
        reset={onDiscover ? discover.resetFilters : resetFilters}
        clearSearch={() => (onDiscover ? discover.setFilters : setFilters)(prev => ({ ...prev, searchQuery: "" }))}
        sortMode={sortMode} setSortMode={setSortMode} hotDealsSort={discover.sort} setHotDealsSort={discover.chooseFeed}
        order={discover.order} setOrder={discover.setOrder}
      />
      {!onDiscover && refreshFailed && games.length > 0 && (
        <Focusable className="dwb-notice is-error dwb-stale" flow-children="row">
          <strong>Couldn’t refresh</strong>
          <span role="status">Showing prices from {new Date(fetchedAt).toLocaleString(undefined, {
            month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
          })}. Check the store for current prices.</span>
          <DialogButton disabled={refreshing} onClick={refresh}>{refreshing ? "Retrying…" : "Retry"}</DialogButton>
        </Focusable>
      )}
      {isNewDeals ? (
        <ChangeLog {...cards}
          journal={newDeals.journal}
          games={gamesWithFamily}
          filterMode={newDeals.filter}
          allDrops={newDeals.counts?.any}
          onShowAll={() => { newDeals.showAllDrops(); afterRender(backToTop); }}
          cardsPerRow={columns}
          open={openDetails}
          onOpenStore={openStore}
          onSimilar={findSimilar}
          onCollections={openGameCollections}
          onRemoveOrIgnore={requestRemove}
          registerCardElement={registerCardElement}
          registerCardNav={registerCardNav}
          gamesRef={newDealsGamesRef}
          revealRef={newDealsRevealRef}
        />
      ) : onDiscover ? (
        <HotDealsTab key={discover.sort} order={discover.order} onSetup={() => openSettings("services")}
          onRecommendations={() => openCollections(undefined, true)}
          readOnly={readOnly}
          detailsOpen={!!detailsPage}
          restoreCardFocus={enteringBrowser.current || discover.restoreFeed.current}
          playtimeAccount={revision.current && organizer.usePlaytime !== false ? account : ""}
          feedback={organizer.feedback} onRate={revision.current ? rateMatch : undefined}
          hidden={organizer.hiddenRecommendations} onDismiss={dismissMatch}
          wishlist={games} similar={discover.similar} onSimilar={findSimilar} clearSimilar={discover.clearSimilar}
          wishlistAppIds={wishlistAppIds}
          heroic={heroic.index}
          familyLibrary={familyLibrary}
          country={country}
          settings={settings}
          hltbDisplay={settings.hltbDisplay}
          cardsPerRow={columns}
          nowEpochSec={nowEpochSec}
          refreshNonce={discoverRevision}
          sortMode={discover.sort}
          filters={discover.filters}
          includeFamilyGames={discover.includeFamily}
          hasActiveFilters={discover.hasActiveFilters}
          onResetFilters={discover.resetFilters}
          detailsRef={discoverDetailsRef}
          unexcludedItemsRef={discover.unexcludedRef}
          countGamesRef={discover.countGamesRef}
          onSummaryChange={discover.setSummary}
          scrollContainerRef={scrollContainerRef}
          onOpenDetails={openDetails}
          onGameWishlisted={addToList}
        />
      ) : activeTab === "calendar" ? (
        loading ? (
          <div className="dwb-loading">
            <Spinner style={{ width: "36px", height: "36px" }} />
            <div style={{ fontSize: "15px", fontWeight: 600 }}>Loading your Steam Wishlist...</div>
          </div>
        ) : onRecent ? (
          <RecentReleasesTab {...cards}
            games={recentGames}
            cardsPerRow={columns}
            onOpenDetails={openDetails}
            onRequestRemoveFromWishlist={requestRemove}
          />
        ) : (
          <ReleaseCalendarTab {...cards}
            sections={calendarSections}
            cardsPerRow={columns}
            visibleLimit={calendarVisibleLimit}
            onLoadMore={loadMoreCalendar}
            scrollContainerRef={scrollContainerRef}
            onOpenDetails={openDetails}
            onRequestRemoveFromWishlist={requestRemove}
          />
        )
      ) : (
        <WishlistTab {...cards}
          loading={loading}
          hasGames={games.length > 0}
          itadConfigured={itadConfigured}
          itadError={itadError}
          statusMessage={statusMessage}
          filteredGames={filteredGames}
          visibleGames={visibleGames}
          releasedCount={lists.releasedCount}
          unreleasedCount={unreleasedCount}
          checking={(scanHltb && hltbRunning) || (scanMc && mcRunning)}
          emptyCollection={!!group && !scopedGames.length}
          onRetry={() => loadWishlist(true)}
          searchQuery={filters.searchQuery}
          onSearchStore={openStoreSearch}
          onOpenCalendar={() => {
            setCalendarSubTab("upcoming");
            setActiveTab("calendar");
          }}
          onResetFilters={resetFilters}
          onLoadMore={handleLoadMore}
          columns={columns}
          sortMode={sortMode}
          onOpenDetails={openDetails}
          onOpenStore={openStore}
          onSimilar={findSimilar}
          onCollections={openGameCollections}
          onRemoveOrIgnore={requestRemove}
          registerCardElement={registerCardElement}
          registerCardNav={registerCardNav}
        />
      )}
      </Focusable>
      {scrolledDown && !detailsPage && inputMode === "pointer" && (
        // Plain button for mouse and touch, so D-pad navigation never lands on it.
        // Controllers and keyboards use View (F8), which the footer offers once scrolled.
        <button type="button" className="dwb-back-to-top" onClick={backToTop}>
          <FaArrowUp size={12} aria-hidden="true" /> Back to top
        </button>
      )}
      {detailsPage}
    </div>
  );
};
