import type {
  BrowserTab,
  HotDealsSortMode,
  SortMode,
  WishlistFilters,
  WishlistGame,
  WishlistSettings,
} from "./types";

export const DEFAULT_FILTERS: WishlistFilters = {
  onSaleOnly: false,
  historicalLowOnly: false,
  deckVerifiedOnly: false,
  maxPrice: 0,
  minMetacritic: 0,
  minReviewPercent: 0,
  lengthFilter: "any",
  searchQuery: "",
};

export interface UiStateCache {
  activeTab: BrowserTab;
  filters: WishlistFilters;
  sortMode: SortMode;
  sortCustomized: boolean;
  visibleLimit: number;
  scrollTop: number;
  games: WishlistGame[];
  country: string;
  itadConfigured: boolean;
  itadError: string | null;
  fetchedAt: number;
  requestKey: string | null;
  calendarScope: "all" | "upcoming" | "recent";
  calendarDeckOnly: boolean;
  hotDealsSort: HotDealsSortMode;
  hotDealsDeckOnly: boolean;
  hotDealsHistoricalLowOnly: boolean;
  hotDealsItems: WishlistGame[];
  hotDealsNextOffset: number;
  hotDealsHasMore: boolean;
  hotDealsExcludedCount: number;
  hotDealsFetchedAt: number;
  hotDealsRequestKey: string | null;
}

export const uiStateCache: UiStateCache = {
  activeTab: "wishlist",
  filters: { ...DEFAULT_FILTERS },
  sortMode: "discount",
  sortCustomized: false,
  visibleLimit: 30,
  scrollTop: 0,
  games: [],
  country: "US",
  itadConfigured: false,
  itadError: null,
  fetchedAt: 0,
  requestKey: null,
  calendarScope: "all",
  calendarDeckOnly: false,
  hotDealsSort: "hot",
  hotDealsDeckOnly: false,
  hotDealsHistoricalLowOnly: false,
  hotDealsItems: [],
  hotDealsNextOffset: 0,
  hotDealsHasMore: false,
  hotDealsExcludedCount: 0,
  hotDealsFetchedAt: 0,
  hotDealsRequestKey: null,
};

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

export function createResetFilters(): WishlistFilters {
  return {
    ...DEFAULT_FILTERS,
  };
}
