export const WISHLIST_ROUTE = "/wishlist-browser";

export type HltbDisplayMode = "off" | "main" | "main_extra" | "completionist" | "all";

export type SortMode =
  | "priority"
  | "discount"
  | "savings"
  | "price_asc"
  | "deal_score"
  | "best_buys"
  | "ending_soon"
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

export type NewDealsFilterMode = "any" | "near_low" | "all_time_low";

export type NewDealsNotifyMode = "off" | NewDealsFilterMode;

export interface ItadShop {
  id: number;
  title: string;
}

export type CardField = "reviews" | "playtime" | "family" | "low" | "release" | "metacritic" | "controller";
export interface CardView {
  layout: "grid" | "list";
  fields: CardField[];
}

export interface WishlistSettings {
  heroicAccount?: string;
  heroicHideRecommendations?: boolean;
  cardView?: CardView;
  itadApiKey: string;
  country: string;
  steamIdOverride: string;
  hltbDisplay: HltbDisplayMode;
  autoFetchHltb: boolean;
  cardsPerRow: number;
  defaultSort: SortMode;
  itadShops: number[];
  itadDrmFilter: ItadDrmFilter;
  newDealsFilter?: NewDealsFilterMode;
  newDealsNotify?: NewDealsNotifyMode;
}

export const DEFAULT_VIEW: CardView = { layout: "grid", fields: ["reviews", "playtime", "family", "low"] };
export const DEFAULT_SETTINGS: WishlistSettings = {
  itadApiKey: "",
  country: "AUTO",
  steamIdOverride: "",
  hltbDisplay: "main",
  autoFetchHltb: true,
  cardsPerRow: 3,
  heroicAccount: "", heroicHideRecommendations: false,
  cardView: DEFAULT_VIEW,
  defaultSort: "discount",
  itadShops: [],
  itadDrmFilter: "all",
  newDealsFilter: "near_low",
  newDealsNotify: "off",
};

export interface HltbData {
  status: "ok" | "not_found" | "error";
  gameName: string | null;
  mainHours: number | null;
  mainExtraHours: number | null;
  completionistHours: number | null;
  allStylesHours: number | null;
  cached?: boolean;
  stale?: boolean;
  transient?: boolean;
  retryAfter?: number;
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
  bundles?: number[];
  current: ItadPriceSummary | null;
  lowest: ItadPriceSummary | null;
}

export interface WishlistGame {
  chartRank?: number;
  rankGain?: number;
  playersNow?: number;
  appId: number;
  country: string;
  currency?: string | null;
  name: string;
  shortDescription: string;
  headerImage: string;
  capsuleImage?: string;
  heroImage?: string;
  developers: string[];
  publishers: string[];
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
  isDlc?: boolean;
  hasDemo?: boolean;
  categories?: number[];
  steamOptions?: { id: number; bundle: boolean; set: boolean; name: string; price?: string }[];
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
  ownedOn?: string[];
  otherEditions?: string[];
  familyCopies?: number;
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
  settings?: WishlistSettings;
}

export interface WishlistFilters {
  releaseScope?: "released" | "all" | "upcoming";
  includeTags?: string[];
  excludeTags?: string[];
  matchAll?: boolean;
  features?: number[];
  noEarlyAccess?: boolean;
  noDlc?: boolean;
  hasDemo?: boolean;
  freeOnly?: boolean;
  minPrice?: number;
  minDiscount?: number;
  onSaleOnly: boolean;
  endingSoon?: boolean;
  historicalLowOnly: boolean;
  deckVerifiedOnly: boolean;
  deckPlayableOnly?: boolean;
  nearLowOnly?: boolean;
  fullControllerOnly?: boolean;
  reviewCountFilter?: "any" | "under500" | "under1000" | "100" | "1000" | "10000";
  collectionId?: string;
  maxPrice: number;
  minMetacritic: number;
  minReviewPercent: number;
  lengthFilter: LengthFilter;
  releaseDateFilter?: ReleaseDateFilter;
  externalFilter?: "all" | "hide" | "only";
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
  expiry: number | null;
  currency: string;
  steamCents: number | null;
  offer: ItadPriceSummary | null;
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

export interface DiscoverDetails {
  games: WishlistGame[];
  reveal: (index: number) => void;
  add?: (game: WishlistGame) => void;
  ignore: (game: WishlistGame) => void;
  onHltbLoaded: (appId: number, data: HltbData) => void;
  onMetacriticLoaded: (appId: number, data: { score: number | null; url: string | null; loaded: boolean }) => void;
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

export interface ServiceHealth {
  id: string;
  name: string;
  status: "unused" | "ok" | "error";
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
}

export interface DiagnosticsResponse {
  storeCachedCount: number;
  itadIdCount: number;
  itadOverviewCount: number;
  hltbCachedCount: number;
  metacriticCachedCount?: number;
  ignoredAppsCount?: number;
  dbSizeBytes: number;
  itadConfigured: boolean;
  country: string;
  lastError: string | null;
  services?: ServiceHealth[];
}

export interface IgnoredAppEntry {
  appId: number;
  name: string;
  reason: "not_interested" | "owned_elsewhere";
  ignoredAt: number;
}

export type BrowserTab = "wishlist" | "hot_deals" | "calendar";

export type WishlistSubTab = "all" | "new_deals";

export type CalendarSubTab = "upcoming" | "recent";

export type DiscoverOrder = "default" | "price_asc" | "price_desc" | "discount" | "reviews" | "release_date" | "metacritic" | "hltb_asc";
export type HotDealsSortMode = "trending" | "for_you" | "hot" | "popular" | "waitlisted" | "ending_soon" | "bundles";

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
