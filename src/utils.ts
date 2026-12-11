import type {
  CalendarSection,
  CollectionGameSortMode,
  CollectionKindFilter,
  CollectionSortMode,
  CollectionSummary,
  DealMetrics,
  ForYouSortMode,
  HltbData,
  HltbDisplayMode,
  LengthFilter,
  ReleaseDateFilter,
  SortMode,
  WishlistFilters,
  WishlistGame,
} from "./types";

const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  CAD: "CA$",
  AUD: "A$",
  GBP: "£",
  EUR: "€",
  JPY: "¥",
  BRL: "R$",
  PLN: "zł ",
};

const COUNTRY_TO_CURRENCY: Record<string, string> = {
  US: "USD",
  CA: "CAD",
  AU: "AUD",
  GB: "GBP",
  UK: "GBP",
  JP: "JPY",
  BR: "BRL",
  PL: "PLN",
  DE: "EUR",
  FR: "EUR",
  ES: "EUR",
  IT: "EUR",
  NL: "EUR",
  BE: "EUR",
  AT: "EUR",
  PT: "EUR",
  FI: "EUR",
  IE: "EUR",
  GR: "EUR",
  SK: "EUR",
  SI: "EUR",
  EE: "EUR",
  LV: "EUR",
  LT: "EUR",
  LU: "EUR",
  MT: "EUR",
  CY: "EUR",
  HR: "EUR",
};

export function formatShortPriceLimit(
  maxPrice: number,
  countryOrCurrency: string = "US"
): string {
  if (!maxPrice || maxPrice <= 0) {
    return "Any";
  }
  const code = (countryOrCurrency || "US").toUpperCase();
  const currency = CURRENCY_SYMBOLS[code] ? code : COUNTRY_TO_CURRENCY[code] || "USD";
  const sym = CURRENCY_SYMBOLS[currency] ?? "$";
  return `≤ ${sym}${maxPrice}`;
}

export function formatPriceFilterLabel(maxPrice: number, countryOrCurrency: string = "US"): string {
  if (!maxPrice || maxPrice <= 0) {
    return "Price: Any";
  }
  return `Price: ${formatShortPriceLimit(maxPrice, countryOrCurrency)}`;
}

export function formatPrice(
  cents: number | null | undefined,
  currency: string = "USD",
  formattedFallback?: string | null
): string {
  if (formattedFallback && formattedFallback.trim()) {
    return formattedFallback.trim();
  }
  if (cents === null || cents === undefined || Number.isNaN(cents)) {
    return "";
  }
  if (cents <= 0) {
    return "Free";
  }
  const upperCurr = (currency || "USD").toUpperCase();
  const sym = CURRENCY_SYMBOLS[upperCurr] ?? `${upperCurr} `;
  if (upperCurr === "JPY") {
    return `${sym}${Math.round(cents / 100)}`;
  }
  return `${sym}${(cents / 100).toFixed(2)}`;
}

export function formatHltbHours(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours <= 0) {
    return "";
  }
  if (hours < 1) {
    return `${Math.max(1, Math.round(hours * 60))}m`;
  }
  if (hours >= 100) {
    return `${Math.round(hours)}h`;
  }
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
}

export function formatHltbPill(
  hltb: HltbData | null | undefined,
  mode: HltbDisplayMode
): string | null {
  if (mode === "off" || !hltb || hltb.status !== "ok") {
    return null;
  }

  if (mode === "all") {
    const parts: string[] = [];
    const main = formatHltbHours(hltb.mainHours);
    const extra = formatHltbHours(hltb.mainExtraHours);
    const comp = formatHltbHours(hltb.completionistHours);
    if (main) parts.push(`Main ${main}`);
    if (extra) parts.push(`+Ex ${extra}`);
    if (comp) parts.push(`100% ${comp}`);
    return parts.length > 0 ? parts.join(" · ") : null;
  }

  let value: number | null = null;
  let prefix = "";
  if (mode === "main") {
    value = hltb.mainHours ?? hltb.mainExtraHours ?? hltb.allStylesHours;
  } else if (mode === "main_extra") {
    value = hltb.mainExtraHours ?? hltb.mainHours ?? hltb.allStylesHours;
    prefix = "+Ex ";
  } else if (mode === "completionist") {
    value = hltb.completionistHours ?? hltb.mainExtraHours ?? hltb.mainHours;
    prefix = "100% ";
  }

  const formatted = formatHltbHours(value);
  return formatted ? `${prefix}${formatted}` : null;
}

export function computeDealMetrics(game: WishlistGame): DealMetrics {
  const steamCents = game.priceCents;
  const itadCurrent = game.itad?.current ?? null;
  const itadLowest = game.itad?.lowest ?? null;

  const hasDistinctItadDeal = Boolean(
    itadCurrent &&
      itadCurrent.priceCents !== null &&
      itadCurrent.priceCents >= 0 &&
      itadCurrent.shopId !== 61
  );

  let bestPriceCents = steamCents;
  let bestShopName = "Steam";
  let bestPriceSource: "steam" | "itad" = "steam";
  let isCheaperElsewhere = false;

  if (
    itadCurrent &&
    itadCurrent.priceCents !== null &&
    itadCurrent.priceCents >= 0
  ) {
    if (bestPriceCents === null || itadCurrent.priceCents < bestPriceCents) {
      bestPriceCents = itadCurrent.priceCents;
      bestShopName = itadCurrent.shopName || "ITAD";
      if (itadCurrent.shopId !== 61) {
        bestPriceSource = "itad";
      }
      if (
        steamCents !== null &&
        itadCurrent.shopId !== 61 &&
        itadCurrent.priceCents + 10 < steamCents
      ) {
        isCheaperElsewhere = true;
      }
    }
  }

  const steamCut = Math.max(0, game.discountPct || 0);
  const itadCut = itadCurrent ? Math.max(0, itadCurrent.cut || 0) : 0;
  const bestDiscountPct = Math.max(steamCut, itadCut);
  const bestDiscountSource: "steam" | "itad" =
    hasDistinctItadDeal && itadCut > steamCut ? "itad" : "steam";
  const bestDiscountShopName =
    bestDiscountSource === "itad" ? itadCurrent?.shopName || "ITAD" : "Steam";

  const steamSavingsCents =
    game.originalPriceCents !== null &&
    steamCents !== null &&
    game.originalPriceCents > steamCents
      ? game.originalPriceCents - steamCents
      : 0;
  const itadRegularCents =
    itadCurrent?.regularCents ?? game.originalPriceCents ?? steamCents;
  const itadSavingsCents =
    itadCurrent &&
    itadCurrent.priceCents !== null &&
    itadRegularCents !== null &&
    itadRegularCents > itadCurrent.priceCents
      ? itadRegularCents - itadCurrent.priceCents
      : 0;
  const bestSavingsCents = Math.max(steamSavingsCents, itadSavingsCents);

  let isHistoricalLow = false;
  let isNearHistoricalLow = false;
  let ratioToLow: number | null = null;

  if (
    bestPriceCents !== null &&
    bestPriceCents > 0 &&
    itadLowest &&
    itadLowest.priceCents !== null &&
    itadLowest.priceCents > 0
  ) {
    ratioToLow = bestPriceCents / itadLowest.priceCents;
    if (bestPriceCents <= itadLowest.priceCents + 10) {
      isHistoricalLow = true;
    } else if (ratioToLow <= 1.15) {
      isNearHistoricalLow = true;
    }
  }

  return {
    bestPriceCents,
    bestShopName,
    bestPriceSource,
    bestDiscountPct,
    bestDiscountSource,
    bestDiscountShopName,
    bestSavingsCents,
    hasDistinctItadDeal,
    isCheaperElsewhere,
    isHistoricalLow,
    isNearHistoricalLow,
    ratioToLow,
  };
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

export function filterAndSortWishlist(
  games: WishlistGame[],
  filters: WishlistFilters,
  sortMode: SortMode,
  nowEpochSec = Date.now() / 1000
): WishlistGame[] {
  const query = filters.searchQuery.trim().toLowerCase();
  const maxCents = filters.maxPrice > 0 ? filters.maxPrice * 100 : 0;

  const filtered = games.filter((game) => {
    if (isUnreleasedGame(game, nowEpochSec)) {
      return false;
    }

    const deals = computeDealMetrics(game);

    if (query) {
      const haystack = `${game.name} ${game.developers.join(" ")} ${game.tags.join(" ")}`.toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }

    if (filters.onSaleOnly) {
      const itadCut = game.itad?.current?.cut ?? 0;
      if (game.discountPct <= 0 && itadCut <= 0) {
        return false;
      }
    }

    if (filters.historicalLowOnly) {
      if (!deals.isHistoricalLow && !deals.isNearHistoricalLow) {
        return false;
      }
    }

    if (filters.deckVerifiedOnly) {
      // 3 = Verified, 2 = Playable
      if (game.deckCategory < 2) {
        return false;
      }
    }

    if (maxCents > 0) {
      if (deals.bestPriceCents === null || deals.bestPriceCents > maxCents) {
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

    if (!matchesLengthFilter(game, filters.lengthFilter)) {
      return false;
    }

    if (!matchesReleaseDateFilter(game, filters.releaseDateFilter, nowEpochSec)) {
      return false;
    }

    const familyFilter = filters.familyFilter ?? "all";
    const inFamily = (game.familyCopies ?? 0) > 0;
    if (familyFilter === "hide_family" && inFamily) {
      return false;
    }
    if (familyFilter === "only_family" && !inFamily) {
      return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (sortMode === "discount") {
      const discA = Math.max(a.discountPct, a.itad?.current?.cut ?? 0);
      const discB = Math.max(b.discountPct, b.itad?.current?.cut ?? 0);
      if (discB !== discA) return discB - discA;
      return a.wishlistOrder - b.wishlistOrder;
    }

    if (sortMode === "savings") {
      const dA = computeDealMetrics(a);
      const dB = computeDealMetrics(b);
      if (dB.bestSavingsCents !== dA.bestSavingsCents) {
        return dB.bestSavingsCents - dA.bestSavingsCents;
      }
      if (dB.bestDiscountPct !== dA.bestDiscountPct) {
        return dB.bestDiscountPct - dA.bestDiscountPct;
      }
      return a.wishlistOrder - b.wishlistOrder;
    }

    if (sortMode === "price_asc") {
      const pA = computeDealMetrics(a).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      const pB = computeDealMetrics(b).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      if (pA !== pB) return pA - pB;
      return a.wishlistOrder - b.wishlistOrder;
    }

    if (sortMode === "deal_score") {
      const dA = computeDealMetrics(a);
      const dB = computeDealMetrics(b);
      const rank = (d: DealMetrics, g: WishlistGame): number => {
        if (d.isHistoricalLow) return 0;
        if (d.isNearHistoricalLow) return 1;
        if (Math.max(g.discountPct, g.itad?.current?.cut ?? 0) > 0) return 2;
        return 3;
      };
      const rA = rank(dA, a);
      const rB = rank(dB, b);
      if (rA !== rB) return rA - rB;
      const ratioA = dA.ratioToLow ?? 99;
      const ratioB = dB.ratioToLow ?? 99;
      if (ratioA !== ratioB) return ratioA - ratioB;
      return b.discountPct - a.discountPct;
    }

    if (sortMode === "reviews") {
      const sA = a.reviewPercent ?? -1;
      const sB = b.reviewPercent ?? -1;
      if (sB !== sA) return sB - sA;
      return b.reviewCount - a.reviewCount;
    }

    if (sortMode === "metacritic") {
      const mA = a.metacriticScore ?? -1;
      const mB = b.metacriticScore ?? -1;
      if (mB !== mA) return mB - mA;
      const rA = a.reviewPercent ?? -1;
      const rB = b.reviewPercent ?? -1;
      if (rB !== rA) return rB - rA;
      return a.wishlistOrder - b.wishlistOrder;
    }

    if (sortMode === "hltb_asc") {
      const hA = getPrimaryHltbHours(a) ?? Number.MAX_SAFE_INTEGER;
      const hB = getPrimaryHltbHours(b) ?? Number.MAX_SAFE_INTEGER;
      if (hA !== hB) return hA - hB;
      return a.wishlistOrder - b.wishlistOrder;
    }

    if (sortMode === "date_added") {
      if (b.dateAdded !== a.dateAdded) return b.dateAdded - a.dateAdded;
      return a.wishlistOrder - b.wishlistOrder;
    }

    if (sortMode === "release_date") {
      const rA = a.releaseDate ?? 0;
      const rB = b.releaseDate ?? 0;
      if (rB !== rA) return rB - rA;
      return a.wishlistOrder - b.wishlistOrder;
    }

    if (sortMode === "release_date_asc") {
      const rA = a.releaseDate && a.releaseDate > 0 ? a.releaseDate : Number.MAX_SAFE_INTEGER;
      const rB = b.releaseDate && b.releaseDate > 0 ? b.releaseDate : Number.MAX_SAFE_INTEGER;
      if (rA !== rB) return rA - rB;
      return a.wishlistOrder - b.wishlistOrder;
    }

    // Default: "priority" (wishlist priority > 0 first, then original wishlist order)
    const prioA = a.priority > 0 ? a.priority : Number.MAX_SAFE_INTEGER;
    const prioB = b.priority > 0 ? b.priority : Number.MAX_SAFE_INTEGER;
    if (prioA !== prioB) return prioA - prioB;
    return a.wishlistOrder - b.wishlistOrder;
  });

  return sorted;
}

export function filterHotDeals(
  games: WishlistGame[],
  filters: WishlistFilters,
  nowEpochSec = Date.now() / 1000
): WishlistGame[] {
  const query = filters.searchQuery.trim().toLowerCase();
  const maxCents = filters.maxPrice > 0 ? filters.maxPrice * 100 : 0;

  return games.filter((game) => {
    const deals = computeDealMetrics(game);

    if (query) {
      const haystack = `${game.name} ${game.developers.join(" ")} ${game.tags.join(" ")} ${game.recommendationReason || ""}`.toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }

    if (filters.onSaleOnly) {
      if (deals.bestDiscountPct <= 0) {
        return false;
      }
    }

    if (filters.historicalLowOnly) {
      if (!deals.isHistoricalLow && !deals.isNearHistoricalLow) {
        return false;
      }
    }

    if (filters.deckVerifiedOnly) {
      if (game.deckCategory < 2) {
        return false;
      }
    }

    if (maxCents > 0) {
      if (deals.bestPriceCents === null || deals.bestPriceCents > maxCents) {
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

    if (!matchesLengthFilter(game, filters.lengthFilter)) {
      return false;
    }

    if (!matchesReleaseDateFilter(game, filters.releaseDateFilter, nowEpochSec)) {
      return false;
    }

    const familyFilter = filters.familyFilter ?? "all";
    const inFamily = (game.familyCopies ?? 0) > 0;
    if (familyFilter === "hide_family" && inFamily) {
      return false;
    }
    if (familyFilter === "only_family" && !inFamily) {
      return false;
    }

    return true;
  });
}

export function summarizeWishlist(games: WishlistGame[]): {
  total: number;
  onSaleCount: number;
  historicalLowCount: number;
  verifiedCount: number;
  inFamilyCount: number;
} {
  let onSaleCount = 0;
  let historicalLowCount = 0;
  let verifiedCount = 0;
  let inFamilyCount = 0;

  for (const game of games) {
    if (game.discountPct > 0 || (game.itad?.current?.cut ?? 0) > 0) {
      onSaleCount += 1;
    }
    if (computeDealMetrics(game).isHistoricalLow) {
      historicalLowCount += 1;
    }
    if (game.deckCategory >= 2) {
      verifiedCount += 1;
    }
    if ((game.familyCopies ?? 0) > 0) {
      inFamilyCount += 1;
    }
  }

  return {
    total: games.length,
    onSaleCount,
    historicalLowCount,
    verifiedCount,
    inFamilyCount,
  };
}

const STEAM_ID64_BASE = BigInt("76561197960265728");

export function steamId64ToAccountId(steamId64: string): number {
  const trimmed = String(steamId64 || "").trim();
  if (!/^\d{17}$/.test(trimmed)) return 0;
  try {
    const diff = BigInt(trimmed) - STEAM_ID64_BASE;
    if (diff > BigInt(0) && diff <= BigInt(0xffffffff)) {
      return Number(diff);
    }
  } catch {
    // Ignore BigInt parse errors
  }
  return 0;
}

export function formatFamilyBadgeLabel(copies: number): string {
  if (!Number.isFinite(copies) || copies <= 0) return "";
  return copies > 1 ? `In Family (${copies})` : "In Family";
}

export function chunkIntoRows<T>(items: T[], columns: number): T[][] {
  const safeCols = Math.max(1, Math.floor(columns));
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += safeCols) {
    rows.push(items.slice(i, i + safeCols));
  }
  return rows;
}

export function computeLoadMoreScrollTop(
  savedScrollTop: number,
  viewportHeight: number,
  cardTop: number,
  cardBottom: number,
  padding = 24
): number {
  const safeSaved = Math.max(0, Number.isFinite(savedScrollTop) ? savedScrollTop : 0);
  if (
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0 ||
    !Number.isFinite(cardTop) ||
    !Number.isFinite(cardBottom)
  ) {
    return safeSaved;
  }

  const desiredBottomScroll = cardBottom + padding - viewportHeight;
  const maxAllowedScroll = Math.max(0, cardTop - padding);
  if (desiredBottomScroll <= safeSaved) {
    return safeSaved;
  }
  return Math.max(safeSaved, Math.min(maxAllowedScroll, desiredBottomScroll));
}

export interface SteamUserInterestState {
  owned: boolean;
  wishlist: boolean;
  ignored: boolean;
  temporarilyOwned: boolean;
}

/**
 * Encode a Protobuf message containing a single `optional uint32 appid = 1;` field.
 * Matches CWishlist_AddToWishlist_Request and CStore_GetUserGameInterestState_Request.
 */
export function encodeSteamAppIdProtobuf(appId: number): Uint8Array {
  const safeId = Math.max(0, Math.floor(appId)) >>> 0;
  const bytes: number[] = [0x08]; // field 1, wire type 0 (varint)
  let value = safeId;
  while (value >= 0x80) {
    bytes.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  bytes.push(value);
  return new Uint8Array(bytes);
}

/**
 * Decode owned/wishlist/ignored booleans from a serialized
 * CStore_GetUserGameInterestState_Response protobuf payload.
 */
export function decodeSteamInterestStateProtobuf(bytes: Uint8Array): SteamUserInterestState {
  const result: SteamUserInterestState = {
    owned: false,
    wishlist: false,
    ignored: false,
    temporarilyOwned: false,
  };
  if (!bytes || bytes.length === 0) {
    return result;
  }

  let offset = 0;
  const readVarint = (): { value: number; ok: boolean } => {
    let value = 0;
    let shift = 0;
    while (offset < bytes.length) {
      const b = bytes[offset++];
      if (shift < 35) {
        value += (b & 0x7f) * Math.pow(2, shift);
      }
      if ((b & 0x80) === 0) {
        return { value, ok: true };
      }
      shift += 7;
      if (shift > 70) {
        return { value: 0, ok: false };
      }
    }
    return { value: 0, ok: false };
  };

  while (offset < bytes.length) {
    const tag = readVarint();
    if (!tag.ok || tag.value <= 0) break;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;

    if (wireType === 0) {
      const val = readVarint();
      if (!val.ok) break;
      if (fieldNumber === 1) result.owned = val.value !== 0;
      else if (fieldNumber === 2) result.wishlist = val.value !== 0;
      else if (fieldNumber === 3) result.ignored = val.value !== 0;
      else if (fieldNumber === 9) result.temporarilyOwned = val.value !== 0;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 2) {
      const len = readVarint();
      if (!len.ok) break;
      offset += len.value;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      break;
    }
  }

  return result;
}

export function getDeckCompatInfo(category: number): {
  label: string;
  shortLabel: string;
  color: string;
} {
  if (category === 3) {
    return { label: "Deck Verified", shortLabel: "Verified", color: "#59bf40" };
  }
  if (category === 2) {
    return { label: "Deck Playable", shortLabel: "Playable", color: "#f0b429" };
  }
  if (category === 1) {
    return { label: "Unsupported", shortLabel: "Unsupported", color: "#b34747" };
  }
  return { label: "Deck Unknown", shortLabel: "Unknown", color: "#76808c" };
}

export function getReviewColor(percent: number | null): string {
  if (percent === null || percent === undefined) {
    return "#8b929a";
  }
  if (percent >= 70) {
    return "#66c0f4";
  }
  if (percent >= 40) {
    return "#d9a648";
  }
  return "#c95b4c";
}

export function getMetacriticColor(score: number | null | undefined): string {
  if (score === null || score === undefined) {
    return "#76808c";
  }
  if (score >= 75) {
    return "#66cc33";
  }
  if (score >= 50) {
    return "#ffcc33";
  }
  return "#ff4d4d";
}

export function computePriceRangeMetrics(
  currentCents: number | null | undefined,
  lowCents: number | null | undefined,
  regularCents: number | null | undefined
): {
  lowCents: number;
  currentCents: number;
  regularCents: number;
  currentPct: number;
} | null {
  if (
    typeof currentCents !== "number" ||
    typeof lowCents !== "number" ||
    typeof regularCents !== "number" ||
    !Number.isFinite(currentCents) ||
    !Number.isFinite(lowCents) ||
    !Number.isFinite(regularCents) ||
    regularCents <= 0 ||
    regularCents <= lowCents ||
    lowCents < 0 ||
    currentCents < 0
  ) {
    return null;
  }

  const span = regularCents - lowCents;
  const rawPct = ((currentCents - lowCents) / span) * 100;
  const currentPct = Math.max(0, Math.min(100, Math.round(rawPct)));

  return {
    lowCents,
    currentCents,
    regularCents,
    currentPct,
  };
}

export function formatReviewCount(count: number): string {
  if (!count || count <= 0) return "";
  if (count >= 1000) {
    return `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k`;
  }
  return String(count);
}

const UTC_SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const UTC_FULL_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function formatCalendarDate(
  epochSec: number | null | undefined,
  releaseText?: string | null
): string {
  if (typeof epochSec === "number" && Number.isFinite(epochSec) && epochSec > 0) {
    const dt = new Date(epochSec * 1000);
    if (!Number.isNaN(dt.getTime())) {
      const m = UTC_SHORT_MONTHS[dt.getUTCMonth()];
      const d = dt.getUTCDate();
      const y = dt.getUTCFullYear();
      return `${m} ${d}, ${y}`;
    }
  }
  if (releaseText && releaseText.trim()) {
    return releaseText.trim();
  }
  return "TBA";
}

export function formatReleaseDateShort(
  epochSec: number | null | undefined,
  releaseText?: string | null
): string | null {
  if (typeof epochSec === "number" && Number.isFinite(epochSec) && epochSec > 0) {
    const dt = new Date(epochSec * 1000);
    if (!Number.isNaN(dt.getTime())) {
      const m = UTC_SHORT_MONTHS[dt.getUTCMonth()];
      const y = dt.getUTCFullYear();
      return `${m} ${y}`;
    }
  }
  if (releaseText && releaseText.trim()) {
    return releaseText.trim();
  }
  return null;
}

export function formatRelativeReleaseAge(
  epochSec: number | null | undefined,
  nowEpochSec = Date.now() / 1000
): string | null {
  if (typeof epochSec !== "number" || !Number.isFinite(epochSec) || epochSec <= 0) {
    return null;
  }
  const ageSec = nowEpochSec - epochSec;
  if (ageSec < 0) {
    return null;
  }
  const days = Math.floor(ageSec / 86400);
  if (days <= 0) return "Released today";
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

export function getRecentWishlistReleases(
  games: WishlistGame[],
  nowEpochSec?: number,
  windowDays = 30
): WishlistGame[] {
  const now =
    typeof nowEpochSec === "number" && Number.isFinite(nowEpochSec)
      ? nowEpochSec
      : Date.now() / 1000;
  const cutoff = now - Math.max(1, windowDays) * 86400;

  return games
    .filter((game) => {
      if (isUnreleasedGame(game, now)) {
        return false;
      }
      const rd = game.releaseDate;
      return typeof rd === "number" && Number.isFinite(rd) && rd > 0 && rd >= cutoff && rd <= now;
    })
    .sort((a, b) => (b.releaseDate ?? 0) - (a.releaseDate ?? 0) || a.name.localeCompare(b.name));
}

export function filterAndSortCollections(
  collections: CollectionSummary[],
  opts: {
    kindFilter: CollectionKindFilter;
    sortMode: CollectionSortMode;
    searchQuery?: string;
    onlyWithMissing?: boolean;
  }
): CollectionSummary[] {
  const query = (opts.searchQuery || "").trim().toLowerCase();
  const filtered = collections.filter((col) => {
    if (col.catalogLoaded && (col.totalKnownCount ?? col.ownedCount) < 2) {
      return false;
    }
    if (opts.kindFilter !== "all" && col.kind !== opts.kindFilter) {
      return false;
    }
    if (query && !col.name.toLowerCase().includes(query)) {
      return false;
    }
    if (opts.onlyWithMissing && col.catalogLoaded && (col.missingCount ?? 0) <= 0) {
      return false;
    }
    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (opts.sortMode === "discount_desc") {
      const dA = a.bestDiscountPct ?? -1;
      const dB = b.bestDiscountPct ?? -1;
      if (dB !== dA) return dB - dA;
      const mA = a.missingCount ?? -1;
      const mB = b.missingCount ?? -1;
      if (mB !== mA) return mB - mA;
      if (b.ownedCount !== a.ownedCount) return b.ownedCount - a.ownedCount;
      return a.name.localeCompare(b.name);
    }
    if (opts.sortMode === "missing_desc") {
      const mA = a.missingCount ?? -1;
      const mB = b.missingCount ?? -1;
      if (mB !== mA) return mB - mA;
      if (b.ownedCount !== a.ownedCount) return b.ownedCount - a.ownedCount;
      return a.name.localeCompare(b.name);
    }
    if (opts.sortMode === "name_asc") {
      return a.name.localeCompare(b.name);
    }
    // Default: "owned_desc"
    if (b.ownedCount !== a.ownedCount) return b.ownedCount - a.ownedCount;
    const mA = a.missingCount ?? -1;
    const mB = b.missingCount ?? -1;
    if (mB !== mA) return mB - mA;
    return a.name.localeCompare(b.name);
  });

  return sorted;
}

export function sortCollectionGames(
  games: WishlistGame[],
  sortMode: CollectionGameSortMode
): WishlistGame[] {
  const sorted = [...games];
  sorted.sort((a, b) => {
    if (sortMode === "discount") {
      const dA = computeDealMetrics(a).bestDiscountPct;
      const dB = computeDealMetrics(b).bestDiscountPct;
      if (dB !== dA) return dB - dA;
      const rA = a.reviewPercent ?? -1;
      const rB = b.reviewPercent ?? -1;
      if (rB !== rA) return rB - rA;
      return a.name.localeCompare(b.name);
    }
    if (sortMode === "price_asc") {
      const pA = computeDealMetrics(a).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      const pB = computeDealMetrics(b).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      if (pA !== pB) return pA - pB;
      return a.name.localeCompare(b.name);
    }
    if (sortMode === "reviews") {
      const rA = a.reviewPercent ?? -1;
      const rB = b.reviewPercent ?? -1;
      if (rB !== rA) return rB - rA;
      if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
      return a.name.localeCompare(b.name);
    }
    if (sortMode === "release_date") {
      const rdA = a.releaseDate ?? 0;
      const rdB = b.releaseDate ?? 0;
      if (rdB !== rdA) return rdB - rdA;
      return a.name.localeCompare(b.name);
    }
    return a.name.localeCompare(b.name);
  });
  return sorted;
}

export function partitionCollectionGames(
  unownedGames: WishlistGame[],
  ownedGames: WishlistGame[] = []
): {
  notOwned: WishlistGame[];
  inFamily: WishlistGame[];
  owned: WishlistGame[];
} {
  const notOwned: WishlistGame[] = [];
  const inFamily: WishlistGame[] = [];
  const ownedSeen = new Set<number>();
  const owned: WishlistGame[] = [];

  for (const game of ownedGames) {
    if (!ownedSeen.has(game.appId)) {
      ownedSeen.add(game.appId);
      owned.push(game);
    }
  }

  for (const game of unownedGames) {
    if (ownedSeen.has(game.appId)) continue;
    if ((game.familyCopies ?? 0) > 0) {
      inFamily.push(game);
    } else {
      notOwned.push(game);
    }
  }

  return { notOwned, inFamily, owned };
}

export function groupWishlistCalendar(
  games: WishlistGame[],
  nowEpochSec?: number
): CalendarSection[] {
  const now =
    typeof nowEpochSec === "number" && Number.isFinite(nowEpochSec)
      ? nowEpochSec
      : Date.now() / 1000;

  const monthMap = new Map<string, { title: string; items: WishlistGame[] }>();
  const tba: WishlistGame[] = [];

  for (const game of games) {
    if (!isUnreleasedGame(game, now)) {
      continue;
    }
    const rd = game.releaseDate;
    const hasDate = typeof rd === "number" && Number.isFinite(rd) && rd > 0;

    if (hasDate && rd > now) {
      const dt = new Date(rd * 1000);
      const year = dt.getUTCFullYear();
      const monthIdx = dt.getUTCMonth();
      const key = `${year}-${String(monthIdx + 1).padStart(2, "0")}`;
      const existing = monthMap.get(key);
      if (existing) {
        existing.items.push(game);
      } else {
        monthMap.set(key, {
          title: `${UTC_FULL_MONTHS[monthIdx]} ${year}`,
          items: [game],
        });
      }
    } else {
      tba.push(game);
    }
  }

  const sections: CalendarSection[] = [];

  const sortedMonthKeys = Array.from(monthMap.keys()).sort();
  for (const key of sortedMonthKeys) {
    const bucket = monthMap.get(key)!;
    bucket.items.sort(
      (a, b) => (a.releaseDate ?? 0) - (b.releaseDate ?? 0) || a.name.localeCompare(b.name)
    );
    sections.push({
      key,
      title: bucket.title,
      kind: "month",
      items: bucket.items,
    });
  }

  if (tba.length > 0) {
    tba.sort((a, b) => {
      const prioA = a.priority > 0 ? a.priority : Number.MAX_SAFE_INTEGER;
      const prioB = b.priority > 0 ? b.priority : Number.MAX_SAFE_INTEGER;
      if (prioA !== prioB) return prioA - prioB;
      return a.wishlistOrder - b.wishlistOrder;
    });
    sections.push({
      key: "tba",
      title: "Coming Soon / TBA",
      kind: "tba",
      items: tba,
    });
  }

  return sections;
}

export type ActiveFilterKey =
  | "onSaleOnly"
  | "historicalLowOnly"
  | "deckVerifiedOnly"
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

export function filterAndSortForYou(
  games: WishlistGame[],
  filters: WishlistFilters,
  sortMode: ForYouSortMode,
  nowEpochSec = Date.now() / 1000
): WishlistGame[] {
  const filtered = filterHotDeals(games, filters, nowEpochSec);
  const sorted = [...filtered];
  sorted.sort((a, b) => {
    if (sortMode === "on_sale") {
      const dA = computeDealMetrics(a).bestDiscountPct;
      const dB = computeDealMetrics(b).bestDiscountPct;
      const saleA = dA > 0 ? 1 : 0;
      const saleB = dB > 0 ? 1 : 0;
      if (saleB !== saleA) return saleB - saleA;
      const sA = a.recommendationScore ?? 0;
      const sB = b.recommendationScore ?? 0;
      if (sB !== sA) return sB - sA;
      return dB - dA;
    }
    if (sortMode === "discount") {
      const dA = computeDealMetrics(a).bestDiscountPct;
      const dB = computeDealMetrics(b).bestDiscountPct;
      if (dB !== dA) return dB - dA;
      return (b.recommendationScore ?? 0) - (a.recommendationScore ?? 0);
    }
    if (sortMode === "reviews") {
      const rA = a.reviewPercent ?? -1;
      const rB = b.reviewPercent ?? -1;
      if (rB !== rA) return rB - rA;
      if (b.reviewCount !== a.reviewCount) return b.reviewCount - a.reviewCount;
      return (b.recommendationScore ?? 0) - (a.recommendationScore ?? 0);
    }
    if (sortMode === "price_asc") {
      const pA = computeDealMetrics(a).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      const pB = computeDealMetrics(b).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      if (pA !== pB) return pA - pB;
      return (b.recommendationScore ?? 0) - (a.recommendationScore ?? 0);
    }
    // Default: "best_match"
    const sA = a.recommendationScore ?? 0;
    const sB = b.recommendationScore ?? 0;
    if (sB !== sA) return sB - sA;
    return a.wishlistOrder - b.wishlistOrder;
  });
  return sorted;
}

export function getActiveFilterTags(
  filters: WishlistFilters,
  opts: {
    mode: "wishlist" | "hot_deals" | "for_you";
    country?: string;
    includeFamilyGames?: boolean;
  }
): ActiveFilterTag[] {
  const tags: ActiveFilterTag[] = [];
  const country = opts.country || "US";

  if ((opts.mode === "wishlist" || opts.mode === "for_you") && filters.onSaleOnly) {
    tags.push({ key: "onSaleOnly", label: "On Sale" });
  }
  if (filters.historicalLowOnly) {
    tags.push({ key: "historicalLowOnly", label: "★ Historical Low" });
  }
  if (filters.deckVerifiedOnly) {
    tags.push({ key: "deckVerifiedOnly", label: "Deck Verified+" });
  }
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
    mode: "wishlist" | "hot_deals" | "for_you";
    includeFamilyGames?: boolean;
  }
): number {
  return getActiveFilterTags(filters, opts).length;
}

export function clearSingleFilter(
  filters: WishlistFilters,
  key: ActiveFilterKey
): WishlistFilters {
  switch (key) {
    case "onSaleOnly":
      return { ...filters, onSaleOnly: false };
    case "historicalLowOnly":
      return { ...filters, historicalLowOnly: false };
    case "deckVerifiedOnly":
      return { ...filters, deckVerifiedOnly: false };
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
