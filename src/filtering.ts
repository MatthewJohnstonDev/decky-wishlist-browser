import type { DiscoverOrder, LengthFilter, ReleaseDateFilter, SortMode, WishlistFilters, WishlistGame } from "./types";
import { bestBuyScore, computeDealMetrics } from "./dealMetrics.ts";
import { formatShortPriceLimit } from "./formatting.ts";

export const FEATURES: Record<number, string> = {
  2: "Single-player", 1: "Multiplayer", 9: "Co-op", 38: "Online co-op", 39: "Local co-op",
  24: "Shared / split screen", 37: "Local PvP", 36: "Online PvP", 44: "Remote Play Together",
  22: "Achievements", 23: "Steam Cloud", 30: "Workshop",
};

const searchHaystackCache = new WeakMap<WishlistGame, string>();

function getSearchHaystack(game: WishlistGame): string {
  let cached = searchHaystackCache.get(game);
  if (cached === undefined) {
    const devs = game.developers && game.developers.length > 0 ? game.developers.join(" ") : "";
    const tags = game.tags && game.tags.length > 0 ? game.tags.join(" ") : "";
    cached = `${game.name} ${devs} ${tags}`.toLowerCase();
    searchHaystackCache.set(game, cached);
  }
  return cached;
}

export function getPrimaryHltbHours(game: WishlistGame): number | null {
  const h = game.hltb;
  if (!h || h.status !== "ok") {
    return null;
  }
  return h.mainHours ?? h.mainExtraHours ?? h.allStylesHours ?? h.completionistHours;
}

export function matchesLengthFilter(
  game: WishlistGame,
  lengthFilter: LengthFilter
): boolean {
  if (lengthFilter === "any") {
    return true;
  }
  const hours = getPrimaryHltbHours(game);
  if (hours === null || hours <= 0) {
    return false;
  }
  if (lengthFilter === "short") {
    return hours < 10;
  }
  if (lengthFilter === "medium") {
    return hours >= 10 && hours <= 25;
  }
  return hours > 25;
}

export function isUnreleasedGame(
  game: WishlistGame,
  nowEpochSec = Date.now() / 1000
): boolean {
  const releaseDate = game.releaseDate;
  return game.isComingSoon ||
    (releaseDate !== null && Number.isFinite(releaseDate) && releaseDate > nowEpochSec);
}

export function matchesReleaseDateFilter(
  game: WishlistGame,
  releaseDateFilter: ReleaseDateFilter | undefined,
  nowEpochSec = Date.now() / 1000
): boolean {
  const mode = releaseDateFilter ?? "any";
  if (mode === "any") {
    return true;
  }
  const rd = game.releaseDate;
  if (typeof rd !== "number" || !Number.isFinite(rd) || rd <= 0) {
    return false;
  }
  const ageSec = nowEpochSec - rd;
  if (mode === "30d") {
    return ageSec >= 0 && ageSec <= 30 * 86400;
  }
  if (mode === "90d") {
    return ageSec >= 0 && ageSec <= 90 * 86400;
  }
  if (mode === "1y") {
    return ageSec >= 0 && ageSec <= 365 * 86400;
  }
  if (mode === "older") {
    return ageSec > 365 * 86400;
  }
  return true;
}

function matchesCommonFilters(
  game: WishlistGame,
  filters: WishlistFilters,
  query: string,
  maxCents: number,
  nowEpochSec: number,
  checkOnSale: boolean
): boolean {
  if (filters.externalFilter === "hide" && game.ownedOn?.length) return false;
  if (filters.externalFilter === "only" && !game.ownedOn?.length) return false;
  if ((filters.deckVerifiedOnly || filters.deckPlayableOnly) &&
      !(filters.deckVerifiedOnly && game.deckCategory === 3) &&
      !(filters.deckPlayableOnly && game.deckCategory === 2)) return false;
  if (filters.noEarlyAccess && game.isEarlyAccess || filters.noDlc && game.isDlc ||
      filters.hasDemo && !game.hasDemo || filters.freeOnly && !game.isFree) return false;
  if (filters.features?.some(id => !game.categories?.includes(id))) return false;
  if (filters.excludeTags?.some(tag => game.tags?.includes(tag))) return false;
  if (filters.includeTags?.length && !(filters.matchAll
    ? filters.includeTags.every(tag => game.tags?.includes(tag))
    : filters.includeTags.some(tag => game.tags?.includes(tag)))) return false;
  if (filters.minPrice || filters.minDiscount) {
    const deal = computeDealMetrics(game, nowEpochSec);
    if (deal.bestPriceCents == null || deal.bestPriceCents < Math.round((filters.minPrice || 0) * 100) ||
        deal.bestDiscountPct < (filters.minDiscount || 0)) return false;
  }
  if (filters.fullControllerOnly && game.controllerSupport !== "full") return false;
  const count = filters.reviewCountFilter;
  if (count && count !== "any") {
    if (!Number.isFinite(game.reviewCount) || game.reviewCount < 1) return false;
    if (count === "under500" || count === "under1000") {
      if (game.reviewCount >= (count === "under500" ? 500 : 1000)) return false;
    } else if (game.reviewCount < Number(count)) return false;
  }

  if (filters.endingSoon) {
    const end = computeDealMetrics(game, nowEpochSec).expiry;
    if (!end || end <= nowEpochSec || end - nowEpochSec > 86400) return false;
  }
  if (checkOnSale && filters.onSaleOnly) {
    if (computeDealMetrics(game, nowEpochSec).bestDiscountPct <= 0) {
      return false;
    }
  }

  if (filters.minMetacritic > 0) {
    if (
      game.metacriticScore === null ||
      game.metacriticScore === undefined ||
      game.metacriticScore < filters.minMetacritic
    ) {
      return false;
    }
  }

  if (filters.minReviewPercent > 0) {
    if (
      game.reviewCount <= 0 ||
      game.reviewPercent === null ||
      game.reviewPercent === undefined ||
      game.reviewPercent < filters.minReviewPercent
    ) {
      return false;
    }
  }

  const familyFilter = filters.familyFilter ?? "all";
  if (familyFilter !== "all") {
    const inFamily = (game.familyCopies ?? 0) > 0;
    if (familyFilter === "hide_family" && inFamily) {
      return false;
    }
    if (familyFilter === "only_family" && !inFamily) {
      return false;
    }
  }

  if (filters.lengthFilter !== "any" && !matchesLengthFilter(game, filters.lengthFilter)) {
    return false;
  }

  if (
    filters.releaseDateFilter &&
    filters.releaseDateFilter !== "any" &&
    !matchesReleaseDateFilter(game, filters.releaseDateFilter, nowEpochSec)
  ) {
    return false;
  }

  if (filters.historicalLowOnly || filters.nearLowOnly || maxCents > 0) {
    const deals = computeDealMetrics(game, nowEpochSec);
    if ((filters.historicalLowOnly || filters.nearLowOnly) &&
        !(filters.historicalLowOnly && deals.isHistoricalLow) &&
        !(filters.nearLowOnly && deals.isNearHistoricalLow)) {
      return false;
    }
    if (maxCents > 0 && (deals.bestPriceCents === null || deals.bestPriceCents > maxCents)) {
      return false;
    }
  }

  if (query && !getSearchHaystack(game).includes(query)) {
    return false;
  }

  return true;
}

export function sortEndingSoon(games: WishlistGame[], now: number) {
  return games.sort(
    (a, b) =>
      (computeDealMetrics(a, now).expiry ?? Number.MAX_SAFE_INTEGER) -
        (computeDealMetrics(b, now).expiry ?? Number.MAX_SAFE_INTEGER) ||
      a.wishlistOrder - b.wishlistOrder
  );
}

function inReleaseScope(game: WishlistGame, filters: WishlistFilters, now: number) {
  return filters.releaseScope === "all" || (filters.releaseScope === "upcoming") === isUnreleasedGame(game, now);
}

export function countMatchingWishlist(
  games: WishlistGame[],
  filters: WishlistFilters,
  nowEpochSec = Date.now() / 1000
): number {
  const query = filters.searchQuery.trim().toLowerCase();
  const maxCents = filters.maxPrice > 0 ? Math.round(filters.maxPrice * 100) : 0;
  let count = 0;
  for (let i = 0; i < games.length; i += 1) {
    const game = games[i];
    if (
      inReleaseScope(game, filters, nowEpochSec) &&
      matchesCommonFilters(game, filters, query, maxCents, nowEpochSec, true)
    ) {
      count += 1;
    }
  }
  return count;
}

export function countMatchingHotDeals(
  games: WishlistGame[],
  filters: WishlistFilters,
  nowEpochSec = Date.now() / 1000
): number {
  const query = filters.searchQuery.trim().toLowerCase();
  const maxCents = filters.maxPrice > 0 ? Math.round(filters.maxPrice * 100) : 0;
  let count = 0;
  for (let i = 0; i < games.length; i += 1) {
    if (matchesCommonFilters(games[i], filters, query, maxCents, nowEpochSec, false)) {
      count += 1;
    }
  }
  return count;
}

export function filterAndSortWishlist(
  games: WishlistGame[],
  filters: WishlistFilters,
  sortMode: SortMode,
  nowEpochSec = Date.now() / 1000
): WishlistGame[] {
  const query = filters.searchQuery.trim().toLowerCase();
  const maxCents = filters.maxPrice > 0 ? Math.round(filters.maxPrice * 100) : 0;

  const sorted: WishlistGame[] = [];
  for (let i = 0; i < games.length; i += 1) {
    const game = games[i];
    if (
      inReleaseScope(game, filters, nowEpochSec) &&
      matchesCommonFilters(game, filters, query, maxCents, nowEpochSec, true)
    ) {
      sorted.push(game);
    }
  }

  return sortGames(sorted, sortMode, nowEpochSec);
}

// Both tabs pass a new, already filtered array here.
export function sortGames(sorted: WishlistGame[], sortMode: SortMode | DiscoverOrder, nowEpochSec: number) {
  if (sortMode === "default") return sorted;
  if (sortMode === "price_desc" || sortMode === "price_asc") {
    const ascending = sortMode === "price_asc";
    const missing = ascending ? Number.MAX_SAFE_INTEGER : -1;
    return sorted.map(game => ({ game, price: computeDealMetrics(game, nowEpochSec).bestPriceCents ?? missing }))
      .sort((a, b) => ascending ? a.price - b.price || a.game.wishlistOrder - b.game.wishlistOrder : b.price - a.price)
      .map(entry => entry.game);
  }
  if (sortMode === "ending_soon") {
    sortEndingSoon(sorted, nowEpochSec);
  } else if (sortMode === "best_buys") {
    return sorted.map(game => ({ game, score: bestBuyScore(game, nowEpochSec) }))
      .sort((a, b) => b.score - a.score || a.game.wishlistOrder - b.game.wishlistOrder)
      .map(entry => entry.game);
  } else if (sortMode === "discount") {
    return sorted.map(game => ({ game, disc: computeDealMetrics(game, nowEpochSec).bestDiscountPct }))
      .sort((a, b) => b.disc - a.disc || a.game.wishlistOrder - b.game.wishlistOrder)
      .map(entry => entry.game);
  } else if (sortMode === "savings") {
    return sorted.map(game => {
      const d = computeDealMetrics(game, nowEpochSec);
      return { game, savings: d.bestSavingsCents, disc: d.bestDiscountPct };
    })
      .sort((a, b) => b.savings - a.savings || b.disc - a.disc || a.game.wishlistOrder - b.game.wishlistOrder)
      .map(entry => entry.game);
  } else if (sortMode === "deal_score") {
    return sorted.map(game => {
      const d = computeDealMetrics(game, nowEpochSec);
      const rank = d.isHistoricalLow ? 0 : d.isNearHistoricalLow ? 1 : d.bestDiscountPct > 0 ? 2 : 3;
      return { game, rank, ratio: d.ratioToLow ?? 99, disc: d.bestDiscountPct };
    })
      .sort((a, b) => a.rank - b.rank || a.ratio - b.ratio || b.disc - a.disc)
      .map(entry => entry.game);
  } else if (sortMode === "reviews") {
    sorted.sort((a, b) => {
      const sA = a.reviewPercent ?? -1;
      const sB = b.reviewPercent ?? -1;
      return sB !== sA ? sB - sA : b.reviewCount - a.reviewCount;
    });
  } else if (sortMode === "metacritic") {
    sorted.sort((a, b) => {
      const mA = a.metacriticScore ?? -1;
      const mB = b.metacriticScore ?? -1;
      if (mB !== mA) return mB - mA;
      const rA = a.reviewPercent ?? -1;
      const rB = b.reviewPercent ?? -1;
      if (rB !== rA) return rB - rA;
      return a.wishlistOrder - b.wishlistOrder;
    });
  } else if (sortMode === "hltb_asc") {
    sorted.sort((a, b) => {
      const hA = getPrimaryHltbHours(a) ?? Number.MAX_SAFE_INTEGER;
      const hB = getPrimaryHltbHours(b) ?? Number.MAX_SAFE_INTEGER;
      return hA !== hB ? hA - hB : a.wishlistOrder - b.wishlistOrder;
    });
  } else if (sortMode === "date_added") {
    sorted.sort((a, b) =>
      b.dateAdded !== a.dateAdded ? b.dateAdded - a.dateAdded : a.wishlistOrder - b.wishlistOrder
    );
  } else if (sortMode === "release_date") {
    sorted.sort((a, b) => {
      const rA = a.releaseDate ?? 0;
      const rB = b.releaseDate ?? 0;
      return rB !== rA ? rB - rA : a.wishlistOrder - b.wishlistOrder;
    });
  } else if (sortMode === "release_date_asc") {
    sorted.sort((a, b) => {
      const rA = a.releaseDate && a.releaseDate > 0 ? a.releaseDate : Number.MAX_SAFE_INTEGER;
      const rB = b.releaseDate && b.releaseDate > 0 ? b.releaseDate : Number.MAX_SAFE_INTEGER;
      return rA !== rB ? rA - rB : a.wishlistOrder - b.wishlistOrder;
    });
  } else {
    // Default: "priority" (wishlist priority > 0 first, then original wishlist order)
    sorted.sort((a, b) => {
      const prioA = a.priority > 0 ? a.priority : Number.MAX_SAFE_INTEGER;
      const prioB = b.priority > 0 ? b.priority : Number.MAX_SAFE_INTEGER;
      return prioA !== prioB ? prioA - prioB : a.wishlistOrder - b.wishlistOrder;
    });
  }

  return sorted;
}

export function filterHotDeals(
  games: WishlistGame[],
  filters: WishlistFilters,
  nowEpochSec = Date.now() / 1000
): WishlistGame[] {
  const query = filters.searchQuery.trim().toLowerCase();
  const maxCents = filters.maxPrice > 0 ? Math.round(filters.maxPrice * 100) : 0;

  const out: WishlistGame[] = [];
  for (let i = 0; i < games.length; i += 1) {
    if (matchesCommonFilters(games[i], filters, query, maxCents, nowEpochSec, false)) {
      out.push(games[i]);
    }
  }
  return out;
}


export type ActiveFilterKey =
  | "onSaleOnly"
  | "endingSoon"
  | "historicalLowOnly"
  | "deckVerifiedOnly"
  | "deckPlayableOnly"
  | "nearLowOnly"
  | "releaseScope" | "includeTags" | "excludeTags" | "features" | "minPrice" | "minDiscount"
  | "noEarlyAccess" | "noDlc" | "hasDemo" | "freeOnly"
  | "fullControllerOnly"
  | "reviewCountFilter"
  | "collectionId"
  | "externalFilter"
  | "familyFilter"
  | "includeFamilyGames"
  | "maxPrice"
  | "minMetacritic"
  | "minReviewPercent"
  | "lengthFilter"
  | "releaseDateFilter";

export interface ActiveFilterTag {
  key: ActiveFilterKey;
  label: string;
  /** One choice from a filter that holds several: a tag name or a feature id. */
  value?: string | number;
  /** The filter hides these games instead of asking for them. */
  excluded?: true;
}

const LENGTH_TAG_LABELS: Record<LengthFilter, string> = {
  any: "Any",
  short: "<10h",
  medium: "10–25h",
  long: "25h+",
};

const RELEASE_DATE_TAG_LABELS: Record<ReleaseDateFilter, string> = {
  any: "Any",
  "30d": "Released: Last 30d",
  "90d": "Released: Last 90d",
  "1y": "Released: Last Year",
  older: "Released: 1+ Year Old",
};

export const REVIEW_COUNTS = {
  any: "Any", under500: "<500", under1000: "<1,000", "100": "100+", "1000": "1,000+", "10000": "10,000+",
} as const;

export function getActiveFilterTags(
  filters: WishlistFilters,
  opts: {
    mode: "wishlist" | "hot_deals";
    country?: string;
    includeFamilyGames?: boolean;
  }
): ActiveFilterTag[] {
  const tags: ActiveFilterTag[] = [];
  const country = opts.country || "US";

  if (opts.mode === "wishlist" && filters.onSaleOnly) {
    tags.push({ key: "onSaleOnly", label: "On Sale" });
  }
  if (filters.endingSoon) tags.push({ key: "endingSoon", label: "Ends within 24h" });
  if (filters.historicalLowOnly) {
    tags.push({ key: "historicalLowOnly", label: "★ All-time low" });
  }
  if (filters.deckVerifiedOnly) {
    tags.push({ key: "deckVerifiedOnly", label: "Deck Verified" });
  }
  if (filters.deckPlayableOnly) tags.push({ key: "deckPlayableOnly", label: "Deck Playable" });
  if (filters.nearLowOnly) tags.push({ key: "nearLowOnly", label: "Near low" });
  if (filters.releaseScope && filters.releaseScope !== "released")
    tags.push({ key: "releaseScope", label: filters.releaseScope === "upcoming" ? "Upcoming only" : "Include upcoming" });
  for (const value of filters.includeTags ?? []) tags.push({ key: "includeTags", label: value, value });
  for (const value of filters.excludeTags ?? []) tags.push({ key: "excludeTags", label: "Not " + value, value, excluded: true });
  for (const value of filters.features ?? []) tags.push({ key: "features", label: FEATURES[value] ?? "Feature " + value, value });
  if (filters.minPrice) tags.push({ key: "minPrice", label: "Min price " + filters.minPrice });
  if (filters.minDiscount) tags.push({ key: "minDiscount", label: filters.minDiscount + "%+ off" });
  if (filters.noDlc) tags.push({ key: "noDlc", label: "No DLC" });
  if (filters.noEarlyAccess) tags.push({ key: "noEarlyAccess", label: "No Early Access" });
  if (filters.hasDemo) tags.push({ key: "hasDemo", label: "Demo" });
  if (filters.freeOnly) tags.push({ key: "freeOnly", label: "Free to play" });
  if (filters.fullControllerOnly) tags.push({ key: "fullControllerOnly", label: "Full controller" });
  if (filters.reviewCountFilter && filters.reviewCountFilter !== "any") {
    tags.push({ key: "reviewCountFilter", label: REVIEW_COUNTS[filters.reviewCountFilter] + " reviews" });
  }
  if (filters.externalFilter === "hide") tags.push({ key: "externalFilter", label: "Hide owned elsewhere" });
  if (filters.externalFilter === "only") tags.push({ key: "externalFilter", label: "Owned elsewhere" });
  if (opts.mode === "wishlist") {
    if (filters.familyFilter === "hide_family") {
      tags.push({ key: "familyFilter", label: "Hide In Family" });
    } else if (filters.familyFilter === "only_family") {
      tags.push({ key: "familyFilter", label: "In Family Only" });
    }
  } else if (opts.includeFamilyGames) {
    tags.push({ key: "includeFamilyGames", label: "Show Family Games" });
  }
  if (filters.maxPrice > 0) {
    tags.push({ key: "maxPrice", label: formatShortPriceLimit(filters.maxPrice, country) });
  }
  if (filters.minMetacritic > 0) {
    tags.push({ key: "minMetacritic", label: `MC ${filters.minMetacritic}+` });
  }
  if (filters.minReviewPercent > 0) {
    tags.push({ key: "minReviewPercent", label: `Reviews ${filters.minReviewPercent}%+` });
  }
  if (filters.lengthFilter !== "any") {
    tags.push({ key: "lengthFilter", label: `Length ${LENGTH_TAG_LABELS[filters.lengthFilter]}` });
  }
  const releaseFilter = filters.releaseDateFilter ?? "any";
  if (releaseFilter !== "any") {
    tags.push({ key: "releaseDateFilter", label: RELEASE_DATE_TAG_LABELS[releaseFilter] });
  }

  return tags;
}

export function countActiveModalFilters(
  filters: WishlistFilters,
  opts: {
    mode: "wishlist" | "hot_deals";
    includeFamilyGames?: boolean;
  }
): number {
  return getActiveFilterTags(filters, opts).length;
}

/** Turn one filter off. With `value`, only that tag or feature goes and the others stay. */
export function clearSingleFilter(
  filters: WishlistFilters,
  key: ActiveFilterKey,
  value?: string | number
): WishlistFilters {
  switch (key) {
    case "includeTags": case "excludeTags": case "features": {
      const kept = value === undefined ? [] : (filters[key] as (string | number)[] | undefined ?? []).filter(item => item !== value);
      return { ...filters, [key]: kept.length ? kept : undefined };
    }
    case "releaseScope": case "minPrice": case "minDiscount":
    case "noDlc": case "noEarlyAccess": case "hasDemo": case "freeOnly":
      return { ...filters, [key]: undefined };
    case "onSaleOnly":
      return { ...filters, onSaleOnly: false };
    case "historicalLowOnly":
      return { ...filters, historicalLowOnly: false };
    case "endingSoon":
    case "deckVerifiedOnly":
    case "deckPlayableOnly":
    case "nearLowOnly":
    case "fullControllerOnly":
      return { ...filters, [key]: false };
    case "reviewCountFilter":
      return { ...filters, reviewCountFilter: "any" };
    case "collectionId":
      return { ...filters, collectionId: undefined };
    case "externalFilter":
      return { ...filters, externalFilter: "all" };
    case "familyFilter":
      return { ...filters, familyFilter: "all" };
    case "maxPrice":
      return { ...filters, maxPrice: 0 };
    case "minMetacritic":
      return { ...filters, minMetacritic: 0 };
    case "minReviewPercent":
      return { ...filters, minReviewPercent: 0 };
    case "lengthFilter":
      return { ...filters, lengthFilter: "any" };
    case "releaseDateFilter":
      return { ...filters, releaseDateFilter: "any" };
    default:
      return filters;
  }
}
