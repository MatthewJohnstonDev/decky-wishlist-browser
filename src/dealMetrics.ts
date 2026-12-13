import type { Quote } from "./alerts";
import type { DealMetrics, GameDealsResponse, ItadPriceSummary, WishlistGame } from "./types";
import { COUNTRY_TO_CURRENCY, formatPrice } from "./formatting.ts";

const dealMetricsCache = new WeakMap<Quote, { from: number; until: number; value: DealMetrics }>();
function isSteam(offer: ItadPriceSummary) {
  return offer.shopId === 61 || offer.shopName.trim().toLowerCase() === "steam";
}

function regionalCurrency(game: Pick<Quote, "country" | "currency">): string | undefined {
  const explicit = game.currency?.trim().toUpperCase();
  if (explicit && explicit.length === 3) return explicit;
  return COUNTRY_TO_CURRENCY[(game.country || "").trim().toUpperCase()];
}

function activeOffers(game: WishlistGame, response: GameDealsResponse | null, now: number) {
  const region = regionalCurrency(game) || game.itad?.current?.currency;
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

export function compareHistoricalLow(price: number | null | undefined, low: number | null | undefined) {
  if (price == null || low == null || price < 0 || low < 0) {
    return { isHistoricalLow: false, isNearHistoricalLow: false, ratioToLow: null };
  }
  return {
    isHistoricalLow: price <= low,
    isNearHistoricalLow: price > low && price * 100 <= low * 115,
    ratioToLow: low === 0 ? (price === 0 ? 1 : null) : price / low,
  };
}

export function computeDealMetrics(game: Quote, now = Date.now() / 1000): DealMetrics {
  const cached = dealMetricsCache.get(game);
  if (cached && now >= cached.from && now < cached.until) return cached.value;

  const current = game.itad?.current;
  const externalEnd = offerExpiry(current?.expiry);
  const steamEnd = game.discountPct > 0 && game.discountEndDate && game.discountEndDate > 0 ? game.discountEndDate :
    current?.shopId === 61 && current.priceCents === game.priceCents && game.discountPct > 0 ? externalEnd : null;
  const steamCents = steamEnd && steamEnd <= now ? null : game.isFree ? 0 : game.priceCents;
  const regional = regionalCurrency(game);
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

  const low = itadLowest && (!itadLowest.currency || currency === itadLowest.currency) ? itadLowest.priceCents : null;
  const comparablePrice = game.isFree && bestDiscountPct === 0 ? null : bestPriceCents;
  const { isHistoricalLow, isNearHistoricalLow, ratioToLow } = compareHistoricalLow(comparablePrice, low);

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
