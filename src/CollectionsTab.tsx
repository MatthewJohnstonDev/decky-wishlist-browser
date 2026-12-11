import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call, toaster } from "@decky/api";
import {
  DialogButton,
  Dropdown,
  Focusable,
  NavEntryPositionPreferences,
  showModal,
  Spinner,
} from "@decky/ui";
import {
  FaArrowLeft,
  FaCheckCircle,
  FaCode,
  FaHeart,
  FaLayerGroup,
  FaSteam,
  FaUsers,
} from "react-icons/fa";
import { DeckCompatBadge } from "./DeckCompatIcon";
import { IgnoreReasonModal } from "./IgnoreReasonModal";
import { ItadIcon } from "./ItadIcon";
import {
  addAppToSteamWishlist,
  ignoreAppInSteamClient,
  openSteamStorePage,
  readClientIgnoredAppIds,
  readClientOwnedAppIds,
  type SteamIgnoreReason,
} from "./steamClient";
import type {
  CollectionDetailResponse,
  CollectionGameSortMode,
  CollectionKind,
  CollectionKindFilter,
  CollectionSortMode,
  CollectionSummary,
  CollectionsOverviewResponse,
  HltbData,
  HltbDisplayMode,
  SteamFamilyLibrary,
  WishlistGame,
  WishlistSettings,
} from "./types";
import { uiStateCache } from "./uiStateCache";
import {
  chunkIntoRows,
  computeDealMetrics,
  filterAndSortCollections,
  formatFamilyBadgeLabel,
  formatHltbPill,
  formatPrice,
  formatReleaseDateShort,
  formatReviewCount,
  getMetacriticColor,
  getReviewColor,
  partitionCollectionGames,
  sortCollectionGames,
} from "./utils";

const COLLECTION_PAGE_SIZE = 24;
const COLLECTION_ENRICH_BATCH_SIZE = 6;
const HLTB_BATCH_SIZE = 6;
const MC_BATCH_SIZE = 8;
const OVERVIEW_CACHE_TTL_MS = 5 * 60 * 1000;
const DCC_IGNORE_CLASS = "dwb-dcc-ignore-modaloverlay";

export const COLLECTION_SORT_OPTIONS: { data: CollectionSortMode; label: string }[] = [
  { data: "owned_desc", label: "Sort: Most Owned" },
  { data: "discount_desc", label: "Sort: Best Discount" },
  { data: "missing_desc", label: "Sort: Most Missing" },
  { data: "name_asc", label: "Sort: Name (A–Z)" },
];

export const COLLECTION_GAME_SORT_OPTIONS: { data: CollectionGameSortMode; label: string }[] = [
  { data: "discount", label: "Sort: Best Discount" },
  { data: "price_asc", label: "Sort: Price (Low → High)" },
  { data: "reviews", label: "Sort: Highest Rated" },
  { data: "release_date", label: "Sort: Newest Releases" },
  { data: "name_asc", label: "Sort: Name (A–Z)" },
];

export interface CollectionsTabSummary {
  totalCollections: number;
  franchiseCount: number;
  developerCount: number;
  ownedCount: number;
  loading: boolean;
  selectedName: string | null;
  selectedMissingCount: number;
}

interface CollectionsTabProps {
  wishlistAppIds: number[];
  familyLibrary: SteamFamilyLibrary;
  country: string;
  settings: WishlistSettings;
  hltbDisplay: HltbDisplayMode;
  cardsPerRow: number;
  refreshNonce: number;
  kindFilter: CollectionKindFilter;
  onKindFilterChange: (kind: CollectionKindFilter) => void;
  sortMode: CollectionSortMode;
  searchQuery: string;
  onlyWithMissing: boolean;
  onOnlyWithMissingChange: (next: boolean) => void;
  selectedCollection: { id: string; kind: CollectionKind; name: string } | null;
  onSelectCollection: (col: { id: string; kind: CollectionKind; name: string } | null) => void;
  gameSortMode: CollectionGameSortMode;
  onGameSortModeChange: (sort: CollectionGameSortMode) => void;
  onSummaryChange?: (summary: CollectionsTabSummary) => void;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onOpenDetails: (
    game: WishlistGame,
    callbacks?: {
      onHltbLoaded?: (appId: number, hltb: HltbData) => void;
      onMetacriticLoaded?: (
        appId: number,
        mc: { score: number | null; url: string | null; loaded: boolean }
      ) => void;
    },
    isWishlisted?: boolean
  ) => void;
  onGameWishlisted: (game: WishlistGame) => void;
  onRequestRemoveFromWishlist: (game: WishlistGame) => void;
  hideFilterBar?: boolean;
}

const CollectionMosaic: React.FC<{ images: string[]; name: string }> = ({ images, name }) => {
  const unique = images.filter(Boolean).slice(0, 4);
  if (unique.length === 0) {
    return (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #1b2838 0%, #101822 100%)",
          color: "#66c0f4",
        }}
      >
        <FaLayerGroup size={28} />
      </div>
    );
  }
  if (unique.length === 1) {
    return (
      <img
        src={unique[0]}
        alt={name}
        loading="lazy"
        style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
      />
    );
  }
  if (unique.length === 2 || unique.length === 3) {
    const shown = unique.slice(0, 2);
    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          width: "100%",
          height: "100%",
          gap: "2px",
          backgroundColor: "#0d131b",
        }}
      >
        {shown.map((src, idx) => (
          <img
            key={`${src}-${idx}`}
            src={src}
            alt={name}
            loading="lazy"
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
        ))}
      </div>
    );
  }
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "1fr 1fr",
        gridTemplateRows: "1fr 1fr",
        width: "100%",
        height: "100%",
        gap: "2px",
        backgroundColor: "#0d131b",
      }}
    >
      {unique.map((src, idx) => (
        <img
          key={`${src}-${idx}`}
          src={src}
          alt={name}
          loading="lazy"
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ))}
    </div>
  );
};

export const CollectionsTab: React.FC<CollectionsTabProps> = ({
  wishlistAppIds,
  familyLibrary,
  country,
  settings,
  hltbDisplay,
  cardsPerRow,
  refreshNonce,
  kindFilter,
  onKindFilterChange,
  sortMode,
  searchQuery,
  onlyWithMissing,
  onOnlyWithMissingChange,
  selectedCollection,
  onSelectCollection,
  gameSortMode,
  onGameSortModeChange,
  onSummaryChange,
  scrollContainerRef,
  onOpenDetails,
  onGameWishlisted,
  onRequestRemoveFromWishlist,
  hideFilterBar = false,
}) => {
  const [collections, setCollections] = useState<CollectionSummary[]>(
    () => uiStateCache.collectionsItems
  );
  const [ownedCount, setOwnedCount] = useState<number>(() => uiStateCache.collectionsOwnedCount);
  const [loadingOverview, setLoadingOverview] = useState<boolean>(
    () => uiStateCache.collectionsItems.length === 0
  );
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState<number>(COLLECTION_PAGE_SIZE);

  // Detail state
  const [detail, setDetail] = useState<CollectionDetailResponse | null>(() =>
    selectedCollection ? uiStateCache.collectionDetailCache[selectedCollection.id] ?? null : null
  );
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [hideWishlisted, setHideWishlisted] = useState<boolean>(false);
  const [busyAppIds, setBusyAppIds] = useState<Set<number>>(() => new Set());

  const ownedAppIdsRef = useRef<number[]>([]);
  const ignoredAppIdsRef = useRef<number[]>([]);
  const enrichInflightRef = useRef<Set<string>>(new Set());
  const hltbInflightRef = useRef<Set<number>>(new Set());
  const mcInflightRef = useRef<Set<number>>(new Set());
  const overviewGenRef = useRef(0);
  const detailGenRef = useRef(0);
  const prevRefreshNonceRef = useRef(refreshNonce);

  const wishlistIdSet = useMemo(() => new Set(wishlistAppIds), [wishlistAppIds]);

  const requestKey = useMemo(
    () =>
      JSON.stringify([
        country,
        settings.itadApiKey ? "key" : "nokey",
        [...settings.itadShops].sort((a, b) => a - b),
        settings.itadDrmFilter,
      ]),
    [country, settings.itadApiKey, settings.itadShops, settings.itadDrmFilter]
  );

  const readLibraryIds = useCallback(() => {
    const owned = readClientOwnedAppIds();
    const ignored = readClientIgnoredAppIds();
    ownedAppIdsRef.current = owned;
    ignoredAppIdsRef.current = ignored;
    return { owned, ignored };
  }, []);

  const loadOverview = useCallback(
    async (forceRefresh: boolean) => {
      const gen = ++overviewGenRef.current;
      const { owned, ignored } = readLibraryIds();

      if (
        !forceRefresh &&
        uiStateCache.collectionsItems.length > 0 &&
        uiStateCache.collectionsRequestKey === requestKey &&
        Date.now() - uiStateCache.collectionsFetchedAt < OVERVIEW_CACHE_TTL_MS
      ) {
        setCollections(uiStateCache.collectionsItems);
        setOwnedCount(uiStateCache.collectionsOwnedCount);
        setLoadingOverview(false);
        setOverviewError(null);
        return;
      }

      setLoadingOverview(true);
      setOverviewError(null);
      enrichInflightRef.current.clear();

      try {
        const resp = await call<
          [number[], number[], number[], string, boolean],
          CollectionsOverviewResponse
        >(
          "get_collections_overview",
          owned,
          wishlistAppIds,
          ignored,
          country,
          forceRefresh
        );
        if (gen !== overviewGenRef.current) return;

        if (resp.status === "ok") {
          const nextItems = resp.collections || [];
          uiStateCache.collectionsItems = nextItems;
          uiStateCache.collectionsOwnedCount = resp.ownedCount || owned.length;
          uiStateCache.collectionsFetchedAt = Date.now();
          uiStateCache.collectionsRequestKey = requestKey;
          setCollections(nextItems);
          setOwnedCount(resp.ownedCount || owned.length);
          setOverviewError(null);
        } else {
          setCollections([]);
          setOwnedCount(resp.ownedCount || 0);
          setOverviewError(resp.message || "Could not load collections.");
        }
      } catch (err) {
        if (gen !== overviewGenRef.current) return;
        setOverviewError(`Failed to load collections: ${String(err)}`);
      } finally {
        if (gen === overviewGenRef.current) {
          setLoadingOverview(false);
        }
      }
    },
    [country, readLibraryIds, requestKey, wishlistAppIds]
  );

  const loadCollectionDetail = useCallback(
    async (
      target: { id: string; kind: CollectionKind; name: string },
      forceRefresh: boolean
    ) => {
      const gen = ++detailGenRef.current;
      const { owned, ignored } = readLibraryIds();
      const summaryEntry = uiStateCache.collectionsItems.find((c) => c.id === target.id);
      const collectionOwnedIds = summaryEntry?.ownedAppIds ?? [];

      const cached = !forceRefresh ? uiStateCache.collectionDetailCache[target.id] : undefined;
      if (
        cached &&
        Array.isArray(cached.ownedItems) &&
        cached.country === country &&
        Date.now() - cached.fetchedAt * 1000 < OVERVIEW_CACHE_TTL_MS
      ) {
        setDetail(cached);
        setLoadingDetail(false);
        setDetailError(null);
        return;
      }

      setLoadingDetail(true);
      setDetailError(null);
      hltbInflightRef.current.clear();
      mcInflightRef.current.clear();

      try {
        const resp = await call<
          [CollectionKind, string, number[], number[], number[], string, boolean, number[]],
          CollectionDetailResponse
        >(
          "get_collection_games",
          target.kind,
          target.name,
          owned,
          wishlistAppIds,
          ignored,
          country,
          forceRefresh,
          collectionOwnedIds
        );
        if (gen !== detailGenRef.current) return;

        if (resp.status === "ok") {
          uiStateCache.collectionDetailCache[target.id] = resp;
          setDetail(resp);
          setDetailError(null);

          // Sync hub card stats with fresh detail metrics
          const items = resp.items || [];
          let onSaleCount = 0;
          let bestDiscountPct = 0;
          let wishlistedCount = 0;
          for (const g of items) {
            if (wishlistIdSet.has(g.appId)) wishlistedCount += 1;
            const disc = computeDealMetrics(g).bestDiscountPct;
            if (disc > 0) {
              onSaleCount += 1;
              if (disc > bestDiscountPct) bestDiscountPct = disc;
            }
          }
          setCollections((prev) => {
            const next = prev.map((c) =>
              c.id === target.id
                ? {
                    ...c,
                    totalKnownCount: c.ownedCount + items.length,
                    missingCount: items.length,
                    onSaleCount,
                    bestDiscountPct,
                    wishlistedCount,
                    catalogLoaded: true,
                  }
                : c
            );
            uiStateCache.collectionsItems = next;
            return next;
          });
        } else {
          setDetail(null);
          setDetailError(resp.message || "Could not load collection games.");
        }
      } catch (err) {
        if (gen !== detailGenRef.current) return;
        setDetail(null);
        setDetailError(`Failed to load collection: ${String(err)}`);
      } finally {
        if (gen === detailGenRef.current) {
          setLoadingDetail(false);
        }
      }
    },
    [country, readLibraryIds, wishlistAppIds, wishlistIdSet]
  );

  // Initial overview load
  useEffect(() => {
    void loadOverview(false);
    return () => {
      overviewGenRef.current += 1;
    };
  }, [loadOverview]);

  // Detail load whenever selectedCollection changes
  useEffect(() => {
    if (!selectedCollection) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    void loadCollectionDetail(selectedCollection, false);
    return () => {
      detailGenRef.current += 1;
    };
  }, [selectedCollection, loadCollectionDetail]);

  // Handle top-bar Refresh button
  useEffect(() => {
    if (prevRefreshNonceRef.current === refreshNonce) return;
    prevRefreshNonceRef.current = refreshNonce;
    if (selectedCollection) {
      void loadCollectionDetail(selectedCollection, true);
    } else {
      uiStateCache.collectionDetailCache = {};
      void loadOverview(true);
    }
  }, [refreshNonce, selectedCollection, loadOverview, loadCollectionDetail]);

  // Reset pagination when filters/sort change
  useEffect(() => {
    setVisibleLimit(COLLECTION_PAGE_SIZE);
  }, [kindFilter, sortMode, searchQuery, onlyWithMissing]);

  const franchiseCount = useMemo(
    () => collections.filter((c) => c.kind === "franchise").length,
    [collections]
  );
  const developerCount = useMemo(
    () => collections.filter((c) => c.kind === "developer").length,
    [collections]
  );

  const filteredCollections = useMemo(
    () =>
      filterAndSortCollections(collections, {
        kindFilter,
        sortMode,
        searchQuery,
        onlyWithMissing,
      }),
    [collections, kindFilter, sortMode, searchQuery, onlyWithMissing]
  );

  const visibleCollections = useMemo(
    () => filteredCollections.slice(0, visibleLimit),
    [filteredCollections, visibleLimit]
  );

  // Polite background enrichment for visible collection cards lacking catalog counts
  useEffect(() => {
    if (loadingOverview || selectedCollection !== null || visibleCollections.length === 0) {
      return;
    }
    const candidates = visibleCollections
      .filter((c) => !c.catalogLoaded && !enrichInflightRef.current.has(c.id))
      .slice(0, COLLECTION_ENRICH_BATCH_SIZE);

    if (candidates.length === 0) return;

    let cancelled = false;
    const gen = overviewGenRef.current;
    for (const c of candidates) {
      enrichInflightRef.current.add(c.id);
    }

    const payload = candidates.map((c) => ({
      id: c.id,
      kind: c.kind,
      name: c.name,
      ownedCount: c.ownedCount,
    }));

    call<
      [
        { id: string; kind: CollectionKind; name: string; ownedCount: number }[],
        number[],
        number[],
        number[],
        string,
      ],
      {
        results: Record<
          string,
          {
            totalKnownCount: number;
            missingCount: number;
            onSaleCount: number;
            bestDiscountPct: number;
            wishlistedCount: number;
            catalogLoaded: boolean;
          }
        >;
      }
    >(
      "enrich_collections_batch",
      payload,
      ownedAppIdsRef.current,
      wishlistAppIds,
      ignoredAppIdsRef.current,
      country
    )
      .then((res) => {
        if (cancelled || gen !== overviewGenRef.current) return;
        const updates = res?.results;
        if (!updates || Object.keys(updates).length === 0) return;
        setCollections((prev) => {
          const next = prev
            .map((c) => {
              const hit = updates[c.id];
              return hit ? { ...c, ...hit } : c;
            })
            .filter((c) => !(c.catalogLoaded && (c.totalKnownCount ?? c.ownedCount) < 2));
          uiStateCache.collectionsItems = next;
          return next;
        });
      })
      .catch(() => {
        // Non-fatal background enrichment error
      });

    return () => {
      cancelled = true;
    };
  }, [loadingOverview, selectedCollection, visibleCollections, wishlistAppIds, country]);

  // Attach family library copies to detail items and partition into Not Owned / Steam Family / Owned
  const detailGamesWithFamily = useMemo(() => {
    const rawItems = detail?.items ?? [];
    return rawItems.map((g) => {
      const copies = familyLibrary.copiesByAppId[g.appId] ?? g.familyCopies ?? 0;
      return copies === (g.familyCopies ?? 0) ? g : { ...g, familyCopies: copies };
    });
  }, [detail?.items, familyLibrary.copiesByAppId]);

  const partitionedDetail = useMemo(
    () => partitionCollectionGames(detailGamesWithFamily, detail?.ownedItems ?? []),
    [detailGamesWithFamily, detail?.ownedItems]
  );

  const sortedNotOwnedGames = useMemo(() => {
    const base = hideWishlisted
      ? partitionedDetail.notOwned.filter((g) => !wishlistIdSet.has(g.appId))
      : partitionedDetail.notOwned;
    return sortCollectionGames(base, gameSortMode);
  }, [partitionedDetail.notOwned, hideWishlisted, wishlistIdSet, gameSortMode]);

  const sortedFamilyGames = useMemo(() => {
    const base = hideWishlisted
      ? partitionedDetail.inFamily.filter((g) => !wishlistIdSet.has(g.appId))
      : partitionedDetail.inFamily;
    return sortCollectionGames(base, gameSortMode);
  }, [partitionedDetail.inFamily, hideWishlisted, wishlistIdSet, gameSortMode]);

  const sortedOwnedGames = useMemo(() => {
    const ownedSort: CollectionGameSortMode =
      gameSortMode === "discount" || gameSortMode === "price_asc"
        ? "release_date"
        : gameSortMode;
    return sortCollectionGames(partitionedDetail.owned, ownedSort);
  }, [partitionedDetail.owned, gameSortMode]);

  const allDetailCards = useMemo(
    () => [...sortedNotOwnedGames, ...sortedFamilyGames, ...sortedOwnedGames],
    [sortedNotOwnedGames, sortedFamilyGames, sortedOwnedGames]
  );

  const wishlistedInDetailCount = useMemo(
    () => detailGamesWithFamily.filter((g) => wishlistIdSet.has(g.appId)).length,
    [detailGamesWithFamily, wishlistIdSet]
  );

  // Merge HLTB & Metacritic updates into current detail view (both unowned and owned items)
  const mergeDetailHltb = useCallback((updates: Record<string, HltbData>) => {
    setDetail((prev) => {
      if (!prev) return prev;
      const apply = (list: WishlistGame[]) =>
        list.map((g) => {
          const hit = updates[String(g.appId)];
          return hit ? { ...g, hltb: hit } : g;
        });
      const next: CollectionDetailResponse = {
        ...prev,
        items: apply(prev.items),
        ownedItems: prev.ownedItems ? apply(prev.ownedItems) : undefined,
      };
      uiStateCache.collectionDetailCache[prev.collectionId] = next;
      return next;
    });
  }, []);

  const mergeDetailMetacritic = useCallback(
    (updates: Record<string, { score: number | null; url: string | null; loaded: boolean }>) => {
      setDetail((prev) => {
        if (!prev) return prev;
        const apply = (list: WishlistGame[]) =>
          list.map((g) => {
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
        const next: CollectionDetailResponse = {
          ...prev,
          items: apply(prev.items),
          ownedItems: prev.ownedItems ? apply(prev.ownedItems) : undefined,
        };
        uiStateCache.collectionDetailCache[prev.collectionId] = next;
        return next;
      });
    },
    []
  );

  // Polite background HLTB for detail games (unowned + family + owned)
  useEffect(() => {
    if (
      !selectedCollection ||
      loadingDetail ||
      !settings.autoFetchHltb ||
      settings.hltbDisplay === "off"
    ) {
      return;
    }
    const candidates = allDetailCards
      .filter(
        (g) => g.appId > 0 && g.name && g.hltb === null && !hltbInflightRef.current.has(g.appId)
      )
      .slice(0, HLTB_BATCH_SIZE);
    if (candidates.length === 0) return;

    let cancelled = false;
    const gen = detailGenRef.current;
    for (const c of candidates) hltbInflightRef.current.add(c.appId);

    call<[{ appId: number; name: string }[]], { results: Record<string, HltbData> }>(
      "fetch_hltb_batch",
      candidates.map((c) => ({ appId: c.appId, name: c.name }))
    )
      .then((res) => {
        if (cancelled || gen !== detailGenRef.current) return;
        if (res?.results && Object.keys(res.results).length > 0) {
          mergeDetailHltb(res.results);
        }
      })
      .catch(() => {
        // Ignore non-fatal background HLTB error
      });

    return () => {
      cancelled = true;
    };
  }, [
    selectedCollection,
    loadingDetail,
    allDetailCards,
    settings.autoFetchHltb,
    settings.hltbDisplay,
    mergeDetailHltb,
  ]);

  // Polite background Metacritic for detail games (unowned + family + owned)
  useEffect(() => {
    if (!selectedCollection || loadingDetail || allDetailCards.length === 0) {
      return;
    }
    const batchIds = allDetailCards
      .filter((g) => g.appId > 0 && !g.metacriticLoaded && !mcInflightRef.current.has(g.appId))
      .slice(0, MC_BATCH_SIZE)
      .map((g) => g.appId);
    if (batchIds.length === 0) return;

    let cancelled = false;
    const gen = detailGenRef.current;
    for (const id of batchIds) mcInflightRef.current.add(id);

    call<
      [number[]],
      { results: Record<string, { score: number | null; url: string | null; loaded: boolean }> }
    >("fetch_metacritic_batch", batchIds)
      .then((res) => {
        if (cancelled || gen !== detailGenRef.current) return;
        if (res?.results && Object.keys(res.results).length > 0) {
          mergeDetailMetacritic(res.results);
        }
      })
      .catch(() => {
        // Ignore non-fatal background Metacritic error
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCollection, loadingDetail, allDetailCards, mergeDetailMetacritic]);

  // Notify parent header summary
  useEffect(() => {
    onSummaryChange?.({
      totalCollections: collections.length,
      franchiseCount,
      developerCount,
      ownedCount,
      loading: loadingOverview,
      selectedName: selectedCollection?.name ?? null,
      selectedMissingCount: detailGamesWithFamily.length,
    });
  }, [
    onSummaryChange,
    collections.length,
    franchiseCount,
    developerCount,
    ownedCount,
    loadingOverview,
    selectedCollection?.name,
    detailGamesWithFamily.length,
  ]);

  const handleOpenCollection = (col: CollectionSummary) => {
    if (scrollContainerRef.current) {
      uiStateCache.collectionsScrollTop = scrollContainerRef.current.scrollTop;
      scrollContainerRef.current.scrollTop = 0;
    }
    setHideWishlisted(false);
    onSelectCollection({ id: col.id, kind: col.kind, name: col.name });
  };

  const handleBackToHub = () => {
    onSelectCollection(null);
    window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = uiStateCache.collectionsScrollTop;
      }
    });
  };

  const handleQuickWishlist = async (game: WishlistGame) => {
    if (busyAppIds.has(game.appId)) return;
    if (wishlistIdSet.has(game.appId)) {
      onRequestRemoveFromWishlist(game);
      return;
    }
    setBusyAppIds((prev) => new Set(prev).add(game.appId));
    try {
      const res = await addAppToSteamWishlist(game.appId);
      if (res.synced) {
        onGameWishlisted(game);
        toaster.toast({
          title: "Wishlist Browser",
          body: `Added "${game.name}" to your Steam Wishlist.`,
        });
      } else {
        const detailMsg = res.debug ? ` (${res.debug})` : "";
        toaster.toast({
          title: "Wishlist Browser",
          body: `Could not wishlist "${game.name}"${detailMsg}.`,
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
      ignoredAppIdsRef.current = [...ignoredAppIdsRef.current, game.appId];
      setDetail((prev) => {
        if (!prev) return prev;
        const nextItems = prev.items.filter((g) => g.appId !== game.appId);
        const next = {
          ...prev,
          items: nextItems,
          totalGamesCount: prev.ownedCount + nextItems.length,
        };
        uiStateCache.collectionDetailCache[prev.collectionId] = next;
        return next;
      });
      if (selectedCollection) {
        setCollections((prev) => {
          const next = prev.map((c) => {
            if (c.id !== selectedCollection.id) return c;
            const nextMissing = Math.max(0, (c.missingCount ?? 1) - 1);
            return {
              ...c,
              missingCount: nextMissing,
              totalKnownCount: c.ownedCount + nextMissing,
            };
          });
          uiStateCache.collectionsItems = next;
          return next;
        });
      }
      toaster.toast({
        title: "Wishlist Browser",
        body: `Hidden "${game.name}" from collections.`,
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

  // =========================================================================
  // DETAIL VIEW (Drilled into a Franchise or Developer collection)
  // =========================================================================
  if (selectedCollection) {
    const activeSummary = collections.find((c) => c.id === selectedCollection.id) ?? null;
    const displayOwnedCount = Math.max(
      activeSummary?.ownedCount ?? 0,
      sortedOwnedGames.length,
      detail?.ownedCount ?? 0
    );
    const notOwnedRows = chunkIntoRows(sortedNotOwnedGames, cardsPerRow);
    const familyRows = chunkIntoRows(sortedFamilyGames, cardsPerRow);
    const ownedRows = chunkIntoRows(sortedOwnedGames, cardsPerRow);

    const renderUnownedCard = (game: WishlistGame) => {
      const isWishlisted = wishlistIdSet.has(game.appId);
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

      const openCardDetails = () =>
        onOpenDetails(
          game,
          {
            onHltbLoaded: (aid, hltb) => mergeDetailHltb({ [String(aid)]: hltb }),
            onMetacriticLoaded: (aid, mc) => mergeDetailMetacritic({ [String(aid)]: mc }),
          },
          isWishlisted
        );

      return (
        <Focusable
          key={game.appId}
          className={`dwb-card ${DCC_IGNORE_CLASS}`}
          focusClassName="dwb-focused"
          onOKActionDescription="Deals & Details"
          onSecondaryActionDescription={isWishlisted ? "Remove Wishlist" : "Wishlist"}
          onSecondaryButton={() => void handleQuickWishlist(game)}
          onOptionsActionDescription="Ignore"
          onOptionsButton={() => handleQuickIgnore(game)}
          onMenuActionDescription="Steam Store"
          onMenuButton={() => openSteamStorePage(game.appId)}
          onActivate={openCardDetails}
          onClick={openCardDetails}
          {...({ "data-dcc-ignore": "true" } as Record<string, unknown>)}
        >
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
                gap: "5px",
              }}
            >
              {isWishlisted && (
                <span
                  style={{
                    backgroundColor: "rgba(21, 56, 88, 0.94)",
                    color: "#8ed1fc",
                    border: "1px solid rgba(102, 192, 244, 0.75)",
                    fontSize: "10px",
                    fontWeight: 800,
                    padding: "2px 6px",
                    borderRadius: "4px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    whiteSpace: "nowrap",
                    flexShrink: 0,
                  }}
                >
                  <FaHeart size={9} color="#66c0f4" />
                  <span>Wishlisted</span>
                </span>
              )}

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
    };

    const renderOwnedCard = (game: WishlistGame) => {
      const hltbText = formatHltbPill(game.hltb, hltbDisplay);
      const releaseDateLabel = formatReleaseDateShort(game.releaseDate, game.releaseText);
      const hasMc = game.metacriticScore !== null && game.metacriticScore !== undefined;

      const openCardDetails = () =>
        onOpenDetails(
          game,
          {
            onHltbLoaded: (aid, hltb) => mergeDetailHltb({ [String(aid)]: hltb }),
            onMetacriticLoaded: (aid, mc) => mergeDetailMetacritic({ [String(aid)]: mc }),
          },
          false
        );

      return (
        <Focusable
          key={`owned-${game.appId}`}
          className={`dwb-card ${DCC_IGNORE_CLASS}`}
          focusClassName="dwb-focused"
          onOKActionDescription="Details"
          onSecondaryActionDescription="Open Steam Store"
          onSecondaryButton={() => openSteamStorePage(game.appId)}
          onActivate={openCardDetails}
          onClick={openCardDetails}
          style={{
            borderColor: "rgba(139, 195, 74, 0.22)",
            background: "rgba(22, 34, 44, 0.86)",
          }}
          {...({ "data-dcc-ignore": "true" } as Record<string, unknown>)}
        >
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

            <span
              style={{
                position: "absolute",
                top: "8px",
                left: "8px",
                backgroundColor: "rgba(28, 66, 36, 0.92)",
                color: "#a7f3a0",
                border: "1px solid rgba(139, 195, 74, 0.6)",
                fontSize: "10px",
                fontWeight: 800,
                padding: "2px 7px",
                borderRadius: "4px",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
                whiteSpace: "nowrap",
              }}
            >
              <FaCheckCircle size={9} />
              <span>Owned</span>
            </span>

            <DeckCompatBadge
              category={game.deckCategory}
              controllerSupport={game.controllerSupport}
            />
          </div>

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
                  : "In Library"}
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
    };

    return (
      <Focusable
        flow-children="column"
        navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
        onCancelButton={handleBackToHub}
        onCancelActionDescription="Back to Collections"
        style={{ display: "flex", flexDirection: "column", gap: "16px" }}
      >
        {/* Collection Detail Header Bar */}
        <Focusable
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.09)",
            borderRadius: "10px",
            padding: "10px 14px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <DialogButton
              onClick={handleBackToHub}
              style={{
                width: "auto",
                minWidth: "90px",
                padding: "6px 12px",
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "12px",
              }}
            >
              <FaArrowLeft size={11} /> Collections
            </DialogButton>

            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                fontSize: "11px",
                fontWeight: 700,
                padding: "3px 8px",
                borderRadius: "5px",
                backgroundColor:
                  selectedCollection.kind === "franchise"
                    ? "rgba(102, 192, 244, 0.18)"
                    : "rgba(167, 139, 250, 0.2)",
                color: selectedCollection.kind === "franchise" ? "#8ed1fc" : "#d8c4ff",
                border:
                  selectedCollection.kind === "franchise"
                    ? "1px solid rgba(102, 192, 244, 0.4)"
                    : "1px solid rgba(167, 139, 250, 0.4)",
              }}
            >
              {selectedCollection.kind === "franchise" ? (
                <FaLayerGroup size={10} />
              ) : (
                <FaCode size={10} />
              )}
              {selectedCollection.kind === "franchise" ? "Franchise" : "Developer"}
            </span>

            <span style={{ fontSize: "17px", fontWeight: 800, color: "#ffffff" }}>
              {selectedCollection.name}
            </span>

            {!loadingDetail && (
              <span
                style={{
                  fontSize: "12px",
                  color: "#c6d4df",
                  backgroundColor: "rgba(255,255,255,0.07)",
                  padding: "3px 9px",
                  borderRadius: "999px",
                }}
              >
                {partitionedDetail.notOwned.length} not owned
                {partitionedDetail.inFamily.length > 0
                  ? ` · ${partitionedDetail.inFamily.length} in family`
                  : ""}
                {` · ${displayOwnedCount} owned`}
                {wishlistedInDetailCount > 0 ? ` · ${wishlistedInDetailCount} wishlisted` : ""}
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            {wishlistedInDetailCount > 0 && (
              <Focusable
                className={`dwb-chip ${hideWishlisted ? "dwb-chip-active" : ""}`}
                focusClassName="dwb-focused"
                onActivate={() => setHideWishlisted((v) => !v)}
                onClick={() => setHideWishlisted((v) => !v)}
                style={{ padding: "6px 10px", fontSize: "12px" }}
              >
                <FaHeart size={10} /> {hideWishlisted ? "Showing Unwishlisted" : "Hide Wishlisted"}
              </Focusable>
            )}

            <div className="dwb-sort-dropdown">
              <Dropdown
                key="collection-game-sort"
                rgOptions={COLLECTION_GAME_SORT_OPTIONS}
                selectedOption={gameSortMode}
                onChange={(opt) => {
                  if (opt?.data) {
                    onGameSortModeChange(opt.data as CollectionGameSortMode);
                  }
                }}
              />
            </div>
          </div>
        </Focusable>

        {loadingDetail ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              padding: "70px 20px",
              gap: "12px",
              color: "#c6d4df",
            }}
          >
            <Spinner style={{ width: "34px", height: "34px" }} />
            <div style={{ fontSize: "14px" }}>
              Loading {selectedCollection.name} collection...
            </div>
          </div>
        ) : detailError ? (
          <div
            style={{
              backgroundColor: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.1)",
              borderRadius: "10px",
              padding: "28px",
              textAlign: "center",
              color: "#ffb4b4",
            }}
          >
            <div style={{ marginBottom: "14px" }}>{detailError}</div>
            <DialogButton onClick={() => void loadCollectionDetail(selectedCollection, true)}>
              Retry
            </DialogButton>
          </div>
        ) : (
          <>
            {/* Section 1: Not Owned */}
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ fontSize: "15px", fontWeight: 700, color: "#ffffff" }}>
                  Not Owned
                </span>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    color: "#66c0f4",
                    backgroundColor: "rgba(102, 192, 244, 0.14)",
                    padding: "2px 8px",
                    borderRadius: "999px",
                  }}
                >
                  {sortedNotOwnedGames.length}
                </span>
              </div>

              {sortedNotOwnedGames.length === 0 ? (
                <div
                  style={{
                    backgroundColor: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.09)",
                    borderRadius: "10px",
                    padding: "18px 20px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "10px",
                    color: "#c6d4df",
                  }}
                >
                  {hideWishlisted && partitionedDetail.notOwned.length > 0 ? (
                    <>
                      <span style={{ fontSize: "13px" }}>
                        All {partitionedDetail.notOwned.length} unowned games are already on your
                        wishlist.
                      </span>
                      <DialogButton
                        onClick={() => setHideWishlisted(false)}
                        style={{ width: "auto", padding: "6px 14px", fontSize: "12px" }}
                      >
                        Show Wishlisted Games
                      </DialogButton>
                    </>
                  ) : (
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "13.5px",
                        fontWeight: 600,
                        color: "#a7f3a0",
                      }}
                    >
                      <FaCheckCircle size={15} />
                      <span>
                        You already own
                        {partitionedDetail.inFamily.length > 0 ? " or have Steam Family access to" : ""}{" "}
                        every released Steam game found in {selectedCollection.name}!
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                notOwnedRows.map((rowGames, rowIdx) => (
                  <Focusable
                    key={`col-notowned-row-${rowIdx}`}
                    flow-children="row"
                    navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                    style={{
                      display: "grid",
                      gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                      gap: "14px",
                    }}
                  >
                    {rowGames.map(renderUnownedCard)}
                  </Focusable>
                ))
              )}
            </div>

            {/* Section 2: In Steam Family (shown when collection has family-shared titles) */}
            {sortedFamilyGames.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <FaUsers size={13} color="#8ed1fc" />
                  <span style={{ fontSize: "15px", fontWeight: 700, color: "#ffffff" }}>
                    In Steam Family
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "#8ed1fc",
                      backgroundColor: "rgba(102, 192, 244, 0.16)",
                      padding: "2px 8px",
                      borderRadius: "999px",
                    }}
                  >
                    {sortedFamilyGames.length}
                  </span>
                </div>

                {familyRows.map((rowGames, rowIdx) => (
                  <Focusable
                    key={`col-family-row-${rowIdx}`}
                    flow-children="row"
                    navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                    style={{
                      display: "grid",
                      gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                      gap: "14px",
                    }}
                  >
                    {rowGames.map(renderUnownedCard)}
                  </Focusable>
                ))}
              </div>
            )}

            {/* Section 3: Owned (personally owned games in this collection) */}
            {sortedOwnedGames.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <FaCheckCircle size={13} color="#8bc34a" />
                  <span style={{ fontSize: "15px", fontWeight: 700, color: "#ffffff" }}>
                    Owned
                  </span>
                  <span
                    style={{
                      fontSize: "11px",
                      fontWeight: 700,
                      color: "#a7f3a0",
                      backgroundColor: "rgba(139, 195, 74, 0.16)",
                      padding: "2px 8px",
                      borderRadius: "999px",
                    }}
                  >
                    {sortedOwnedGames.length}
                  </span>
                </div>

                {ownedRows.map((rowGames, rowIdx) => (
                  <Focusable
                    key={`col-owned-row-${rowIdx}`}
                    flow-children="row"
                    navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
                    style={{
                      display: "grid",
                      gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                      gap: "14px",
                    }}
                  >
                    {rowGames.map(renderOwnedCard)}
                  </Focusable>
                ))}
              </div>
            )}
          </>
        )}
      </Focusable>
    );
  }

  // =========================================================================
  // HUB VIEW (Grid of Franchise & Developer Collections)
  // =========================================================================
  const collectionRows = chunkIntoRows(visibleCollections, cardsPerRow);

  return (
    <Focusable
      flow-children="column"
      navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
      style={{ display: "flex", flexDirection: "column", gap: "14px" }}
    >
      {/* Collection Type Filter Sub-Bar */}
      {!hideFilterBar && (
        <Focusable
          flow-children="row"
          navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "8px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
            <Focusable
              className={`dwb-chip ${kindFilter === "franchise" ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => onKindFilterChange("franchise")}
              onClick={() => onKindFilterChange("franchise")}
              style={{ padding: "6px 11px", fontSize: "12px" }}
            >
              <FaLayerGroup size={10} /> Franchises ({franchiseCount})
            </Focusable>

            <Focusable
              className={`dwb-chip ${kindFilter === "developer" ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => onKindFilterChange("developer")}
              onClick={() => onKindFilterChange("developer")}
              style={{ padding: "6px 11px", fontSize: "12px" }}
            >
              <FaCode size={10} /> Developers ({developerCount})
            </Focusable>

            <Focusable
              className={`dwb-chip ${kindFilter === "all" ? "dwb-chip-active" : ""}`}
              focusClassName="dwb-focused"
              onActivate={() => onKindFilterChange("all")}
              onClick={() => onKindFilterChange("all")}
              style={{ padding: "6px 11px", fontSize: "12px" }}
            >
              All ({collections.length})
            </Focusable>
          </div>

          <Focusable
            className={`dwb-chip ${onlyWithMissing ? "dwb-chip-active" : ""}`}
            focusClassName="dwb-focused"
            onActivate={() => onOnlyWithMissingChange(!onlyWithMissing)}
            onClick={() => onOnlyWithMissingChange(!onlyWithMissing)}
            style={{ padding: "6px 11px", fontSize: "12px" }}
          >
            Hide Completed
          </Focusable>
        </Focusable>
      )}

      {loadingOverview ? (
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
            Scanning your Steam library for franchises & developers...
          </div>
          <div style={{ fontSize: "12px", color: "#8f98a0" }}>
            Results are cached locally so future opens are instant.
          </div>
        </div>
      ) : overviewError ? (
        <div
          style={{
            backgroundColor: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.1)",
            borderRadius: "10px",
            padding: "28px",
            maxWidth: "560px",
            margin: "32px auto",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>
            Collections Unavailable
          </div>
          <div style={{ fontSize: "13px", color: "#c6d4df", marginBottom: "16px" }}>
            {overviewError}
          </div>
          <DialogButton onClick={() => void loadOverview(true)}>Retry</DialogButton>
        </div>
      ) : filteredCollections.length === 0 ? (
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
          {searchQuery.trim()
            ? `No collections matching "${searchQuery.trim()}".`
            : kindFilter === "franchise" && developerCount > 0
              ? "No Steam franchise collections detected in your owned games. Try switching to Developers."
              : "No collections match the current filter."}
        </div>
      ) : (
        <>
          {collectionRows.map((row, rowIdx) => (
            <Focusable
              key={`collections-row-${rowIdx}`}
              flow-children="row"
              navEntryPreferPosition={NavEntryPositionPreferences.MAINTAIN_X}
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${cardsPerRow}, minmax(0, 1fr))`,
                gap: "14px",
              }}
            >
              {row.map((col) => {
                const isFranchise = col.kind === "franchise";
                const isComplete = col.catalogLoaded && (col.missingCount ?? 0) === 0;
                const hasDiscount = col.catalogLoaded && (col.bestDiscountPct ?? 0) > 0;

                return (
                  <Focusable
                    key={col.id}
                    className={`dwb-card ${DCC_IGNORE_CLASS}`}
                    focusClassName="dwb-focused"
                    onOKActionDescription="Open Collection"
                    onActivate={() => handleOpenCollection(col)}
                    onClick={() => handleOpenCollection(col)}
                    {...({ "data-dcc-ignore": "true" } as Record<string, unknown>)}
                  >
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
                      <CollectionMosaic images={col.ownedSampleImages} name={col.name} />

                      {/* Subtle top gradient so pills remain legible over bright cover art */}
                      <div
                        style={{
                          position: "absolute",
                          inset: 0,
                          background:
                            "linear-gradient(180deg, rgba(8,12,18,0.55) 0%, rgba(8,12,18,0.05) 45%, rgba(8,12,18,0.5) 100%)",
                          pointerEvents: "none",
                        }}
                      />

                      <div
                        style={{
                          position: "absolute",
                          top: "8px",
                          left: "8px",
                          right: "8px",
                          display: "flex",
                          alignItems: "center",
                          gap: "6px",
                        }}
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "2px 6px",
                            borderRadius: "4px",
                            backgroundColor: isFranchise
                              ? "rgba(18, 42, 66, 0.9)"
                              : "rgba(42, 28, 68, 0.9)",
                            color: isFranchise ? "#8ed1fc" : "#d8c4ff",
                            border: isFranchise
                              ? "1px solid rgba(102, 192, 244, 0.55)"
                              : "1px solid rgba(167, 139, 250, 0.55)",
                          }}
                        >
                          {isFranchise ? <FaLayerGroup size={9} /> : <FaCode size={9} />}
                          {isFranchise ? "Franchise" : "Developer"}
                        </span>

                        {hasDiscount ? (
                          <span
                            style={{
                              marginLeft: "auto",
                              backgroundColor: "#4c6b22",
                              color: "#beee11",
                              fontSize: "10.5px",
                              fontWeight: 800,
                              padding: "2px 6px",
                              borderRadius: "4px",
                              whiteSpace: "nowrap",
                            }}
                          >
                            Up to -{col.bestDiscountPct}%
                          </span>
                        ) : isComplete ? (
                          <span
                            style={{
                              marginLeft: "auto",
                              backgroundColor: "rgba(33, 74, 42, 0.92)",
                              color: "#a7f3a0",
                              border: "1px solid rgba(139, 195, 74, 0.55)",
                              fontSize: "10px",
                              fontWeight: 800,
                              padding: "2px 6px",
                              borderRadius: "4px",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              whiteSpace: "nowrap",
                            }}
                          >
                            <FaCheckCircle size={9} /> Complete
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div
                      style={{
                        padding: "10px 12px 12px",
                        display: "flex",
                        flexDirection: "column",
                        gap: "6px",
                        minWidth: 0,
                      }}
                    >
                      <div
                        style={{
                          fontSize: "15px",
                          fontWeight: 800,
                          color: "#ffffff",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {col.name}
                      </div>

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: "6px",
                          fontSize: "12px",
                          color: "#c6d4df",
                        }}
                      >
                        <span style={{ color: "#8ed1fc", fontWeight: 700 }}>
                          {col.ownedCount} owned
                        </span>
                        <span style={{ color: "#5c6c7c" }}>·</span>
                        {col.catalogLoaded ? (
                          (col.missingCount ?? 0) > 0 ? (
                            <span style={{ color: "#ffffff", fontWeight: 700 }}>
                              {col.missingCount} missing
                            </span>
                          ) : (
                            <span style={{ color: "#8bc34a", fontWeight: 700 }}>All owned</span>
                          )
                        ) : (
                          <span style={{ color: "#8f98a0" }}>Checking...</span>
                        )}
                        {col.catalogLoaded && (col.onSaleCount ?? 0) > 0 && (
                          <>
                            <span style={{ color: "#5c6c7c" }}>·</span>
                            <span style={{ color: "#beee11", fontWeight: 700 }}>
                              {col.onSaleCount} on sale
                            </span>
                          </>
                        )}
                      </div>

                      {col.wishlistedCount > 0 && (
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px",
                            fontSize: "11px",
                            color: "#8ed1fc",
                            fontWeight: 600,
                          }}
                        >
                          <FaHeart size={9} color="#66c0f4" />
                          <span>{col.wishlistedCount} on your wishlist</span>
                        </div>
                      )}
                    </div>
                  </Focusable>
                );
              })}
            </Focusable>
          ))}

          {visibleCollections.length < filteredCollections.length && (
            <div style={{ display: "flex", justifyContent: "center", paddingTop: "6px" }}>
              <DialogButton
                onClick={() => setVisibleLimit((prev) => prev + COLLECTION_PAGE_SIZE)}
                style={{ width: "auto", minWidth: "220px", padding: "10px 20px" }}
              >
                Load More Collections ({filteredCollections.length - visibleCollections.length}{" "}
                remaining)
              </DialogButton>
            </div>
          )}
        </>
      )}
    </Focusable>
  );
};
