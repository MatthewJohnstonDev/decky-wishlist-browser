import type { NewDealsFilterMode, NewDealsNotifyMode, WishlistGame, WishlistSettings } from "./types";
import { compareHistoricalLow, computeDealMetrics, formatPrice } from "./utils.ts";

export function dealPriceScope(itadConfigured: boolean, settings: WishlistSettings) {
  return JSON.stringify([itadConfigured, settings.itadDrmFilter, settings.itadShops]);
}

interface Observation {
  amount?: number;
  currency?: string;
  low?: boolean;
  lowCents?: number;
}
export type NotifyMode = NewDealsNotifyMode;

export interface Change {
  at: number;
  appId: number;
  name: string;
  kind: string;
  description: string;
  priceCents?: number;
  previousPriceCents?: number;
  previousLowCents?: number;
  expiresAtSec?: number;
  expiredAt?: number;
  viewed?: boolean;
  currency?: string;
  discountPct?: number;
  notable?: boolean;
  historicalLow?: boolean;
  nearLow?: boolean;
}

export interface Journal {
  region?: string;
  prices?: string;
  previous: Record<string, Observation>;
  events: Change[];
  seen: number;
  notifiedThrough?: number;
  notify?: boolean | "deals" | "all" | NotifyMode;
}

export function normalizeNewDealsFilter(value: unknown): NewDealsFilterMode {
  if (value === "any" || value === "all") return "any";
  if (value === "all_time_low" || value === "historical_low") return "all_time_low";
  return "near_low";
}

/** The New Deals filters, in the order LT / RT step through them. */
export const NEW_DEALS_FILTERS: readonly { mode: NewDealsFilterMode; label: string }[] = [
  { mode: "any", label: "Any price drop" },
  { mode: "near_low", label: "Great deals" },
  { mode: "all_time_low", label: "All-time low" },
];

/** The neighbouring New Deals filter, wrapping at either end. */
export function stepNewDealsFilter(current: unknown, step: -1 | 1): NewDealsFilterMode {
  const index = NEW_DEALS_FILTERS.findIndex(({ mode }) => mode === normalizeNewDealsFilter(current));
  return NEW_DEALS_FILTERS[(index + step + NEW_DEALS_FILTERS.length) % NEW_DEALS_FILTERS.length].mode;
}

export function normalizeNotifyMode(value: unknown): NotifyMode {
  if (value === "all_time_low" || value === "historical_low") return "all_time_low";
  if (value === "near_low" || value === "deals" || value === true) return "near_low";
  if (value === "any" || value === "all") return "any";
  return "off";
}

export function isPriceDropEvent(change: Change): boolean {
  return change.kind === "Price drops";
}

export function matchesDealThreshold(change: Change, mode: NewDealsFilterMode): boolean {
  if (!isPriceDropEvent(change)) return false;
  if (mode === "any") return true;
  if (mode === "all_time_low") return change.historicalLow === true;
  return change.historicalLow === true || change.nearLow === true || change.notable === true;
}

export function isNotableDeal(change: Change): boolean {
  return matchesDealThreshold(change, "near_low");
}

function isPlaceholderGame(game: WishlistGame): boolean {
  return (game as WishlistGame & { hasRealName?: boolean }).hasRealName === false ||
    game.name === "App " + game.appId;
}

export function isDealStillActive(
  change: Change,
  game: WishlistGame | undefined,
  nowSec: number
): boolean {
  if (change.expiredAt || !isPriceDropEvent(change) || !game || isPlaceholderGame(game)) return false;
  const deal = computeDealMetrics(game, nowSec);
  if (deal.bestPriceCents == null) return false;
  if (change.currency && deal.currency && change.currency !== deal.currency) return false;

  if (typeof change.priceCents === "number") {
    return deal.bestPriceCents <= change.priceCents;
  }

  // Legacy events without priceCents: require an active discount (or free giveaway) and verify low tier when known.
  if (deal.bestDiscountPct <= 0 && deal.bestPriceCents > 0) return false;
  const hasLowest = game.itad?.lowest?.priceCents != null &&
    (!game.itad.lowest.currency || deal.currency === game.itad.lowest.currency);
  if (hasLowest) {
    if (change.historicalLow && !deal.isHistoricalLow) return false;
    if (change.nearLow && !deal.isHistoricalLow && !deal.isNearHistoricalLow) return false;
  }
  return true;
}

export function hasDealEnded(change: Change, game: WishlistGame, nowSec: number): boolean {
  if (change.expiredAt) return true;
  if (isPlaceholderGame(game) || isDealStillActive(change, game, nowSec)) return false;
  const deal = computeDealMetrics(game, nowSec);
  if (change.currency && change.currency !== deal.currency) return false;
  // A missing quote alone isn't evidence that a sale ended.
  return (change.expiresAtSec != null && change.expiresAtSec <= nowSec) ||
    (deal.bestPriceCents != null && change.priceCents != null && deal.bestPriceCents > change.priceCents);
}

export function wasViewed(change: Change, seen: number): boolean {
  // Older journals only recorded the time New Deals was opened.
  return change.viewed ?? change.at <= seen;
}

const WINDOW_MS = 30 * 86400000;

export function countUnseenDeals(log: Journal, games: WishlistGame[], filter: NewDealsFilterMode | undefined, nowSec: number) {
  if (!games.length) return 0;
  const byId = new Map(games.map(game => [game.appId, game]));
  const mode = normalizeNewDealsFilter(filter);
  const ids = new Set<number>();
  for (const event of log.events) {
    if (event.at <= log.seen || event.at < nowSec * 1000 - WINDOW_MS) continue;
    if (matchesDealThreshold(event, mode) && isDealStillActive(event, byId.get(event.appId), nowSec)) {
      ids.add(event.appId);
    }
  }
  return ids.size;
}

export interface ListedDeal {
  game: WishlistGame;
  change: Change;
  ended: boolean;
}

export interface DealSection {
  key: string;
  kind: "new" | "day" | "ended";
  title: string;
  deals: ListedDeal[];
}

function dayTitle(date: Date, now: Date): string {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

// Sales can add hundreds of games at once, so lead with the best offers.
const rank = ({ change }: ListedDeal) => change.historicalLow ? 0 : isNotableDeal(change) ? 1 : 2;
const byQuality = (a: ListedDeal, b: ListedDeal) => rank(a) - rank(b) || b.change.at - a.change.at;

/**
 * Lay out New Deals: deals found after `newAfter` first, then the rest of the
 * last 30 days by the day they were found, then deals you saw that have ended.
 */
export function newDealsSections(
  log: Journal, games: WishlistGame[], mode: NewDealsFilterMode, complete: boolean, nowSec: number,
  newAfter: number
): DealSection[] {
  const byId = new Map(games.map(g => [g.appId, g]));
  const latest = new Map<number, ListedDeal>();
  // Events are newest first. An offer that is still live beats a later one that ended.
  for (const change of log.events) {
    if (change.at < nowSec * 1000 - WINDOW_MS || !matchesDealThreshold(change, mode)) continue;
    const game = byId.get(change.appId);
    const known = latest.get(change.appId);
    if (!game || (known && !known.ended)) continue;
    if (isDealStillActive(change, game, nowSec)) {
      latest.set(change.appId, { game, change, ended: false });
    } else if (!known && wasViewed(change, log.seen) &&
        (change.expiredAt || (complete && hasDealEnded(change, game, nowSec)))) {
      latest.set(change.appId, { game, change, ended: true });
    }
  }

  const fresh: ListedDeal[] = [];
  const ended: ListedDeal[] = [];
  const days = new Map<string, DealSection>();
  const today = new Date(nowSec * 1000);
  for (const deal of Array.from(latest.values()).sort((a, b) => b.change.at - a.change.at)) {
    if (deal.ended) ended.push(deal);
    else if (deal.change.at > newAfter) fresh.push(deal);
    else {
      const date = new Date(deal.change.at);
      const key = date.toDateString();
      let day = days.get(key);
      if (!day) days.set(key, day = { key, kind: "day", title: dayTitle(date, today), deals: [] });
      day.deals.push(deal);
    }
  }
  for (const day of days.values()) day.deals.sort(byQuality);
  return [
    ...(fresh.length ? [{ key: "new", kind: "new" as const, title: "New since your last visit", deals: fresh.sort(byQuality) }] : []),
    ...days.values(),
    ...(ended.length ? [{ key: "ended", kind: "ended" as const, title: "Ended", deals: ended }] : []),
  ];
}

/** How many games New Deals lists under each filter. */
export function countNewDealsByFilter(
  log: Journal, games: WishlistGame[], complete: boolean, nowSec: number, newAfter: number
): Record<NewDealsFilterMode, number> {
  const counts = {} as Record<NewDealsFilterMode, number>;
  for (const { mode } of NEW_DEALS_FILTERS) {
    counts[mode] = newDealsSections(log, games, mode, complete, nowSec, newAfter)
      .reduce((total, section) => total + section.deals.length, 0);
  }
  return counts;
}

/** The best deals found since the last visit, for the Quick Access preview. */
export function topUnseenDeals(
  log: Journal, games: WishlistGame[], filter: NewDealsFilterMode | undefined, complete: boolean,
  nowSec: number, limit: number
): ListedDeal[] {
  const [first] = newDealsSections(log, games, normalizeNewDealsFilter(filter), complete, nowSec, log.seen);
  return first?.kind === "new" ? first.deals.slice(0, limit) : [];
}

export const emptyJournal = (): Journal => ({ previous: {}, events: [], seen: 0 });
export function observe(old: Journal, games: WishlistGame[], region: string, prices: string,
                        complete: boolean, now: number): Journal {
  const events: Change[] = [];
  const previous: Journal["previous"] = {};
  const sameScope = old.region === region && old.prices === prices;
  const nowSec = now / 1000;
  const byId = new Map<number, WishlistGame>();
  for (const game of games) {
    byId.set(game.appId, game);
    const { appId, name } = game;
    const before = sameScope ? old.previous[appId] : undefined;
    const row: Observation = before
      ? {
          ...(before.amount != null ? { amount: before.amount } : {}),
          ...(before.currency ? { currency: before.currency } : {}),
          ...(before.low !== undefined ? { low: before.low } : {}),
          ...(before.lowCents != null ? { lowCents: before.lowCents } : {}),
        }
      : {};
    previous[appId] = row;
    if (isPlaceholderGame(game)) continue;
    const deal = computeDealMetrics(game, nowSec);
    if (complete && deal.bestPriceCents != null && deal.currency) {
      const amount = deal.bestPriceCents;
      const quote = game.itad?.lowest;
      const reportedLow = quote && (!quote.currency || deal.currency === quote.currency) ? quote.priceCents : null;
      const sameCurrency = row.amount != null && row.currency === deal.currency;
      // ITAD may already report today's record. Keep the prior record separate
      // from the last selling price, including across intervening price rises.
      const priorLow = sameCurrency ? row.lowCents ?? (row.low ? row.amount : undefined) : undefined;
      const lowCents = reportedLow != null ? Math.min(priorLow ?? Infinity, reportedLow) : priorLow;
      const priorRecord = lowCents != null && lowCents > amount ? lowCents : priorLow;
      if (lowCents != null) row.lowCents = Math.min(lowCents, amount);
      else if (!sameCurrency) delete row.lowCents;
      const hasLowest = lowCents != null;
      const comparison = compareHistoricalLow(amount, lowCents);
      if (sameCurrency && amount < row.amount!) {
        const dropPct = row.amount! > 0 ? ((row.amount! - amount) * 100) / row.amount! : 0;
        const atLow = amount === 0 || comparison.isHistoricalLow;
        const nearLow = comparison.isNearHistoricalLow;
        const enteredNearLow = nearLow && lowCents != null && row.amount! * 100 > lowCents * 115;
        const fallbackDeepDeal = !hasLowest && (dropPct >= 50 || (dropPct >= 5 && deal.bestDiscountPct >= 50));
        const notable = atLow || nearLow || fallbackDeepDeal;
        const bigEnough = amount === 0 ||
          (atLow && (dropPct >= 5 || (row.low !== undefined && dropPct >= 2))) ||
          (nearLow && (dropPct >= 5 || (enteredNearLow && dropPct >= 2))) ||
          dropPct >= 5;
        if (bigEnough) {
          events.push({
            at: now,
            appId,
            name,
            kind: "Price drops",
            description: formatPrice(row.amount!, deal.currency) + " → " + formatPrice(amount, deal.currency) + " · " + deal.bestShopName,
            priceCents: amount,
            previousPriceCents: row.amount!,
            ...(atLow && priorRecord != null && amount < priorRecord ? { previousLowCents: priorRecord } : {}),
            ...(deal.expiry ? { expiresAtSec: deal.expiry } : {}),
            currency: deal.currency,
            ...(deal.bestDiscountPct > 0 ? { discountPct: deal.bestDiscountPct } : {}),
            ...(notable ? { notable: true } : {}),
            ...(atLow ? { historicalLow: true } : {}),
            ...(nearLow ? { nearLow: true } : {}),
          });
          row.amount = amount;
          row.currency = deal.currency;
          if (hasLowest) row.low = comparison.isHistoricalLow;
          else delete row.low;
        } else {
          // Keep the higher anchor price so tiny wiggles don't fire while cumulative drops still trigger.
          row.currency = deal.currency;
          if (!hasLowest) delete row.low;
        }
      } else {
        row.amount = amount;
        row.currency = deal.currency;
        if (hasLowest) row.low = comparison.isHistoricalLow;
        else delete row.low;
      }
    }
  }
  for (const e of old.events) {
    if (!isPriceDropEvent(e) || e.at < now - WINDOW_MS) continue;
    if (!complete || !games.length) {
      events.push(e);
      continue;
    }
    const game = byId.get(e.appId);
    if (!game) continue;
    if (e.expiredAt || isPlaceholderGame(game) || isDealStillActive(e, game, nowSec)) {
      events.push(e);
    } else if (sameScope && hasDealEnded(e, game, nowSec)) {
      if (wasViewed(e, old.seen)) events.push({ ...e, expiredAt: now });
    } else if (sameScope && computeDealMetrics(game, nowSec).bestPriceCents == null) {
      events.push(e);
    }
  }
  return {
    ...old,
    region,
    prices,
    previous,
    events: events.slice(0, 5000),
  };
}
