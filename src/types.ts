export const WISHLIST_ROUTE = "/wishlist-browser";

export type HltbDisplayMode = "off" | "main" | "main_extra" | "completionist" | "all";

export type SortMode =
  | "priority"
  | "discount"
  | "savings"
  | "price_asc"
  | "deal_score"
  | "reviews"
  | "metacritic"
  | "hltb_asc"
  | "date_added"
  | "release_date"
  | "release_date_asc";

export type LengthFilter = "any" | "short" | "medium" | "long";

export type ReleaseDateFilter = "any" | "30d" | "90d" | "1y" | "older";

export type ControllerSupport = "full" | "partial" | "none" | "unknown";

export type FamilyLibraryFilter = "all" | "hide_family" | "only_family";

export interface SteamFamilyLibrary {
  inFamily: boolean;
  familyGroupId: string;
  familyName: string;
  copiesByAppId: Record<number, number>;
}

export type ItadDrmFilter = "all" | "steam" | "steam_gog";

export interface ItadShop {
  id: number;
  title: string;
}

export interface WishlistSettings {
  itadApiKey: string;
  country: string;
  steamIdOverride: string;
  hltbDisplay: HltbDisplayMode;
  autoFetchHltb: boolean;
  cardsPerRow: number;
  defaultSort: SortMode;
  itadShops: number[];
  itadDrmFilter: ItadDrmFilter;
}

export interface HltbData {
  status: "ok" | "not_found" | "error";
  gameName: string | null;
  mainHours: number | null;
  mainExtraHours: number | null;
  completionistHours: number | null;
  allStylesHours: number | null;
  cached?: boolean;
}

export interface ItadPriceSummary {
  shopId: number | null;
  shopName: string;
  priceAmount: number | null;
  priceCents: number | null;
  regularAmount: number | null;
  regularCents: number | null;
  currency: string;
  cut: number;
  url: string | null;
  timestamp: string | null;
  expiry: string | null;
  voucher: string | null;
  drm?: string[];
  storeLowAmount?: number | null;
  flag?: string | null;
}

export interface ItadOverview {
  itadId: string | null;
  itadUrl: string | null;
  bundledCount: number;
  current: ItadPriceSummary | null;
  lowest: ItadPriceSummary | null;
}

export interface WishlistGame {
  appId: number;
  country: string;
  name: string;
  shortDescription: string;
  headerImage: string;
  developers: string[];
  publishers: string[];
  franchises?: string[];
  tags: string[];
  isFree: boolean;
  priceCents: number | null;
  originalPriceCents: number | null;
  formattedPrice: string;
  formattedOriginalPrice: string | null;
  discountPct: number;
  discountEndDate: number | null;
  deckCategory: number;
  controllerSupport?: ControllerSupport;
  releaseDate: number | null;
  isComingSoon: boolean;
  isEarlyAccess: boolean;
  releaseText: string | null;
  reviewPercent: number | null;
  reviewCount: number;
  reviewLabel: string | null;
  reviewScore: number | null;
  wishlistOrder: number;
  priority: number;
  dateAdded: number;
  itadId: string | null;
  itad: ItadOverview | null;
  hltb: HltbData | null;
  metacriticScore: number | null;
  metacriticUrl: string | null;
  metacriticLoaded?: boolean;
  familyCopies?: number;
  recommendationScore?: number;
  recommendationReason?: string;
  recommendationSource?: RecommendationSource;
}

export interface WishlistResponse {
  status: "ok" | "private_or_empty" | "error";
  items: WishlistGame[];
  totalCount: number;
  steamId: string;
  country: string;
  source: "steam_api" | "client_store" | "merged" | "none";
  itadConfigured: boolean;
  itadError: string | null;
  hltbCachedCount: number;
  fetchedAt: number;
  message: string | null;
}

export interface WishlistFilters {
  onSaleOnly: boolean;
  historicalLowOnly: boolean;
  deckVerifiedOnly: boolean;
  maxPrice: number;
  minMetacritic: number;
  minReviewPercent: number;
  lengthFilter: LengthFilter;
  releaseDateFilter?: ReleaseDateFilter;
  familyFilter?: FamilyLibraryFilter;
  searchQuery: string;
}

export interface KeySetupStatus {
  ok?: boolean;
  running: boolean;
  url: string | null;
  saved: boolean;
  error: string | null;
  expiresAt?: number | null;
}

export interface DealMetrics {
  bestPriceCents: number | null;
  bestShopName: string;
  bestPriceSource: "steam" | "itad";
  bestDiscountPct: number;
  bestDiscountSource: "steam" | "itad";
  bestDiscountShopName: string;
  bestSavingsCents: number;
  hasDistinctItadDeal: boolean;
  isCheaperElsewhere: boolean;
  isHistoricalLow: boolean;
  isNearHistoricalLow: boolean;
  ratioToLow: number | null;
}

export interface GameDealsResponse {
  appId: number;
  itadId: string | null;
  itadUrl: string | null;
  deals: ItadPriceSummary[];
  hltb: HltbData | null;
  metacriticScore?: number | null;
  metacriticUrl?: string | null;
  metacriticLoaded?: boolean;
  itadConfigured: boolean;
  itadError: string | null;
}

export interface DiagnosticsResponse {
  storeCachedCount: number;
  itadIdCount: number;
  itadOverviewCount: number;
  hltbCachedCount: number;
  metacriticCachedCount?: number;
  dbSizeBytes: number;
  itadConfigured: boolean;
  country: string;
  lastError: string | null;
}

export type BrowserTab = "wishlist" | "hot_deals" | "calendar";

export type DiscoverSubTab = "deals" | "for_you";

export type CalendarSubTab = "upcoming" | "recent";

export type HotDealsSortMode = "hot" | "popular" | "waitlisted";

export type ForYouSortMode = "best_match" | "on_sale" | "discount" | "reviews" | "price_asc";

export type RecommendationSource = "franchise" | "developer" | "similar" | "genre";

export interface OwnedGameSignal {
  appId: number;
  playtimeMinutes: number;
  lastPlayed: number;
}

export interface RecommendationsProfileSummary {
  ownedCount: number;
  playedCount: number;
  anchorCount: number;
  franchiseCount: number;
  developerCount: number;
}

export interface RecommendationsResponse {
  status: "ok" | "empty" | "error";
  items: WishlistGame[];
  profileSummary: RecommendationsProfileSummary;
  excludedCount: number;
  country: string;
  itadConfigured: boolean;
  itadError: string | null;
  fetchedAt: number;
  message: string | null;
}

export type CollectionKind = "franchise" | "developer";

export type CollectionKindFilter = "all" | CollectionKind;

export type CollectionSortMode = "owned_desc" | "discount_desc" | "missing_desc" | "name_asc";

export type CollectionGameSortMode =
  | "discount"
  | "price_asc"
  | "reviews"
  | "release_date"
  | "name_asc";

export interface CollectionSummary {
  id: string;
  kind: CollectionKind;
  name: string;
  ownedCount: number;
  ownedAppIds: number[];
  ownedSampleImages: string[];
  totalKnownCount: number | null;
  missingCount: number | null;
  onSaleCount: number | null;
  bestDiscountPct: number | null;
  wishlistedCount: number;
  catalogLoaded: boolean;
}

export interface CollectionsOverviewResponse {
  status: "ok" | "empty" | "error";
  collections: CollectionSummary[];
  ownedCount: number;
  scannedOwnedCount: number;
  country: string;
  fetchedAt: number;
  message: string | null;
}

export interface CollectionDetailResponse {
  status: "ok" | "error";
  collectionId: string;
  kind: CollectionKind;
  name: string;
  ownedCount: number;
  ownedAppIds: number[];
  totalGamesCount: number;
  items: WishlistGame[];
  ownedItems?: WishlistGame[];
  country: string;
  itadConfigured: boolean;
  itadError: string | null;
  fetchedAt: number;
  message: string | null;
}

export interface HotDealsResponse {
  status: "ok" | "no_itad_key" | "error";
  items: WishlistGame[];
  nextOffset: number;
  hasMore: boolean;
  excludedCount: number;
  country: string;
  itadConfigured: boolean;
  itadError: string | null;
  fetchedAt: number;
  message: string | null;
}

export interface CalendarSection {
  key: string;
  title: string;
  kind: "month" | "tba";
  items: WishlistGame[];
}
