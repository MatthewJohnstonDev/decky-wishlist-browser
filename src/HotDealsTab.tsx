import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  DialogButton,
  Focusable,
  NavEntryPositionPreferences,
  showModal,
  Spinner,
} from "@decky/ui";
import { FaSteam, FaUsers } from "react-icons/fa";
import { IgnoreReasonModal } from "./IgnoreReasonModal";
import { ItadIcon } from "./ItadIcon";
import {
  addAppToSteamWishlist,
  fetchSteamUserGameInterestState,
  focusGamepadElement,
  ignoreAppInSteamClient,
  isAppExcludedInClient,
  openSteamStorePage,
  readClientExcludedAppIds,
  type SteamIgnoreReason,
} from "./steamClient";
import type {
  HltbData,
  HltbDisplayMode,
  HotDealsResponse,
  HotDealsSortMode,
  SteamFamilyLibrary,
  WishlistFilters,
  WishlistGame,
  WishlistSettings,
} from "./types";
import { uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  computeDealMetrics,
  computeLoadMoreScrollTop,
  filterHotDeals,
  formatFamilyBadgeLabel,
  formatHltbPill,
  formatPrice,
  formatReleaseDateShort,
  formatReviewCount,
  getDeckCompatInfo,
  getMetacriticColor,
  getReviewColor,
} from "./utils";

const HOT_DEALS_PAGE_LIMIT = 100;
const HLTB_BATCH_SIZE = 6;
const MC_BATCH_SIZE = 8;
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

export const HOT_DEALS_SORT_OPTIONS: { data: HotDealsSortMode; label: string }[] = [
  { data: "hot", label: "Sort: Hottest Deals" },
  { data: "popular", label: "Sort: Most Popular" },
  { data: "waitlisted", label: "Sort: Most Wishlisted" },
];

export interface HotDealsSummary {
  visibleCount: number;
  loadedCount: number;
  excludedCount: number;
  mcLoadedCount: number;
  loading: boolean;
  needsItadKey: boolean;
}

interface HotDealsTabProps {
  wishlistAppIds: number[];
  familyLibrary: SteamFamilyLibrary;
  country: string;
  settings: WishlistSettings;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  refreshNonce: number;
  sortMode: HotDealsSortMode;
  filters: WishlistFilters;
  includeFamilyGames: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  unexcludedItemsRef?: React.MutableRefObject<WishlistGame[]>;
  onSummaryChange?: (summary: HotDealsSummary) => void;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onOpenDetails: (
    game: WishlistGame,
    callbacks?: {
      onHltbLoaded?: (appId: number, hltb: HltbData) => void;
      onMetacriticLoaded?: (
        appId: number,
        mc: { score: number | null; url: string | null; loaded: boolean }
      ) => void;
    }
  ) => void;
  onGameWishlisted: (game: WishlistGame) => void;
}

export const HotDealsTab: React.FC<HotDealsTabProps> = ({
  wishlistAppIds,
  familyLibrary,
  country,
  settings,
  hltbDisplay,
  cardsPerRow,
  refreshNonce,
  sortMode,
  filters,
  includeFamilyGames,
  hasActiveFilters,
  onResetFilters,
  unexcludedItemsRef,
  onSummaryChange,
  scrollContainerRef,
  onOpenDetails,
  onGameWishlisted,
}) => {
  const [items, setItems] = useState<WishlistGame[]>(() => uiStateCache.hotDealsItems);
  const [nextOffset, setNextOffset] = useState<number>(() => uiStateCache.hotDealsNextOffset);
  const [hasMore, setHasMore] = useState<boolean>(() => uiStateCache.hotDealsHasMore);
  const [excludedCount, setExcludedCount] = useState<number>(
    () => uiStateCache.hotDealsExcludedCount
  );
  const [loading, setLoading] = useState<boolean>(() => uiStateCache.hotDealsItems.length === 0);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [needsItadKey, setNeedsItadKey] = useState<boolean>(false);
  const [busyAppIds, setBusyAppIds] = useState<Set<number>>(() => new Set());

  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const initialScrollTopRef = useRef(uiStateCache.hotDealsScrollTop);
  const initialLastAppIdRef = useRef(uiStateCache.hotDealsLastAppId);
  const pendingLoadMoreRef = useRef<{
    prevCount: number;
    savedScrollTop: number;
  } | null>(null);
  const pendingFocusAppIdRef = useRef<number | null>(null);
  const hltbInflightRef = useRef<Set<number>>(new Set());
  const mcInflightRef = useRef<Set<number>>(new Set());
  const interestCheckedRef = useRef<Set<number>>(new Set());
  const fetchGenRef = useRef(0);
  const prevRefreshNonceRef = useRef(refreshNonce);

  const wishlistIdSet = useMemo(() => new Set(wishlistAppIds), [wishlistAppIds]);
  const familyAppIds = useMemo(
    () =>
      Object.keys(familyLibrary.copiesByAppId)
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0),
    [familyLibrary.copiesByAppId]
  );

  const requestKey = useMemo(
    () =>
      JSON.stringify([
        country,
        sortMode,
        includeFamilyGames,
        settings.itadApiKey ? "key" : "nokey",
        [...settings.itadShops].sort((a, b) => a - b),
        settings.itadDrmFilter,
      ]),
    [
      country,
      sortMode,
      includeFamilyGames,
      settings.itadApiKey,
      settings.itadShops,
      settings.itadDrmFilter,
    ]
  );

  const mergeHltbUpdates = useCallback((updates: Record<string, HltbData>) => {
    setItems((prev) => {
      const next = prev.map((g) => {
        const hit = updates[String(g.appId)];
        return hit ? { ...g, hltb: hit } : g;
      });
      uiStateCache.hotDealsItems = next;
      return next;
    });
  }, []);

  const mergeMetacriticUpdates = useCallback(
    (updates: Record<string, { score: number | null; url: string | null; loaded: boolean }>) => {
      setItems((prev) => {
        const next = prev.map((g) => {
          const hit = updates[String(g.appId)];
          return hit
            ? {
                ...g,
                metacriticScore: hit.score,
                metacriticUrl: hit.url,
                metacriticLoaded: hit.loaded,
              }
            : g;
        });
        uiStateCache.hotDealsItems = next;
        return next;
      });
    },
    []
  );

  const fetchDealsPage = useCallback(
    async (opts: { offset: number; append: boolean; forceRefresh: boolean }) => {
      const gen = ++fetchGenRef.current;
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setStatusMessage(null);
        setNeedsItadKey(false);
        hltbInflightRef.current.clear();
        mcInflightRef.current.clear();
        interestCheckedRef.current.clear();
      }

      try {
        const excludedIds = readClientExcludedAppIds(wishlistAppIds, {
          includeFamilyGames,
          familyAppIds,
        });
        const excludedSet = new Set(excludedIds);

        const resp = await call<
          [string, number[], HotDealsSortMode, number, number, boolean],
          HotDealsResponse
        >(
          "get_hot_deals",
          country,
          excludedIds,
          sortMode,
          opts.offset,
          HOT_DEALS_PAGE_LIMIT,
          opts.forceRefresh
        );
        if (gen !== fetchGenRef.current) return;

        if (resp.status === "no_itad_key") {
          setNeedsItadKey(true);
          setStatusMessage(
            resp.message ||
              "Add a free IsThereAnyDeal API key in Quick Access Menu → Wishlist Browser → Settings to browse Discover."
          );
          if (!opts.append) {
            setItems([]);
            uiStateCache.hotDealsItems = [];
            uiStateCache.hotDealsRequestKey = null;
          }
          return;
        }

        if (resp.status !== "ok") {
          setStatusMessage(resp.message || resp.itadError || "Could not load Discover.");
          if (!opts.append) {
            setItems([]);
          }
          return;
        }

        let extraClientExcluded = 0;
        const cleanPage = (resp.items || []).filter((g) => {
          if (isAppExcludedInClient(g.appId, excludedSet, { includeFamilyGames })) {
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
      } catch (err) {
        if (gen !== fetchGenRef.current) return;
        setStatusMessage(`Failed to load Discover: ${String(err)}`);
      } finally {
        if (gen === fetchGenRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [country, sortMode, wishlistAppIds, includeFamilyGames, familyAppIds, requestKey]
  );

  useEffect(() => {
    const force = prevRefreshNonceRef.current !== refreshNonce;
    prevRefreshNonceRef.current = refreshNonce;

    if (
      !force &&
      uiStateCache.hotDealsRequestKey === requestKey &&
      uiStateCache.hotDealsItems.length > 0 &&
      Date.now() - uiStateCache.hotDealsFetchedAt < 5 * 60 * 1000
    ) {
      setItems(uiStateCache.hotDealsItems);
      setNextOffset(uiStateCache.hotDealsNextOffset);
      setHasMore(uiStateCache.hotDealsHasMore);
      setExcludedCount(uiStateCache.hotDealsExcludedCount);
      setLoading(false);
      return;
    }

    fetchDealsPage({ offset: 0, append: false, forceRefresh: force });
  }, [fetchDealsPage, requestKey, refreshNonce]);

  const unexcludedItems = useMemo(
    () =>
      items
        .filter((game) => {
          const copies = familyLibrary.copiesByAppId[game.appId] ?? 0;
          if (!includeFamilyGames && copies > 0) return false;
          return !isAppExcludedInClient(game.appId, wishlistIdSet, { includeFamilyGames });
        })
        .map((game) => {
          const copies = familyLibrary.copiesByAppId[game.appId] ?? game.familyCopies ?? 0;
          return copies === (game.familyCopies ?? 0) ? game : { ...game, familyCopies: copies };
        }),
    [items, wishlistIdSet, includeFamilyGames, familyLibrary.copiesByAppId]
  );

  const visibleDeals = useMemo(
    () => filterHotDeals(unexcludedItems, filters),
    [unexcludedItems, filters]
  );

  const rows = useMemo(
    () => chunkIntoRows(visibleDeals, cardsPerRow),
    [visibleDeals, cardsPerRow]
  );

  const mcLoadedCount = useMemo(
    () => unexcludedItems.filter((g) => g.metacriticLoaded).length,
    [unexcludedItems]
  );

  useEffect(() => {
    if (unexcludedItemsRef) {
      unexcludedItemsRef.current = unexcludedItems;
    }
  }, [unexcludedItems, unexcludedItemsRef]);

  useEffect(() => {
    onSummaryChange?.({
      visibleCount: visibleDeals.length,
      loadedCount: unexcludedItems.length,
      excludedCount,
      mcLoadedCount,
      loading,
      needsItadKey,
    });
  }, [
    onSummaryChange,
    visibleDeals.length,
    unexcludedItems.length,
    excludedCount,
    mcLoadedCount,
    loading,
    needsItadKey,
  ]);

  // Restore scroll position & card focus when returning from Steam Store or switching back to Hot Deals.
  useLayoutEffect(() => {
    if (loading || visibleDeals.length === 0) return;
    const savedTop = initialScrollTopRef.current;
    const savedAppId = initialLastAppIdRef.current;
    if (savedTop <= 0 && savedAppId === null) return;

    initialScrollTopRef.current = 0;
    initialLastAppIdRef.current = null;
    const container = scrollContainerRef.current;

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
  }, [loading, visibleDeals.length, scrollContainerRef]);

  // Verify authoritative Steam owned / wishlisted / ignored status via Steam CM
  // (`Store.GetUserGameInterestState#1`) to catch Steam-ignored games even when
  // dynamicStore hasn't hydrated yet.
  useEffect(() => {
    if (loading || visibleDeals.length === 0) return;

    const batch = visibleDeals
      .filter((g) => g.appId > 0 && !interestCheckedRef.current.has(g.appId))
      .slice(0, 6);
    if (batch.length === 0) return;

    let cancelled = false;
    const gen = fetchGenRef.current;
    for (const g of batch) {
      interestCheckedRef.current.add(g.appId);
    }

    Promise.all(
      batch.map(async (g) => ({
        appId: g.appId,
        state: await fetchSteamUserGameInterestState(g.appId),
      }))
    )
      .then((results) => {
        if (cancelled || gen !== fetchGenRef.current) return;
        const newlyExcluded = new Set<number>();
        const newlyIgnored: number[] = [];
        for (const { appId, state } of results) {
          if (!state) continue;
          const isFamilyCopy = (familyLibrary.copiesByAppId[appId] ?? 0) > 0;
          const excludeTempOwned = !includeFamilyGames || !isFamilyCopy;
          if (
            state.owned ||
            state.wishlist ||
            state.ignored ||
            (excludeTempOwned && state.temporarilyOwned)
          ) {
            newlyExcluded.add(appId);
            if (state.ignored) {
              newlyIgnored.push(appId);
            }
          }
        }
        if (newlyExcluded.size > 0) {
          setItems((prev) => {
            const next = prev.filter((g) => !newlyExcluded.has(g.appId));
            uiStateCache.hotDealsItems = next;
            return next;
          });
          setExcludedCount((prev) => {
            const next = prev + newlyExcluded.size;
            uiStateCache.hotDealsExcludedCount = next;
            return next;
          });
          for (const aid of newlyIgnored) {
            void call<[number], { ok: boolean }>("ignore_app", aid).catch(() => {});
          }
        }
      })
      .catch(() => {
        // Non-fatal interest state check error
      });

    return () => {
      cancelled = true;
    };
  }, [visibleDeals, loading, includeFamilyGames, familyLibrary.copiesByAppId]);

  // Polite background Metacritic fetching: visible cards first, full loaded list when MC filter is active.
  useEffect(() => {
    if (loading || unexcludedItems.length === 0) return;

    const visibleCandidates = visibleDeals
      .filter(
        (g) =>
          g.appId > 0 &&
          !g.isComingSoon &&
          !g.metacriticLoaded &&
          !mcInflightRef.current.has(g.appId)
      )
      .map((g) => g.appId);

    const fullScanCandidates =
      filters.minMetacritic > 0
        ? unexcludedItems
            .filter(
              (g) =>
                g.appId > 0 &&
                !g.isComingSoon &&
                !g.metacriticLoaded &&
                !mcInflightRef.current.has(g.appId)
            )
            .map((g) => g.appId)
        : [];

    const batchIds = (visibleCandidates.length > 0 ? visibleCandidates : fullScanCandidates).slice(
      0,
      MC_BATCH_SIZE
    );
    if (batchIds.length === 0) return;

    let cancelled = false;
    const gen = fetchGenRef.current;
    for (const id of batchIds) {
      mcInflightRef.current.add(id);
    }

    call<
      [number[]],
      { results: Record<string, { score: number | null; url: string | null; loaded: boolean }> }
    >("fetch_metacritic_batch", batchIds)
      .then((res) => {
        if (cancelled || gen !== fetchGenRef.current) return;
        if (res && res.results && Object.keys(res.results).length > 0) {
          mergeMetacriticUpdates(res.results);
        }
      })
      .catch(() => {
        // Non-fatal background Metacritic error
      });

    return () => {
      cancelled = true;
    };
  }, [visibleDeals, unexcludedItems, filters.minMetacritic, loading, mergeMetacriticUpdates]);

  // Polite background HLTB fetching for visible Hot Deals cards
  useEffect(() => {
    if (!settings.autoFetchHltb || hltbDisplay === "off" || loading || visibleDeals.length === 0) {
      return;
    }

    const candidates = visibleDeals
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
    const gen = fetchGenRef.current;
    for (const c of candidates) {
      hltbInflightRef.current.add(c.appId);
    }

    const payload = candidates.map((c) => ({ appId: c.appId, name: c.name }));
    call<[{ appId: number; name: string }[]], { results: Record<string, HltbData> }>(
      "fetch_hltb_batch",
      payload
    )
      .then((res) => {
        if (cancelled || gen !== fetchGenRef.current) return;
        if (res && res.results && Object.keys(res.results).length > 0) {
          mergeHltbUpdates(res.results);
        }
      })
      .catch(() => {
        // Non-fatal background HLTB error
      });

    return () => {
      cancelled = true;
    };
  }, [visibleDeals, settings.autoFetchHltb, hltbDisplay, loading, mergeHltbUpdates]);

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
  }, [visibleDeals]);

  // Preserve viewport and focus the first newly appended card after Load More Deals.
  useLayoutEffect(() => {
    const pending = pendingLoadMoreRef.current;
    if (!pending) return;
    if (visibleDeals.length <= pending.prevCount) return;

    pendingLoadMoreRef.current = null;
    const container = scrollContainerRef.current;
    const targetAppId = visibleDeals[pending.prevCount]?.appId ?? null;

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
  }, [visibleDeals, scrollContainerRef]);

  const removeCardAndAdvanceFocus = useCallback(
    (appId: number) => {
      const idx = visibleDeals.findIndex((g) => g.appId === appId);
      if (idx >= 0) {
        const nextNeighbor = visibleDeals[idx + 1] ?? visibleDeals[idx - 1] ?? null;
        pendingFocusAppIdRef.current = nextNeighbor ? nextNeighbor.appId : null;
        uiStateCache.hotDealsLastAppId = nextNeighbor ? nextNeighbor.appId : null;
      }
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
    },
    [visibleDeals]
  );

  const handleQuickWishlist = useCallback(
    async (game: WishlistGame) => {
      if (busyAppIds.has(game.appId)) return;
      uiStateCache.hotDealsLastAppId = game.appId;
      setBusyAppIds((prev) => new Set(prev).add(game.appId));
      try {
        const res = await addAppToSteamWishlist(game.appId);
        if (res.synced) {
          removeCardAndAdvanceFocus(game.appId);
          onGameWishlisted(game);
          toaster.toast({
            title: "Wishlist Browser",
            body: `Added "${game.name}" to your Steam Wishlist.`,
          });
        } else {
          const detail = res.debug ? ` (${res.debug})` : "";
          toaster.toast({
            title: "Wishlist Browser",
            body: `Could not confirm wishlist for "${game.name}"${detail}.`,
          });
        }
      } finally {
        setBusyAppIds((prev) => {
          const next = new Set(prev);
          next.delete(game.appId);
          return next;
        });
      }
    },
    [busyAppIds, removeCardAndAdvanceFocus, onGameWishlisted]
  );

  const executeQuickIgnore = useCallback(
    async (game: WishlistGame, reason: SteamIgnoreReason) => {
      if (busyAppIds.has(game.appId)) return;
      setBusyAppIds((prev) => new Set(prev).add(game.appId));
      removeCardAndAdvanceFocus(game.appId);
      try {
        await Promise.allSettled([
          call<[number, string], { ok: boolean }>("ignore_app", game.appId, reason),
          ignoreAppInSteamClient(game.appId, reason),
        ]);
        toaster.toast({
          title: "Wishlist Browser",
          body:
            reason === "owned_elsewhere"
              ? `Marked "${game.name}" as Owned Elsewhere.`
              : `Marked "${game.name}" as Not Interested.`,
        });
      } finally {
        setBusyAppIds((prev) => {
          const next = new Set(prev);
          next.delete(game.appId);
          return next;
        });
      }
    },
    [busyAppIds, removeCardAndAdvanceFocus]
  );

  const handleQuickIgnore = useCallback(
    (game: WishlistGame) => {
      if (busyAppIds.has(game.appId)) return;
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
    [busyAppIds, executeQuickIgnore]
  );

  const handleLoadMoreDeals = () => {
    if (loadingMore || !hasMore) return;
    const container = scrollContainerRef.current;
    const savedScrollTop = container ? container.scrollTop : uiStateCache.hotDealsScrollTop;
    pendingLoadMoreRef.current = {
      prevCount: visibleDeals.length,
      savedScrollTop,
    };
    const activeEl = container?.ownerDocument?.activeElement as HTMLElement | null;
    if (activeEl && activeEl !== container?.ownerDocument?.body) {
      activeEl.blur?.();
    }
    fetchDealsPage({ offset: nextOffset, append: true, forceRefresh: false });
  };

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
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
          <div style={{ fontSize: "15px" }}>Loading Discover deals...</div>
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
            No deals match the current filters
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
                {loadingMore ? "Loading..." : "Load More Deals"}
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
              {rowGames.map((game) => {
                const deck = getDeckCompatInfo(game.deckCategory);
                const deals = computeDealMetrics(game);
                const hltbText = formatHltbPill(game.hltb, hltbDisplay);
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

                const openCardDetails = () => {
                  uiStateCache.hotDealsLastAppId = game.appId;
                  if (scrollContainerRef.current) {
                    uiStateCache.hotDealsScrollTop = scrollContainerRef.current.scrollTop;
                  }
                  onOpenDetails(game, {
                    onHltbLoaded: (aid, hltb) => mergeHltbUpdates({ [String(aid)]: hltb }),
                    onMetacriticLoaded: (aid, mc) => mergeMetacriticUpdates({ [String(aid)]: mc }),
                  });
                };

                const openCardStorePage = () => {
                  uiStateCache.hotDealsLastAppId = game.appId;
                  if (scrollContainerRef.current) {
                    uiStateCache.hotDealsScrollTop = scrollContainerRef.current.scrollTop;
                  }
                  openSteamStorePage(game.appId);
                };

                return (
                  <Focusable
                    key={game.appId}
                    ref={(el) => {
                      if (el) cardElementRefs.current.set(game.appId, el);
                      else cardElementRefs.current.delete(game.appId);
                    }}
                    className={`dwb-card ${DCC_IGNORE_CLASS}`}
                    focusClassName="dwb-focused"
                    onGamepadFocus={() => {
                      uiStateCache.hotDealsLastAppId = game.appId;
                    }}
                    onOKActionDescription="Deals & Details"
                    onSecondaryActionDescription="Wishlist"
                    onSecondaryButton={() => void handleQuickWishlist(game)}
                    onOptionsActionDescription="Ignore"
                    onOptionsButton={() => handleQuickIgnore(game)}
                    onMenuActionDescription="Steam Store"
                    onMenuButton={openCardStorePage}
                    onActivate={openCardDetails}
                    onClick={openCardDetails}
                    {...({
                      "data-dcc-ignore": "true",
                      navRef: (handle: any) => {
                        if (handle) cardNavRefs.current.set(game.appId, handle);
                        else cardNavRefs.current.delete(game.appId);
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

                      {game.deckCategory > 0 && (
                        <span
                          style={{
                            position: "absolute",
                            bottom: "8px",
                            left: "8px",
                            backgroundColor: "rgba(11, 17, 23, 0.88)",
                            color: deck.color,
                            border: `1px solid ${deck.color}`,
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: "4px",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {deck.shortLabel}
                        </span>
                      )}

                      {(game.familyCopies ?? 0) > 0 && (
                        <span
                          style={{
                            position: "absolute",
                            bottom: "8px",
                            right: "8px",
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

                      {/* Footer Metadata */}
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

          {hasMore && (
            <Focusable style={{ display: "flex", justifyContent: "center", marginTop: "8px" }}>
              <DialogButton
                disabled={loadingMore}
                onClick={handleLoadMoreDeals}
                style={{ width: "auto", minWidth: "240px", padding: "10px 22px" }}
              >
                {loadingMore ? "Loading More Deals..." : "Load More Deals"}
              </DialogButton>
            </Focusable>
          )}
        </>
      )}
    </Focusable>
  );
};
