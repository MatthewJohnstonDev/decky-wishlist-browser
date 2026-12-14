import type {
  BrowserTab,
  CalendarSubTab,
  WishlistSubTab,
  HotDealsSortMode, DiscoverOrder, HotDealsResponse,
  SortMode,
  SteamFamilyLibrary,
  WishlistFilters,
  WishlistGame,
  WishlistResponse,
  WishlistSettings,
} from "./types";

export const WISHLIST_CACHE_TTL_MS = 5 * 60 * 1000;

export const DEFAULT_FILTERS: WishlistFilters = {
  onSaleOnly: false,
  historicalLowOnly: false,
  deckVerifiedOnly: false,
  maxPrice: 0,
  minMetacritic: 0,
  minReviewPercent: 0,
  lengthFilter: "any",
  releaseDateFilter: "any",
  familyFilter: "all",
  searchQuery: "",
};

export interface UiStateCache {
  activeTab: BrowserTab;
  wishlistSubTab: WishlistSubTab;
  calendarSubTab: CalendarSubTab;
  settings: WishlistSettings | null;
  filters: WishlistFilters;
  sortMode: SortMode;
  sortCustomized: boolean;
  visibleLimit: number;
  calendarVisibleLimit: number;
  scrollTop: number;
  recentScrollTop: number;
  calendarScrollTop: number;
  hotDealsScrollTop: number;
  hotDealsLastAppId: number | null;
  games: WishlistGame[];
  country: string;
  itadConfigured: boolean;
  itadError: string | null;
  fetchedAt: number;
  requestKey: string | null;
  pendingWishlistPrefetch: {
    requestKey: string;
    promise: Promise<WishlistResponse>;
  } | null;
  hotDealsSort: HotDealsSortMode;
  discoverOrder: DiscoverOrder;
  discoverViews: Partial<Record<HotDealsSortMode, DiscoverView>>;
  previews: Map<string, { at: number; request: Promise<HotDealsResponse> }>;
  discoverySourcesCache: Map<string, { at: number; items: Array<{ appId: number; name: string; tags: string[]; played: number }> }>;
  hotDealsFilters: WishlistFilters;
  hotDealsItems: WishlistGame[];
  hotDealsNextOffset: number;
  hotDealsHasMore: boolean;
  hotDealsExcludedCount: number;
  hotDealsDisplayLimit: number;
  hotDealsFetchedAt: number;
  hotDealsRequestKey: string | null;
  hotDealsIncludeFamily: boolean;
  familyLibrary: SteamFamilyLibrary | null;
}

const freshState = (): UiStateCache => ({
  activeTab: "wishlist",
  wishlistSubTab: "all",
  calendarSubTab: "upcoming",
  settings: null,
  filters: { ...DEFAULT_FILTERS },
  sortMode: "discount",
  sortCustomized: false,
  visibleLimit: 30,
  calendarVisibleLimit: 30,
  scrollTop: 0,
  recentScrollTop: 0,
  calendarScrollTop: 0,
  hotDealsScrollTop: 0,
  hotDealsLastAppId: null,
  games: [],
  country: "US",
  itadConfigured: false,
  itadError: null,
  fetchedAt: 0,
  requestKey: null,
  pendingWishlistPrefetch: null,
  hotDealsSort: "for_you",
  discoverOrder: "default", discoverViews: {}, previews: new Map(), discoverySourcesCache: new Map(),
  hotDealsFilters: { ...DEFAULT_FILTERS },
  hotDealsItems: [],
  hotDealsNextOffset: 0,
  hotDealsHasMore: false,
  hotDealsExcludedCount: 0,
  hotDealsDisplayLimit: 30,
  hotDealsFetchedAt: 0,
  hotDealsRequestKey: null,
  hotDealsIncludeFamily: false,
  familyLibrary: null,
});

type DiscoverView = Pick<UiStateCache, "hotDealsScrollTop" | "hotDealsLastAppId" | "hotDealsDisplayLimit" |
  "hotDealsItems" | "hotDealsFetchedAt" | "hotDealsRequestKey" | "hotDealsHasMore" | "hotDealsNextOffset" |
  "hotDealsExcludedCount" | "discoverOrder">;

export const uiStateCache = freshState();

const hotDealsItemListeners = new Set<() => void>();

export function subscribeHotDealsItems(listener: () => void): () => void {
  hotDealsItemListeners.add(listener);
  return () => {
    hotDealsItemListeners.delete(listener);
  };
}

export function notifyHotDealsItemsChanged(): void {
  hotDealsItemListeners.forEach((fn) => fn());
}

// Only the active view is mounted. Preserve pagination and position independently per feed.
export function switchDiscoverFeed(next: HotDealsSortMode) {
  const c = uiStateCache;
  if (c.hotDealsSort !== next) {
    const { hotDealsScrollTop, hotDealsLastAppId, hotDealsDisplayLimit, hotDealsItems,
      hotDealsFetchedAt, hotDealsRequestKey, hotDealsHasMore, hotDealsNextOffset,
      hotDealsExcludedCount, discoverOrder } = c;
    c.discoverViews[c.hotDealsSort] = { hotDealsScrollTop, hotDealsLastAppId, hotDealsDisplayLimit,
      hotDealsItems, hotDealsFetchedAt, hotDealsRequestKey, hotDealsHasMore, hotDealsNextOffset,
      hotDealsExcludedCount, discoverOrder };
    const view: DiscoverView = c.discoverViews[next] ?? {
      hotDealsScrollTop: 0, hotDealsLastAppId: null, hotDealsDisplayLimit: 30, hotDealsItems: [],
      hotDealsFetchedAt: 0, hotDealsRequestKey: null, hotDealsHasMore: false, hotDealsNextOffset: 0,
      hotDealsExcludedCount: 0, discoverOrder: "default",
    };
    Object.assign(c, view);
    delete c.discoverViews[next];
    c.hotDealsSort = next;
    notifyHotDealsItemsChanged();
  }
  return c.discoverOrder;
}
let owner: string | undefined;

// Drop hydrated games, applied preset filters and pending work when Steam users change.
export function selectBrowserAccount(account: string) {
  if (owner !== undefined && owner !== account) {
    Object.assign(uiStateCache, freshState());
    notifyHotDealsItemsChanged();
  }
  owner = account;
  return account;
}

export function getWishlistRequestKey(
  settings: WishlistSettings,
  steamId: string,
  detectedCountry: string,
  clientIds: number[]
): string {
  return JSON.stringify([
    steamId,
    settings.steamIdOverride || steamId,
    settings.country === "AUTO" ? detectedCountry : settings.country,
    clientIds,
    settings.itadApiKey,
    [...settings.itadShops].sort((a, b) => a - b),
    settings.itadDrmFilter,
  ]);
}

export function applyWishlistResponseToCache(
  resp: WishlistResponse,
  requestKey: string | null,
  fallbackCountry: string
): void {
  const resolvedCountry = resp.country || fallbackCountry || "US";
  uiStateCache.country = resolvedCountry;
  uiStateCache.itadConfigured = Boolean(resp.itadConfigured);
  uiStateCache.itadError = resp.itadError || null;

  if (resp.status === "ok") {
    const items = resp.items || [];
    uiStateCache.games = items;
    const allFallback =
      items.length > 0 &&
      items.every(
        (g) =>
          (g as WishlistGame & { hasRealName?: boolean }).hasRealName === false ||
          g.name === `App ${g.appId}`
      );
    uiStateCache.fetchedAt = allFallback ? 0 : Date.now();
    uiStateCache.requestKey = allFallback ? null : requestKey;
  } else {
    uiStateCache.games = [];
    uiStateCache.fetchedAt = 0;
    uiStateCache.requestKey = null;
  }
}

export function clearWishlistUiCache(): void {
  uiStateCache.games = [];
  uiStateCache.fetchedAt = 0;
  uiStateCache.requestKey = null;
  uiStateCache.pendingWishlistPrefetch = null;
  uiStateCache.discoverViews = {};
  uiStateCache.previews.clear();
  uiStateCache.discoverySourcesCache.clear();
  uiStateCache.hotDealsItems = [];
  uiStateCache.hotDealsFetchedAt = 0;
  uiStateCache.hotDealsRequestKey = null;
  notifyHotDealsItemsChanged();
}

export function createResetFilters(): WishlistFilters {
  return {
    ...DEFAULT_FILTERS,
  };
}
