import type {
  BrowserTab,
  CalendarSubTab,
  DiscoverSubTab,
  ForYouSortMode,
  HotDealsSortMode,
  RecommendationsProfileSummary,
  SortMode,
  SteamFamilyLibrary,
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
  releaseDateFilter: "any",
  familyFilter: "all",
  searchQuery: "",
};

export interface UiStateCache {
  activeTab: BrowserTab;
  discoverSubTab: DiscoverSubTab;
  calendarSubTab: CalendarSubTab;
  settings: WishlistSettings | null;
  filters: WishlistFilters;
  sortMode: SortMode;
  sortCustomized: boolean;
  visibleLimit: number;
  scrollTop: number;
  recentScrollTop: number;
  calendarScrollTop: number;
  hotDealsScrollTop: number;
  hotDealsLastAppId: number | null;
  forYouScrollTop: number;
  forYouLastAppId: number | null;
  games: WishlistGame[];
  country: string;
  itadConfigured: boolean;
  itadError: string | null;
  fetchedAt: number;
  requestKey: string | null;
  hotDealsSort: HotDealsSortMode;
  hotDealsFilters: WishlistFilters;
  hotDealsItems: WishlistGame[];
  hotDealsNextOffset: number;
  hotDealsHasMore: boolean;
  hotDealsExcludedCount: number;
  hotDealsFetchedAt: number;
  hotDealsRequestKey: string | null;
  hotDealsIncludeFamily: boolean;
  familyLibrary: SteamFamilyLibrary | null;
  forYouSort: ForYouSortMode;
  forYouFilters: WishlistFilters;
  forYouIncludeFamily: boolean;
  forYouItems: WishlistGame[];
  forYouExcludedCount: number;
  forYouProfile: RecommendationsProfileSummary | null;
  forYouFetchedAt: number;
  forYouRequestKey: string | null;
}

export const uiStateCache: UiStateCache = {
  activeTab: "wishlist",
  discoverSubTab: "deals",
  calendarSubTab: "upcoming",
  settings: null,
  filters: { ...DEFAULT_FILTERS },
  sortMode: "discount",
  sortCustomized: false,
  visibleLimit: 30,
  scrollTop: 0,
  recentScrollTop: 0,
  calendarScrollTop: 0,
  hotDealsScrollTop: 0,
  hotDealsLastAppId: null,
  forYouScrollTop: 0,
  forYouLastAppId: null,
  games: [],
  country: "US",
  itadConfigured: false,
  itadError: null,
  fetchedAt: 0,
  requestKey: null,
  hotDealsSort: "hot",
  hotDealsFilters: { ...DEFAULT_FILTERS },
  hotDealsItems: [],
  hotDealsNextOffset: 0,
  hotDealsHasMore: false,
  hotDealsExcludedCount: 0,
  hotDealsFetchedAt: 0,
  hotDealsRequestKey: null,
  hotDealsIncludeFamily: false,
  familyLibrary: null,
  forYouSort: "best_match",
  forYouFilters: { ...DEFAULT_FILTERS },
  forYouIncludeFamily: false,
  forYouItems: [],
  forYouExcludedCount: 0,
  forYouProfile: null,
  forYouFetchedAt: 0,
  forYouRequestKey: null,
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
