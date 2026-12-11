import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  DialogButton,
  Focusable,
  NavEntryPositionPreferences,
  showModal,
  Spinner,
} from "@decky/ui";
import { FaCode, FaLayerGroup, FaMagic, FaSteam, FaUsers } from "react-icons/fa";
import { DeckCompatBadge } from "./DeckCompatIcon";
import { IgnoreReasonModal } from "./IgnoreReasonModal";
import { ItadIcon } from "./ItadIcon";
import {
  addAppToSteamWishlist,
  focusGamepadElement,
  ignoreAppInSteamClient,
  isAppExcludedInClient,
  openSteamStorePage,
  readClientExcludedAppIds,
  readClientOwnedGamesWithPlaytime,
  type SteamIgnoreReason,
} from "./steamClient";
import type {
  ForYouSortMode,
  HltbData,
  HltbDisplayMode,
  OwnedGameSignal,
  RecommendationsProfileSummary,
  RecommendationsResponse,
  SteamFamilyLibrary,
  WishlistFilters,
  WishlistGame,
  WishlistSettings,
} from "./types";
import { uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  computeDealMetrics,
  filterAndSortForYou,
  formatFamilyBadgeLabel,
  formatHltbPill,
  formatPrice,
  formatReleaseDateShort,
  formatReviewCount,
  getMetacriticColor,
  getReviewColor,
} from "./utils";

const PAGE_SIZE = 30;
const HLTB_BATCH_SIZE = 6;
const MC_BATCH_SIZE = 8;
const CACHE_TTL_MS = 5 * 60 * 1000;
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

export const FOR_YOU_SORT_OPTIONS: { data: ForYouSortMode; label: string }[] = [
  { data: "best_match", label: "Sort: Best Match" },
  { data: "on_sale", label: "Sort: On Sale First" },
  { data: "discount", label: "Sort: Biggest Discount" },
  { data: "reviews", label: "Sort: Highest Rated" },
  { data: "price_asc", label: "Sort: Price (Low → High)" },
];

export interface ForYouSummary {
  visibleCount: number;
  loadedCount: number;
  excludedCount: number;
  mcLoadedCount: number;
  loading: boolean;
  profile: RecommendationsProfileSummary | null;
}

interface ForYouTabProps {
  wishlistAppIds: number[];
  familyLibrary: SteamFamilyLibrary;
  country: string;
  settings: WishlistSettings;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  refreshNonce: number;
  sortMode: ForYouSortMode;
  filters: WishlistFilters;
  includeFamilyGames: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  unexcludedItemsRef?: React.MutableRefObject<WishlistGame[]>;
  onSummaryChange?: (summary: ForYouSummary) => void;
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

export const ForYouTab: React.FC<ForYouTabProps> = ({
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
  const [items, setItems] = useState<WishlistGame[]>(() => uiStateCache.forYouItems);
  const [excludedCount, setExcludedCount] = useState<number>(
    () => uiStateCache.forYouExcludedCount
  );
  const [profile, setProfile] = useState<RecommendationsProfileSummary | null>(
    () => uiStateCache.forYouProfile
  );
  const [loading, setLoading] = useState<boolean>(() => uiStateCache.forYouItems.length === 0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);
  const [busyAppIds, setBusyAppIds] = useState<Set<number>>(() => new Set());
  const [locallyHiddenIds, setLocallyHiddenIds] = useState<Set<number>>(() => new Set());

  const cardElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const cardNavRefs = useRef<Map<number, any>>(new Map());
  const initialScrollTopRef = useRef(uiStateCache.forYouScrollTop);
  const pendingFocusAppIdRef = useRef<number | null>(null);
  const hltbInflightRef = useRef<Set<number>>(new Set());
  const mcInflightRef = useRef<Set<number>>(new Set());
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
        includeFamilyGames,
        settings.itadApiKey ? "key" : "nokey",
        [...settings.itadShops].sort((a, b) => a - b),
        settings.itadDrmFilter,
      ]),
    [
      country,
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
      uiStateCache.forYouItems = next;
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
        uiStateCache.forYouItems = next;
        return next;
      });
    },
    []
  );

  const loadRecommendations = useCallback(
    async (forceRefresh: boolean) => {
      const gen = ++fetchGenRef.current;

      if (
        !forceRefresh &&
        uiStateCache.forYouItems.length > 0 &&
        uiStateCache.forYouRequestKey === requestKey &&
        Date.now() - uiStateCache.forYouFetchedAt < CACHE_TTL_MS
      ) {
        setItems(uiStateCache.forYouItems);
        setExcludedCount(uiStateCache.forYouExcludedCount);
        setProfile(uiStateCache.forYouProfile);
        setLoading(false);
        setStatusMessage(null);
        return;
      }

      setLoading(true);
      setStatusMessage(null);
      hltbInflightRef.current.clear();
      mcInflightRef.current.clear();

      try {
        const ownedGames = readClientOwnedGamesWithPlaytime();
        const excludedIds = readClientExcludedAppIds(wishlistAppIds, {
          includeFamilyGames,
          familyAppIds,
        });

        const resp = await call<
          [OwnedGameSignal[], number[], string, boolean],
          RecommendationsResponse
        >("get_recommendations", ownedGames, excludedIds, country, forceRefresh);

        if (gen !== fetchGenRef.current) return;

        if (resp.status === "ok") {
          const nextItems = resp.items || [];
          uiStateCache.forYouItems = nextItems;
          uiStateCache.forYouExcludedCount = resp.excludedCount || 0;
          uiStateCache.forYouProfile = resp.profileSummary || null;
          uiStateCache.forYouFetchedAt = Date.now();
          uiStateCache.forYouRequestKey = requestKey;
          setItems(nextItems);
          setExcludedCount(resp.excludedCount || 0);
          setProfile(resp.profileSummary || null);
          setStatusMessage(null);
        } else {
          setItems([]);
          setProfile(resp.profileSummary || null);
          setStatusMessage(resp.message || "Could not build recommendations.");
        }
      } catch (err) {
        if (gen !== fetchGenRef.current) return;
        setStatusMessage(`Failed to load recommendations: ${String(err)}`);
      } finally {
        if (gen === fetchGenRef.current) {
          setLoading(false);
        }
      }
    },
    [country, familyAppIds, includeFamilyGames, requestKey, wishlistAppIds]
  );

  useEffect(() => {
    void loadRecommendations(false);
    return () => {
      fetchGenRef.current += 1;
    };
  }, [loadRecommendations]);

  useEffect(() => {
    if (prevRefreshNonceRef.current === refreshNonce) return;
    prevRefreshNonceRef.current = refreshNonce;
    setLocallyHiddenIds(new Set());
    void loadRecommendations(true);
  }, [refreshNonce, loadRecommendations]);

  // Reset pagination when filters/sort change
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [filters, sortMode]);

  // Restore scroll position on mount
  useEffect(() => {
    if (loading || initialScrollTopRef.current <= 0) return;
    const savedTop = initialScrollTopRef.current;
    const frame = window.requestAnimationFrame(() => {
      initialScrollTopRef.current = 0;
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = savedTop;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, scrollContainerRef]);

  // Attach family copy counts & filter out any newly wishlisted/owned/ignored/family games
  const unexcludedItems = useMemo(() => {
    const out: WishlistGame[] = [];
    for (const g of items) {
      if (locallyHiddenIds.has(g.appId) || wishlistIdSet.has(g.appId)) continue;
      const familyCopies = familyLibrary.copiesByAppId[g.appId] ?? g.familyCopies ?? 0;
      if (!includeFamilyGames && familyCopies > 0) continue;
      if (isAppExcludedInClient(g.appId, wishlistIdSet, { includeFamilyGames })) continue;
      out.push(familyCopies === (g.familyCopies ?? 0) ? g : { ...g, familyCopies });
    }
    return out;
  }, [items, locallyHiddenIds, wishlistIdSet, familyLibrary.copiesByAppId, includeFamilyGames]);

  if (unexcludedItemsRef) {
    unexcludedItemsRef.current = unexcludedItems;
  }

  const nowEpochSec = useMemo(() => Date.now() / 1000, [unexcludedItems]);

  const filteredItems = useMemo(
    () => filterAndSortForYou(unexcludedItems, filters, sortMode, nowEpochSec),
    [unexcludedItems, filters, sortMode, nowEpochSec]
  );

  const visibleItems = useMemo(
    () => filteredItems.slice(0, visibleLimit),
    [filteredItems, visibleLimit]
  );

  const rows = useMemo(() => chunkIntoRows(visibleItems, cardsPerRow), [visibleItems, cardsPerRow]);

  const mcLoadedCount = useMemo(
    () => unexcludedItems.filter((g) => g.metacriticLoaded).length,
    [unexcludedItems]
  );

  // Restore focus to neighboring card after wishlisting or ignoring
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
  }, [visibleItems]);

  // Polite background HLTB fetching
  useEffect(() => {
    if (!settings.autoFetchHltb || settings.hltbDisplay === "off" || loading) {
      return;
    }
    const candidates = visibleItems
      .filter(
        (g) => g.appId > 0 && g.name && g.hltb === null && !hltbInflightRef.current.has(g.appId)
      )
      .slice(0, HLTB_BATCH_SIZE);
    if (candidates.length === 0) return;

    let cancelled = false;
    const gen = fetchGenRef.current;
    for (const c of candidates) hltbInflightRef.current.add(c.appId);

    call<[{ appId: number; name: string }[]], { results: Record<string, HltbData> }>(
      "fetch_hltb_batch",
      candidates.map((c) => ({ appId: c.appId, name: c.name }))
    )
      .then((res) => {
        if (cancelled || gen !== fetchGenRef.current) return;
        if (res?.results && Object.keys(res.results).length > 0) {
          mergeHltbUpdates(res.results);
        }
      })
      .catch(() => {
        // Ignore non-fatal background HLTB error
      });

    return () => {
      cancelled = true;
    };
  }, [visibleItems, settings.autoFetchHltb, settings.hltbDisplay, loading, mergeHltbUpdates]);

  // Polite background Metacritic fetching
  useEffect(() => {
    if (loading || unexcludedItems.length === 0) return;
    const visibleCandidates = visibleItems
      .filter((g) => g.appId > 0 && !g.metacriticLoaded && !mcInflightRef.current.has(g.appId))
      .map((g) => g.appId);
    const fullScanCandidates =
      filters.minMetacritic > 0
        ? unexcludedItems
            .filter(
              (g) => g.appId > 0 && !g.metacriticLoaded && !mcInflightRef.current.has(g.appId)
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
    for (const id of batchIds) mcInflightRef.current.add(id);

    call<
      [number[]],
      { results: Record<string, { score: number | null; url: string | null; loaded: boolean }> }
    >("fetch_metacritic_batch", batchIds)
      .then((res) => {
        if (cancelled || gen !== fetchGenRef.current) return;
        if (res?.results && Object.keys(res.results).length > 0) {
          mergeMetacriticUpdates(res.results);
        }
      })
      .catch(() => {
        // Ignore non-fatal background Metacritic error
      });

    return () => {
      cancelled = true;
    };
  }, [visibleItems, unexcludedItems, filters.minMetacritic, loading, mergeMetacriticUpdates]);

  // Notify parent summary
  useEffect(() => {
    onSummaryChange?.({
      visibleCount: filteredItems.length,
      loadedCount: unexcludedItems.length,
      excludedCount,
      mcLoadedCount,
      loading,
      profile,
    });
  }, [
    onSummaryChange,
    filteredItems.length,
    unexcludedItems.length,
    excludedCount,
    mcLoadedCount,
    loading,
    profile,
  ]);

  const removeCardAndFocusNeighbor = (appId: number) => {
    const idx = visibleItems.findIndex((g) => g.appId === appId);
    if (idx >= 0) {
      const neighbor = visibleItems[idx + 1] ?? visibleItems[idx - 1] ?? null;
      pendingFocusAppIdRef.current = neighbor ? neighbor.appId : null;
    }
    setLocallyHiddenIds((prev) => new Set(prev).add(appId));
    setItems((prev) => {
      const next = prev.filter((g) => g.appId !== appId);
      uiStateCache.forYouItems = next;
      return next;
    });
  };

  const handleQuickWishlist = async (game: WishlistGame) => {
    if (busyAppIds.has(game.appId)) return;
    setBusyAppIds((prev) => new Set(prev).add(game.appId));
    try {
      const res = await addAppToSteamWishlist(game.appId);
      if (res.synced) {
        removeCardAndFocusNeighbor(game.appId);
        onGameWishlisted(game);
        toaster.toast({
          title: "Wishlist Browser",
          body: `Added "${game.name}" to your Steam Wishlist.`,
        });
      } else {
        const detail = res.debug ? ` (${res.debug})` : "";
        toaster.toast({
          title: "Wishlist Browser",
          body: `Could not wishlist "${game.name}"${detail}.`,
        });
      }
    } finally {
      setBusyAppIds((prev) => {
        const next = new Set(prev);
        next.delete(game.appId);
        return next;
      });
    }
  };

  const executeIgnore = async (game: WishlistGame, reason: SteamIgnoreReason) => {
    if (busyAppIds.has(game.appId)) return;
    setBusyAppIds((prev) => new Set(prev).add(game.appId));
    try {
      await Promise.allSettled([
        ignoreAppInSteamClient(game.appId, reason),
        call<[number, string], { ok: boolean }>("ignore_app", game.appId, reason),
      ]);
      removeCardAndFocusNeighbor(game.appId);
      setExcludedCount((c) => {
        const next = c + 1;
        uiStateCache.forYouExcludedCount = next;
        return next;
      });
      toaster.toast({
        title: "Wishlist Browser",
        body: `Hidden "${game.name}" from recommendations.`,
      });
    } finally {
      setBusyAppIds((prev) => {
        const next = new Set(prev);
        next.delete(game.appId);
        return next;
      });
    }
  };

  const handleQuickIgnore = (game: WishlistGame) => {
    showModal(
      <IgnoreReasonModal
        gameName={game.name}
        onSelect={(reason) => {
          void executeIgnore(game, reason);
        }}
      />
    );
  };

  if (loading) {
    return (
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
        <div style={{ fontSize: "15px", fontWeight: 600 }}>
          Building personalized recommendations from your Steam library...
        </div>
        <div style={{ fontSize: "12px", color: "#8f98a0" }}>
          Combining missing franchise/developer games, playtime favorites, and top genres.
        </div>
      </div>
    );
  }

  if (statusMessage) {
    return (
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
        <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
          Recommendations Unavailable
        </div>
        <div style={{ fontSize: "13px", color: "#c6d4df", marginBottom: "16px" }}>
          {statusMessage}
        </div>
        <DialogButton onClick={() => void loadRecommendations(true)}>Retry</DialogButton>
      </div>
    );
  }

  if (filteredItems.length === 0) {
    return (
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
        {hasActiveFilters && unexcludedItems.length > 0 ? (
          <>
            <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
              No recommendations match the current filters
            </div>
            <div style={{ fontSize: "13px", color: "#8f98a0", marginBottom: "16px" }}>
              {unexcludedItems.length} personalized recommendations are available.
            </div>
            <DialogButton onClick={onResetFilters}>Reset Filters</DialogButton>
          </>
        ) : (
          <>
            <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
              No recommendations right now
            </div>
            <div style={{ fontSize: "13px", color: "#8f98a0", marginBottom: "16px" }}>
              Try refreshing to rescan your Steam library and store catalog.
            </div>
            <DialogButton onClick={() => void loadRecommendations(true)}>Refresh</DialogButton>
          </>
        )}
      </div>
    );
  }

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "16px" }}
    >
      {rows.map((rowGames, rowIdx) => (
        <Focusable
          key={`foryou-row-${rowIdx}`}
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{
            display: "grid",
            gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
            gap: "16px",
          }}
        >
          {rowGames.map((game) => {
            const deals = computeDealMetrics(game);
            const hltbText = formatHltbPill(game.hltb, hltbDisplay);
            const releaseDateLabel = formatReleaseDateShort(game.releaseDate, game.releaseText);
            const hasMc = game.metacriticScore !== null && game.metacriticScore !== undefined;
            const steamPriceStr = game.isFree
              ? "Free"
              : formatPrice(game.priceCents, country, game.formattedPrice) || "Price unavailable";
            const showItadPrice = Boolean(deals.bestPriceSource === "itad" && game.itad?.current);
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
            const reasonSource = game.recommendationSource ?? "similar";
            const ReasonIcon =
              reasonSource === "franchise"
                ? FaLayerGroup
                : reasonSource === "developer"
                  ? FaCode
                  : FaMagic;
            const reasonTint =
              reasonSource === "franchise"
                ? { bg: "rgba(102, 192, 244, 0.14)", border: "rgba(102, 192, 244, 0.34)", color: "#9fd6f9" }
                : reasonSource === "developer"
                  ? { bg: "rgba(167, 139, 250, 0.16)", border: "rgba(167, 139, 250, 0.36)", color: "#d8c4ff" }
                  : { bg: "rgba(74, 222, 128, 0.13)", border: "rgba(74, 222, 128, 0.32)", color: "#9ef0ba" };

            const openCardDetails = () =>
              onOpenDetails(game, {
                onHltbLoaded: (aid, hltb) => mergeHltbUpdates({ [String(aid)]: hltb }),
                onMetacriticLoaded: (aid, mc) => mergeMetacriticUpdates({ [String(aid)]: mc }),
              });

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
                  uiStateCache.forYouLastAppId = game.appId;
                }}
                onOKActionDescription="Deals & Details"
                onSecondaryActionDescription="Wishlist"
                onSecondaryButton={() => void handleQuickWishlist(game)}
                onOptionsActionDescription="Ignore"
                onOptionsButton={() => handleQuickIgnore(game)}
                onMenuActionDescription="Steam Store"
                onMenuButton={() => openSteamStorePage(game.appId)}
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
                  <div style={{ display: "flex", flexDirection: "column", gap: "5px", minWidth: 0 }}>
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

                    {game.recommendationReason && (
                      <div
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "5px",
                          alignSelf: "flex-start",
                          maxWidth: "100%",
                          backgroundColor: reasonTint.bg,
                          border: `1px solid ${reasonTint.border}`,
                          color: reasonTint.color,
                          fontSize: "10.5px",
                          fontWeight: 600,
                          padding: "2px 7px",
                          borderRadius: "5px",
                          boxSizing: "border-box",
                        }}
                      >
                        <ReasonIcon size={9} style={{ flexShrink: 0 }} />
                        <span
                          style={{
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {game.recommendationReason}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Price Row */}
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
                              padding: "1px 6px",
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

      {visibleItems.length < filteredItems.length && (
        <div style={{ display: "flex", justifyContent: "center", paddingTop: "6px" }}>
          <DialogButton
            onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
            style={{ width: "auto", minWidth: "220px", padding: "10px 20px" }}
          >
            Load More ({filteredItems.length - visibleItems.length} remaining)
          </DialogButton>
        </div>
      )}
    </Focusable>
  );
};
