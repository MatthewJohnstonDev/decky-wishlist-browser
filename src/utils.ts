import type { Quote } from "./alerts";
import type {
  CalendarSection,
  DealMetrics,
  GameDealsResponse,
  ItadPriceSummary,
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
  const code = (currency || "USD").toUpperCase();
  const upperCurr = COUNTRY_TO_CURRENCY[code] || code;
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

const dealMetricsCache = new WeakMap<Quote, { from: number; until: number; value: DealMetrics }>();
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

function isSteam(offer: ItadPriceSummary) {
  return offer.shopId === 61 || offer.shopName.trim().toLowerCase() === "steam";
}

function activeOffers(game: WishlistGame, response: GameDealsResponse | null, now: number) {
  const region = COUNTRY_TO_CURRENCY[game.country] || game.itad?.current?.currency;
  const live = response?.itadConfigured && !response.itadError;
  return (live ? response.deals ?? [] : [game.itad?.current])
    .filter((o): o is ItadPriceSummary => !!o && o.priceCents != null && o.priceCents >= 0 &&
      (!region || region === o.currency) && (offerExpiry(o.expiry) ?? Infinity) > now)
    .sort((a, b) => a.priceCents! - b.priceCents!);
}

// Reconcile the refreshed offers with the Steam listing, keeping Steam on ties.
export function detailPrices(game: WishlistGame, response: GameDealsResponse | null, now: number,
  offers = activeOffers(game, response, now)) {
  const steam = offers.find(isSteam);
  const other = offers.find(o => !isSteam(o)) ?? null;
  const steamPrice = steam?.priceCents ?? game.priceCents;
  const useSteam = steam && !game.isFree;
  const prior = game.itad?.current;
  const priorEnd = prior?.shopId === 61 && prior.priceCents === game.priceCents
    ? offerExpiry(prior.expiry) : null;
  const snapshot: WishlistGame = {
    ...game,
    discountEndDate: game.discountEndDate || priorEnd,
    ...(useSteam ? {
      priceCents: steamPrice,
      originalPriceCents: steam.regularCents,
      formattedPrice: formatPrice(steamPrice, steam.currency),
      formattedOriginalPrice: formatPrice(steam.regularCents, steam.currency),
      discountPct: steam.cut,
      discountEndDate: offerExpiry(steam.expiry) ??
        (steamPrice === game.priceCents ? game.discountEndDate : null),
    } : {}),
    itad: {
      itadId: response?.itadId ?? game.itadId,
      itadUrl: response?.itadUrl ?? game.itad?.itadUrl ?? null,
      lowest: game.itad?.lowest ?? null,
      bundledCount: game.itad?.bundledCount ?? 0,
      current: other ?? steam ?? null,
    },
  };
  return snapshot;
}

export interface StoreOffer {
  shop: string;
  steam: boolean;
  price: number;
  regular: number | null;
  cut: number;
  expiry: number | null;
  platform: string;
  voucher: string | null;
  url: string | null;
}

export function detailOffers(game: WishlistGame, response: GameDealsResponse | null, now: number) {
  const offers = activeOffers(game, response, now);
  const snapshot = detailPrices(game, response, now, offers);
  const metrics = computeDealMetrics(snapshot, now);
  const rows: StoreOffer[] = [];
  if (metrics.steamCents != null) {
    rows.push({ shop: "Steam", steam: true, price: metrics.steamCents, regular: snapshot.originalPriceCents,
      cut: snapshot.discountPct, expiry: snapshot.discountPct ? snapshot.discountEndDate : null,
      platform: "Steam", voucher: null, url: null });
  }
  for (const offer of offers) {
    if (isSteam(offer)) continue;
    rows.push({
      shop: offer.shopName, steam: false, price: offer.priceCents!, regular: offer.regularCents,
      cut: offer.cut, expiry: offer.cut ? offerExpiry(offer.expiry) : null,
      platform: offer.drm?.map(d => d === "Steam" ? "Steam key" : d).join(" · ") || "DRM unspecified",
      voucher: offer.voucher, url: offer.url && /^https?:\/\//i.test(offer.url) ? offer.url : null,
    });
  }
  rows.sort((a, b) => a.price - b.price);
  return { rows, snapshot, metrics };
}

export function rangePosition(low: number | undefined, current: number, regular: number | null) {
  if (low == null || regular == null || regular <= low || current > regular) return null;
  return 100 * Math.max(0, current - low) / (regular - low);
}

export function offerExpiry(value?: string | null): number | null {
  const seconds = value ? Date.parse(value) / 1000 : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export function countdown(end: number | null, now: number): string {
  if (!end || end <= now) return "";
  const minutes = Math.ceil((end - now) / 60);
  if (minutes < 60) return `Ends in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours >= 24 ? `Ends in ${Math.floor(hours / 24)}d ${hours % 24}h`
    : `Ends in ${hours}h ${minutes % 60}m`;
}

export function computeDealMetrics(game: Quote, now = Date.now() / 1000): DealMetrics {
  const cached = dealMetricsCache.get(game);
  if (cached && now >= cached.from && now < cached.until) return cached.value;

  const current = game.itad?.current;
  const externalEnd = offerExpiry(current?.expiry);
  const steamEnd = game.discountPct > 0 && game.discountEndDate && game.discountEndDate > 0 ? game.discountEndDate :
    current?.shopId === 61 && current.priceCents === game.priceCents && game.discountPct > 0 ? externalEnd : null;
  const steamCents = steamEnd && steamEnd <= now ? null : game.isFree ? 0 : game.priceCents;
  const regional = COUNTRY_TO_CURRENCY[game.country];
  const itadCurrent = current && (!externalEnd || externalEnd > now) &&
    !(current.shopId === 61 && steamEnd && steamEnd <= now && !externalEnd) &&
    (!regional || !current.currency || current.currency === regional) ? current : null;
  const itadLowest = game.itad?.lowest ?? null;

  const hasDistinctItadDeal = Boolean(
    itadCurrent &&
      itadCurrent.priceCents !== null &&
      itadCurrent.priceCents >= 0 &&
      itadCurrent.shopId !== 61
  );

  // Keep prices, badges, filters and sort order tied to a single offer.
  // Prefer Steam on ties. Use ITAD's Steam listing if Steam has no local price.
  const offer = itadCurrent && itadCurrent.priceCents !== null && itadCurrent.priceCents >= 0 &&
    (steamCents === null || (hasDistinctItadDeal && itadCurrent.priceCents < steamCents))
    ? itadCurrent : null;
  const bestPriceCents = offer ? offer.priceCents : steamCents;
  const bestPriceSource = offer && hasDistinctItadDeal ? "itad" : "steam";
  const bestShopName = bestPriceSource === "steam" ? "Steam" : offer?.shopName || "ITAD";
  const isCheaperElsewhere = bestPriceSource === "itad" && steamCents !== null &&
    bestPriceCents !== null && bestPriceCents + 10 < steamCents;
  const bestDiscountPct = bestPriceCents === null ? 0 : Math.max(0, (offer ? offer.cut : game.discountPct) || 0);
  const currency = offer?.currency || regional || itadCurrent?.currency || itadLowest?.currency || game.country;
  const expiry = bestDiscountPct > 0 ? (offer ? externalEnd : steamEnd) : null;
  const regular = offer ? offer.regularCents : game.originalPriceCents;
  const bestSavingsCents = regular != null && bestPriceCents != null
    ? Math.max(0, regular - bestPriceCents) : 0;

  let isHistoricalLow = false;
  let isNearHistoricalLow = false;
  let ratioToLow: number | null = null;

  if (
    bestPriceCents !== null &&
    bestPriceCents > 0 &&
    itadLowest && (!itadLowest.currency || currency === itadLowest.currency) &&
    itadLowest.priceCents !== null &&
    itadLowest.priceCents > 0
  ) {
    ratioToLow = bestPriceCents / itadLowest.priceCents;
    if (bestPriceCents <= itadLowest.priceCents) {
      isHistoricalLow = true;
    } else if (bestPriceCents * 100 <= itadLowest.priceCents * 115) {
      isNearHistoricalLow = true;
    }
  }

  const result: DealMetrics = {
    steamCents, currency, expiry,
    bestPriceCents,
    bestShopName,
    bestPriceSource,
    bestDiscountPct,
    bestDiscountSource: bestPriceSource,
    bestDiscountShopName: bestShopName,
    offer,
    bestSavingsCents,
    hasDistinctItadDeal,
    isCheaperElsewhere,
    isHistoricalLow,
    isNearHistoricalLow,
    ratioToLow,
  };
  const until = Math.min(steamEnd && steamEnd > now ? steamEnd : Infinity,
    externalEnd && externalEnd > now ? externalEnd : Infinity);
  const from = Math.max(steamEnd && steamEnd <= now ? steamEnd : 0,
    externalEnd && externalEnd <= now ? externalEnd : 0);
  dealMetricsCache.set(game, { from, until, value: result });
  return result;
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
  if ((filters.deckVerifiedOnly || filters.deckPlayableOnly) &&
      !(filters.deckVerifiedOnly && game.deckCategory === 3) &&
      !(filters.deckPlayableOnly && game.deckCategory === 2)) return false;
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
  return games.sort((a, b) =>
    (computeDealMetrics(a, now).expiry ?? Infinity) - (computeDealMetrics(b, now).expiry ?? Infinity));
}

// Use only overview data so sorting never triggers per-game history requests.
export function bestBuyScore(game: WishlistGame, now: number): number {
  const deal = computeDealMetrics(game, now);
  if (deal.bestPriceCents === null) return -1;
  const proximity = deal.ratioToLow === null ? 0 : Math.max(0, 1 - (deal.ratioToLow - 1) * 2);
  const price = 30 * Math.min(1, proximity) + 15 * Math.min(1, deal.bestDiscountPct / 100);
  const priority = game.priority > 0 ? 20 / (1 + (game.priority - 1) / 20) : 0;
  const count = game.reviewCount || 0;
  const reviews = 20 * ((game.reviewPercent ?? 0) / 100) * count / (count + 100);
  const deck = game.deckCategory === 3 ? 10 : game.deckCategory === 2 ? 5 : 0;
  const urgency = deal.expiry && deal.expiry - now <= 86400 ? 5 : 0;
  return Math.max(0, price + priority + reviews + deck + urgency - (game.familyCopies ? 20 : 0));
}

export function countMatchingWishlist(
  games: WishlistGame[],
  filters: WishlistFilters,
  nowEpochSec = Date.now() / 1000
): number {
  const query = filters.searchQuery.trim().toLowerCase();
  const maxCents = filters.maxPrice > 0 ? filters.maxPrice * 100 : 0;
  let count = 0;
  for (let i = 0; i < games.length; i += 1) {
    const game = games[i];
    if (
      !isUnreleasedGame(game, nowEpochSec) &&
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
  const maxCents = filters.maxPrice > 0 ? filters.maxPrice * 100 : 0;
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
  const maxCents = filters.maxPrice > 0 ? filters.maxPrice * 100 : 0;

  const sorted: WishlistGame[] = [];
  for (let i = 0; i < games.length; i += 1) {
    const game = games[i];
    if (
      !isUnreleasedGame(game, nowEpochSec) &&
      matchesCommonFilters(game, filters, query, maxCents, nowEpochSec, true)
    ) {
      sorted.push(game);
    }
  }

  if (sortMode === "ending_soon") {
    sortEndingSoon(sorted, nowEpochSec);
  } else if (sortMode === "best_buys") {
    const scores = new Map(sorted.map(game => [game, bestBuyScore(game, nowEpochSec)]));
    sorted.sort((a, b) => scores.get(b)! - scores.get(a)! || a.wishlistOrder - b.wishlistOrder);
  } else if (sortMode === "discount") {
    sorted.sort((a, b) => {
      const discA = computeDealMetrics(a, nowEpochSec).bestDiscountPct;
      const discB = computeDealMetrics(b, nowEpochSec).bestDiscountPct;
      return discB !== discA ? discB - discA : a.wishlistOrder - b.wishlistOrder;
    });
  } else if (sortMode === "savings") {
    sorted.sort((a, b) => {
      const dA = computeDealMetrics(a, nowEpochSec);
      const dB = computeDealMetrics(b, nowEpochSec);
      if (dB.bestSavingsCents !== dA.bestSavingsCents) {
        return dB.bestSavingsCents - dA.bestSavingsCents;
      }
      if (dB.bestDiscountPct !== dA.bestDiscountPct) {
        return dB.bestDiscountPct - dA.bestDiscountPct;
      }
      return a.wishlistOrder - b.wishlistOrder;
    });
  } else if (sortMode === "price_asc") {
    sorted.sort((a, b) => {
      const pA = computeDealMetrics(a, nowEpochSec).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      const pB = computeDealMetrics(b, nowEpochSec).bestPriceCents ?? Number.MAX_SAFE_INTEGER;
      return pA !== pB ? pA - pB : a.wishlistOrder - b.wishlistOrder;
    });
  } else if (sortMode === "deal_score") {
    sorted.sort((a, b) => {
      const dA = computeDealMetrics(a, nowEpochSec);
      const dB = computeDealMetrics(b, nowEpochSec);
      const rA = dA.isHistoricalLow
        ? 0
        : dA.isNearHistoricalLow
          ? 1
          : dA.bestDiscountPct > 0
            ? 2
            : 3;
      const rB = dB.isHistoricalLow
        ? 0
        : dB.isNearHistoricalLow
          ? 1
          : dB.bestDiscountPct > 0
            ? 2
            : 3;
      if (rA !== rB) return rA - rB;
      const ratioA = dA.ratioToLow ?? 99;
      const ratioB = dB.ratioToLow ?? 99;
      if (ratioA !== ratioB) return ratioA - ratioB;
      return dB.bestDiscountPct - dA.bestDiscountPct;
    });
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
  const maxCents = filters.maxPrice > 0 ? filters.maxPrice * 100 : 0;

  const out: WishlistGame[] = [];
  for (let i = 0; i < games.length; i += 1) {
    if (matchesCommonFilters(games[i], filters, query, maxCents, nowEpochSec, false)) {
      out.push(games[i]);
    }
  }
  return out;
}

export function summarizeWishlist(games: WishlistGame[], now = Date.now() / 1000): {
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
    const deal = computeDealMetrics(game, now);
    if (deal.bestDiscountPct > 0) {
      onSaleCount += 1;
    }
    if (deal.isHistoricalLow) {
      historicalLowCount += 1;
    }
    if (game.deckCategory === 3) {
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
const steamId64AccountCache = new Map<string, number>();

export function steamId64ToAccountId(steamId64: string): number {
  const trimmed = String(steamId64 || "").trim();
  if (!trimmed) return 0;
  const cached = steamId64AccountCache.get(trimmed);
  if (cached !== undefined) return cached;
  let result = 0;
  if (/^\d{17}$/.test(trimmed)) {
    try {
      const diff = BigInt(trimmed) - STEAM_ID64_BASE;
      if (diff > BigInt(0) && diff <= BigInt(0xffffffff)) {
        result = Number(diff);
      }
    } catch {
      // Ignore BigInt parse errors
    }
  }
  if (steamId64AccountCache.size > 32) {
    steamId64AccountCache.clear();
  }
  steamId64AccountCache.set(trimmed, result);
  return result;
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

/**
 * Decode ignored Steam AppIDs from a serialized
 * CStorePreferences_GetIgnoreList_Response protobuf payload:
 *   repeated IgnoreListEntry ignore_list = 1;
 *   message IgnoreListEntry { optional uint32 appid = 1; optional uint32 packageid = 2; optional int32 reason = 3; }
 */
export function decodeSteamIgnoreListProtobuf(bytes: Uint8Array): number[] {
  const out = new Set<number>();
  if (!bytes || bytes.length === 0) {
    return [];
  }

  const readVarintAt = (
    buf: Uint8Array,
    start: number,
    end: number
  ): { value: number; next: number; ok: boolean } => {
    let offset = start;
    let value = 0;
    let shift = 0;
    while (offset < end) {
      const b = buf[offset++];
      if (shift < 35) {
        value += (b & 0x7f) * Math.pow(2, shift);
      }
      if ((b & 0x80) === 0) {
        return { value, next: offset, ok: true };
      }
      shift += 7;
      if (shift > 70) {
        return { value: 0, next: offset, ok: false };
      }
    }
    return { value: 0, next: offset, ok: false };
  };

  let offset = 0;
  while (offset < bytes.length) {
    const tag = readVarintAt(bytes, offset, bytes.length);
    if (!tag.ok || tag.value <= 0) break;
    offset = tag.next;
    const fieldNumber = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;

    if (wireType === 2) {
      const len = readVarintAt(bytes, offset, bytes.length);
      if (!len.ok) break;
      offset = len.next;
      const entryEnd = Math.min(bytes.length, offset + len.value);
      if (fieldNumber === 1) {
        let pos = offset;
        while (pos < entryEnd) {
          const innerTag = readVarintAt(bytes, pos, entryEnd);
          if (!innerTag.ok || innerTag.value <= 0) break;
          pos = innerTag.next;
          const innerField = Math.floor(innerTag.value / 8);
          const innerWire = innerTag.value & 7;
          if (innerWire === 0) {
            const val = readVarintAt(bytes, pos, entryEnd);
            if (!val.ok) break;
            pos = val.next;
            if (innerField === 1 && Number.isInteger(val.value) && val.value > 0 && val.value < 2147483648) {
              out.add(val.value);
            }
          } else if (innerWire === 1) {
            pos += 8;
          } else if (innerWire === 2) {
            const innerLen = readVarintAt(bytes, pos, entryEnd);
            if (!innerLen.ok) break;
            pos = innerLen.next + innerLen.value;
          } else if (innerWire === 5) {
            pos += 4;
          } else {
            break;
          }
        }
      }
      offset = entryEnd;
    } else if (wireType === 0) {
      const val = readVarintAt(bytes, offset, bytes.length);
      if (!val.ok) break;
      offset = val.next;
    } else if (wireType === 1) {
      offset += 8;
    } else if (wireType === 5) {
      offset += 4;
    } else {
      break;
    }
  }

  return Array.from(out);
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
  | "endingSoon"
  | "historicalLowOnly"
  | "deckVerifiedOnly"
  | "deckPlayableOnly"
  | "nearLowOnly"
  | "fullControllerOnly"
  | "reviewCountFilter"
  | "collectionId"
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
    tags.push({ key: "historicalLowOnly", label: "★ Historical Low" });
  }
  if (filters.deckVerifiedOnly) {
    tags.push({ key: "deckVerifiedOnly", label: "Deck Verified" });
  }
  if (filters.deckPlayableOnly) tags.push({ key: "deckPlayableOnly", label: "Deck Playable" });
  if (filters.nearLowOnly) tags.push({ key: "nearLowOnly", label: "Near Low" });
  if (filters.fullControllerOnly) tags.push({ key: "fullControllerOnly", label: "Full controller" });
  if (filters.reviewCountFilter && filters.reviewCountFilter !== "any") {
    tags.push({ key: "reviewCountFilter", label: REVIEW_COUNTS[filters.reviewCountFilter] + " reviews" });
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
    mode: "wishlist" | "hot_deals";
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
