import type { BrowserTab, SortMode, WishlistFilters, WishlistGame } from "./types";

export const DEFAULT_FILTERS: WishlistFilters = {
  onSaleOnly: false,
  historicalLowOnly: false,
  deckVerifiedOnly: false,
  hideComingSoon: false,
  underMaxPrice: false,
  maxPriceDollars: 20,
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
  calendarScope: "all" | "upcoming" | "recent";
  calendarDeckOnly: boolean;
  discoveryItems: WishlistGame[];
  discoverySource: "steam_queue" | "wishlist_recs" | null;
  discoverySubtitle: string | null;
  discoveryOffset: number;
  discoveryDeckOnly: boolean;
  discoveryOnSaleOnly: boolean;
}

export const uiStateCache: UiStateCache = {
  activeTab: "wishlist",
  filters: { ...DEFAULT_FILTERS },
  sortMode: "priority",
  sortCustomized: false,
  visibleLimit: 30,
  scrollTop: 0,
  games: [],
  country: "US",
  itadConfigured: false,
  itadError: null,
  fetchedAt: 0,
  calendarScope: "all",
  calendarDeckOnly: false,
  discoveryItems: [],
  discoverySource: null,
  discoverySubtitle: null,
  discoveryOffset: 0,
  discoveryDeckOnly: false,
  discoveryOnSaleOnly: false,
};

export function createResetFilters(maxPriceDollars: number = 20): WishlistFilters {
  return {
    ...DEFAULT_FILTERS,
    maxPriceDollars,
  };
}
