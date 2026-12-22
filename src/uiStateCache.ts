import { useCallback, useSyncExternalStore, type SetStateAction } from "react";
import { DEFAULT_FILTERS, getSession, resetSession, updateSession } from "./browserSession.ts";
export { DEFAULT_FILTERS } from "./browserSession.ts";
import type {
  HotDealsSortMode, DiscoverOrder, HotDealsResponse,
  SteamFamilyLibrary,
  WishlistFilters,
  WishlistGame,
  WishlistResponse,
  WishlistSettings,
} from "./types";

export const WISHLIST_CACHE_TTL_MS = 5 * 60 * 1000;

export interface UiStateCache {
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
  refreshFailed: boolean;
  requestKey: string | null;
  pendingWishlistPrefetch: {
    requestKey: string;
    promise: Promise<WishlistResponse>;
  } | null;
  discoverViews: Partial<Record<HotDealsSortMode, DiscoverView>>;
  previews: Map<string, { at: number; request: Promise<HotDealsResponse> }>;
  discoverySourcesCache: Map<string, { at: number; items: Array<{ appId: number; name: string; tags: string[]; played: number }> }>;
  hotDealsItems: WishlistGame[];
  hotDealsNextOffset: number;
  hotDealsHasMore: boolean;
  hotDealsExcludedCount: number;
  hotDealsDisplayLimit: number;
  hotDealsFetchedAt: number;
  hotDealsRequestKey: string | null;
  familyLibrary: SteamFamilyLibrary | null;
}

const freshState = (): UiStateCache => ({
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
  refreshFailed: false,
  requestKey: null,
  pendingWishlistPrefetch: null,
  discoverViews: {}, previews: new Map(), discoverySourcesCache: new Map(),
  hotDealsItems: [],
  hotDealsNextOffset: 0,
  hotDealsHasMore: false,
  hotDealsExcludedCount: 0,
  hotDealsDisplayLimit: 30,
  hotDealsFetchedAt: 0,
  hotDealsRequestKey: null,
  familyLibrary: null,
});

type DiscoverView = Pick<UiStateCache, "hotDealsScrollTop" | "hotDealsLastAppId" | "hotDealsDisplayLimit" |
  "hotDealsItems" | "hotDealsFetchedAt" | "hotDealsRequestKey" | "hotDealsHasMore" | "hotDealsNextOffset" |
  "hotDealsExcludedCount"> & { discoverOrder: DiscoverOrder };

export const uiStateCache = freshState();

// A late callback from a previously mounted feed must not edit its replacement.
let accountGeneration = 0;
let feedGeneration = 0;
export const getFeedGeneration = () => feedGeneration;

// Only values rendered by React subscribe. Scroll positions and in-flight work
// are deliberately non-reactive so a scroll event never causes a page render.
type RenderedField = "fetchedAt" | "refreshFailed" | "familyLibrary" | "games" | "country" | "itadConfigured" | "itadError" |
  "hotDealsItems" | "hotDealsNextOffset" | "hotDealsHasMore" | "hotDealsExcludedCount" | "hotDealsDisplayLimit";
const cacheListeners = new Set<() => void>();

function subscribeCache(listener: () => void) {
  cacheListeners.add(listener);
  return () => { cacheListeners.delete(listener); };
}

function notifyCache() {
  cacheListeners.forEach(listener => listener());
}

export function cacheFamilyLibrary(library: SteamFamilyLibrary) {
  uiStateCache.familyLibrary = library;
  notifyCache();
}

export function useCachedField<K extends RenderedField>(key: K) {
  const isFeed = key.startsWith("hotDeals");
  const generation = isFeed ? feedGeneration : accountGeneration;
  const value = useSyncExternalStore(subscribeCache, () => uiStateCache[key]);
  const setValue = useCallback((change: SetStateAction<UiStateCache[K]>) => {
    if (generation !== (isFeed ? feedGeneration : accountGeneration)) return;
    const previous = uiStateCache[key];
    const next = typeof change === "function" ? change(previous) : change;
    if (Object.is(previous, next)) return;
    uiStateCache[key] = next;
    notifyCache();
    if (key === "hotDealsItems") notifyHotDealsItemsChanged();
  }, [key, isFeed, generation]);
  return [value, setValue] as const;
}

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

// Publish items and pagination together so subscribers always see a complete page.
export function applyDiscoverPage(
  items: WishlistGame[], excludedCount: number, response: HotDealsResponse,
  requestKey: string, append: boolean,
) {
  const previous = append ? uiStateCache.hotDealsItems : [];
  const seen = new Set(previous.map(game => game.appId));
  uiStateCache.hotDealsItems = append ? [...previous, ...items.filter(game => !seen.has(game.appId))] : items;
  uiStateCache.hotDealsExcludedCount = (append ? uiStateCache.hotDealsExcludedCount : 0) + excludedCount;
  uiStateCache.hotDealsNextOffset = response.nextOffset;
  uiStateCache.hotDealsHasMore = Boolean(response.hasMore);
  uiStateCache.hotDealsFetchedAt = Date.now();
  uiStateCache.hotDealsRequestKey = requestKey;
  notifyCache();
  notifyHotDealsItemsChanged();
}

// Only the active view is mounted. Preserve pagination and position independently per feed.
export function switchDiscoverFeed(next: HotDealsSortMode) {
  const c = uiStateCache;
  const { hotDealsSort, discoverOrder } = getSession();
  if (hotDealsSort !== next) {
    feedGeneration++;
    const { hotDealsScrollTop, hotDealsLastAppId, hotDealsDisplayLimit, hotDealsItems,
      hotDealsFetchedAt, hotDealsRequestKey, hotDealsHasMore, hotDealsNextOffset,
      hotDealsExcludedCount } = c;
    c.discoverViews[hotDealsSort] = { hotDealsScrollTop, hotDealsLastAppId, hotDealsDisplayLimit,
      hotDealsItems, hotDealsFetchedAt, hotDealsRequestKey, hotDealsHasMore, hotDealsNextOffset,
      hotDealsExcludedCount, discoverOrder };
    const view: DiscoverView = c.discoverViews[next] ?? {
      hotDealsScrollTop: 0, hotDealsLastAppId: null, hotDealsDisplayLimit: 30, hotDealsItems: [],
      hotDealsFetchedAt: 0, hotDealsRequestKey: null, hotDealsHasMore: false, hotDealsNextOffset: 0,
      hotDealsExcludedCount: 0, discoverOrder: "default",
    };
    const { discoverOrder: order, ...cached } = view;
    Object.assign(c, cached);
    delete c.discoverViews[next];
    updateSession({ hotDealsSort: next, discoverOrder: order });
    notifyCache();
    notifyHotDealsItemsChanged();
  }
}

let owner: string | undefined;

// Drop hydrated games, applied preset filters and pending work when Steam users change.
export function selectBrowserAccount(account: string) {
  if (owner !== undefined && owner !== account) {
    accountGeneration++;
    feedGeneration++;
    Object.assign(uiStateCache, freshState());
    resetSession();
    notifyCache();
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

/** Only reuse prices from the same user, wishlist contents, region and pricing settings. */
export function wishlistRefreshFailed(requestKey: string | null) {
  const keep = !!requestKey && requestKey === uiStateCache.requestKey && uiStateCache.games.length > 0;
  if (!keep) {
    uiStateCache.games = [];
    uiStateCache.fetchedAt = 0;
    uiStateCache.requestKey = null;
  }
  uiStateCache.refreshFailed = keep;
  notifyCache();
}

export function applyWishlistResponseToCache(
  resp: WishlistResponse,
  requestKey: string | null,
  fallbackCountry: string
): void {
  if (resp.status === "error") {
    wishlistRefreshFailed(requestKey);
    return;
  }
  uiStateCache.refreshFailed = false;
  const resolvedCountry = resp.country || fallbackCountry || "US";
  uiStateCache.country = resolvedCountry;
  uiStateCache.itadConfigured = Boolean(resp.itadConfigured);
  uiStateCache.itadError = resp.itadError || null;

  if (resp.status === "ok") {
    const items = resp.items || [];
    const allFallback =
      items.length > 0 &&
      items.every(
        (g) =>
          (g as WishlistGame & { hasRealName?: boolean }).hasRealName === false ||
          g.name === `App ${g.appId}`
      );
    if (allFallback && requestKey && requestKey === uiStateCache.requestKey && uiStateCache.games.length) {
      wishlistRefreshFailed(requestKey);
      return;
    }
    uiStateCache.games = items;
    uiStateCache.fetchedAt = allFallback ? 0 : Date.now();
    uiStateCache.requestKey = allFallback ? null : requestKey;
  } else {
    uiStateCache.games = [];
    uiStateCache.fetchedAt = 0;
    uiStateCache.requestKey = null;
  }
  notifyCache();
}

export function clearWishlistUiCache(): void {
  uiStateCache.refreshFailed = false;
  uiStateCache.games = [];
  uiStateCache.fetchedAt = 0;
  uiStateCache.requestKey = null;
  uiStateCache.pendingWishlistPrefetch = null;
  uiStateCache.discoverySourcesCache.clear();
  invalidateDiscoverCache();
}

export function invalidateDiscoverCache() {
  feedGeneration++;
  uiStateCache.discoverViews = {};
  uiStateCache.previews.clear();
  uiStateCache.hotDealsItems = [];
  uiStateCache.hotDealsFetchedAt = 0;
  uiStateCache.hotDealsRequestKey = null;
  uiStateCache.hotDealsHasMore = false;
  uiStateCache.hotDealsNextOffset = 0;
  uiStateCache.hotDealsExcludedCount = 0;
  notifyCache();
  notifyHotDealsItemsChanged();
}

export function createResetFilters(): WishlistFilters {
  return {
    ...DEFAULT_FILTERS,
  };
}
