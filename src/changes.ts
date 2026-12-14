import type { WishlistGame } from "./types";
import { computeDealMetrics, formatPrice } from "./utils.ts";

interface Observation {
  amount?: number;
  currency?: string;
  low?: boolean;
}
export type NotifyMode = "off" | "deals" | "all";

export interface Change {
  at: number;
  appId: number;
  name: string;
  kind: string;
  description: string;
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
  notify?: boolean | NotifyMode;
}

export function normalizeNotifyMode(value: Journal["notify"]): NotifyMode {
  if (value === "all") return "all";
  if (value === true || value === "deals") return "deals";
  return "off";
}

export function isPriceDropEvent(change: Change): boolean {
  return change.kind === "Price drops";
}

export function isNotableDeal(change: Change): boolean {
  return isPriceDropEvent(change) && (
    change.historicalLow === true || change.nearLow === true || change.notable === true
  );
}

export const emptyJournal = (): Journal => ({ previous: {}, events: [], seen: 0 });
export function observe(old: Journal, games: WishlistGame[], region: string, prices: string,
                        complete: boolean, now: number): Journal {
  const events: Change[] = [];
  const previous: Journal["previous"] = {};
  const sameScope = old.region === region && old.prices === prices;
  for (const game of games) {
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
    if ((game as WishlistGame & { hasRealName?: boolean }).hasRealName === false || name === "App " + appId) continue;
    const deal = computeDealMetrics(game, now / 1000);
    if (complete && deal.bestPriceCents != null && deal.currency) {
      const amount = deal.bestPriceCents;
      const hasLowest = game.itad?.lowest?.priceCents != null &&
        (!game.itad.lowest.currency || deal.currency === game.itad.lowest.currency);
      const lowCents = hasLowest ? game.itad!.lowest!.priceCents! : null;
      const sameCurrency = row.amount != null && row.currency === deal.currency;
      if (sameCurrency && amount < row.amount!) {
        const dropPct = row.amount! > 0 ? ((row.amount! - amount) * 100) / row.amount! : 0;
        const atLow = hasLowest && deal.isHistoricalLow;
        const nearLow = hasLowest && deal.isNearHistoricalLow;
        const enteredNearLow = nearLow && lowCents != null && row.amount! * 100 > lowCents * 115;
        const fallbackDeepDeal = !hasLowest && (dropPct >= 50 || (dropPct >= 5 && deal.bestDiscountPct >= 50));
        const bigEnough = amount === 0 ||
          (atLow && (dropPct >= 5 || (row.low !== undefined && dropPct >= 2))) ||
          (nearLow && (dropPct >= 5 || (enteredNearLow && dropPct >= 2))) ||
          fallbackDeepDeal;
        if (bigEnough) {
          events.push({
            at: now,
            appId,
            name,
            kind: "Price drops",
            description: formatPrice(row.amount!, deal.currency) + " → " + formatPrice(amount, deal.currency) + " · " + deal.bestShopName,
            notable: true,
            ...(atLow ? { historicalLow: true } : {}),
            ...(nearLow ? { nearLow: true } : {}),
          });
          row.amount = amount;
          row.currency = deal.currency;
          if (hasLowest) row.low = deal.isHistoricalLow;
          else delete row.low;
        } else {
          // Keep the higher anchor price so small sales and tiny wiggles don't fire, while drops into near-low still trigger.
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
  return {
    ...old,
    region,
    prices,
    previous,
    events: events.concat(old.events.filter(e => isPriceDropEvent(e) && e.at >= now - 30 * 86400000)).slice(0, 5000),
  };
}
