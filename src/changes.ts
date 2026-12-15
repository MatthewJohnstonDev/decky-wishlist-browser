import type { NewDealsFilterMode, NewDealsNotifyMode, WishlistGame } from "./types";
import { computeDealMetrics, formatPrice } from "./utils.ts";

interface Observation {
  amount?: number;
  currency?: string;
  low?: boolean;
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
  notify?: boolean | "deals" | "all" | NotifyMode;
}

export function normalizeNewDealsFilter(value: unknown): NewDealsFilterMode {
  if (value === "any" || value === "all") return "any";
  if (value === "all_time_low" || value === "historical_low") return "all_time_low";
  return "near_low";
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
  if (!isPriceDropEvent(change) || !game || isPlaceholderGame(game)) return false;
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
        }
      : {};
    previous[appId] = row;
    if (isPlaceholderGame(game)) continue;
    const deal = computeDealMetrics(game, nowSec);
    if (complete && deal.bestPriceCents != null && deal.currency) {
      const amount = deal.bestPriceCents;
      const hasLowest = game.itad?.lowest?.priceCents != null &&
        (!game.itad.lowest.currency || deal.currency === game.itad.lowest.currency);
      const lowCents = hasLowest ? game.itad!.lowest!.priceCents! : null;
      const sameCurrency = row.amount != null && row.currency === deal.currency;
      if (sameCurrency && amount < row.amount!) {
        const dropPct = row.amount! > 0 ? ((row.amount! - amount) * 100) / row.amount! : 0;
        const atLow = amount === 0 || (hasLowest && deal.isHistoricalLow);
        const nearLow = !atLow && hasLowest && deal.isNearHistoricalLow;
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
            currency: deal.currency,
            ...(deal.bestDiscountPct > 0 ? { discountPct: deal.bestDiscountPct } : {}),
            ...(notable ? { notable: true } : {}),
            ...(atLow ? { historicalLow: true } : {}),
            ...(nearLow ? { nearLow: true } : {}),
          });
          row.amount = amount;
          row.currency = deal.currency;
          if (hasLowest) row.low = deal.isHistoricalLow;
          else delete row.low;
        } else {
          // Keep the higher anchor price so tiny wiggles don't fire while cumulative drops still trigger.
          row.currency = deal.currency;
          if (!hasLowest) delete row.low;
        }
      } else {
        row.amount = amount;
        row.currency = deal.currency;
        if (hasLowest) row.low = deal.isHistoricalLow;
        else delete row.low;
      }
    }
  }
  const retainedOld = old.events.filter(e => {
    if (!isPriceDropEvent(e) || e.at < now - 30 * 86400000) return false;
    if (!complete || !games.length) return true;
    const game = byId.get(e.appId);
    if (!game) return false;
    if (isPlaceholderGame(game)) return true;
    return isDealStillActive(e, game, nowSec);
  });
  return {
    ...old,
    region,
    prices,
    previous,
    events: events.concat(retainedOld).slice(0, 5000),
  };
}
