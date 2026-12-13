import type { WishlistGame } from "./types";
import { computeDealMetrics, formatPrice, isUnreleasedGame, formatCalendarDate } from "./utils.ts";

interface Observation {
  amount?: number;
  currency?: string;
  low?: boolean;
  bundles?: number[];
  family?: boolean;
  deck?: number;
  upcoming?: boolean;
  date?: string;
}
export type NotifyMode = "off" | "deals" | "all";

export interface Change {
  at: number;
  appId: number;
  name: string;
  kind: string;
  description: string;
  notable?: boolean;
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

export function isNotableDeal(change: Change): boolean {
  if (change.kind === "Historical lows" || change.kind === "New bundles") return true;
  return change.kind === "Price drops" && change.notable === true;
}

export const emptyJournal = (): Journal => ({ previous: {}, events: [], seen: 0 });
export function observe(old: Journal, games: WishlistGame[], region: string, prices: string,
                        complete: boolean, familyReady: boolean, now: number): Journal {
  const events: Change[] = [];
  const previous: Journal["previous"] = {};
  for (const game of games) {
    const { appId, name } = game;
    const before = old.region === region ? old.previous[appId] : undefined;
    const row: Observation = { ...before };
    previous[appId] = row;
    const add = (kind: string, description: string, notable?: boolean) =>
      events.push(notable ? { kind, description, at: now, appId, name, notable } : { kind, description, at: now, appId, name });
    if (old.prices !== prices) {
      delete row.amount;
      delete row.low;
      delete row.bundles;
    }
    if ((game as WishlistGame & { hasRealName?: boolean }).hasRealName === false || name === "App " + appId) continue;
    const deal = computeDealMetrics(game, now / 1000);
    if (complete && deal.bestPriceCents != null && deal.currency) {
      const amount = deal.bestPriceCents;
      if (row.amount != null && row.currency === deal.currency && row.amount !== amount) {
        const dropPct = row.amount > 0 && amount < row.amount
          ? ((row.amount - amount) * 100) / row.amount
          : 0;
        const goodDeal = deal.isHistoricalLow || deal.isNearHistoricalLow || deal.bestDiscountPct >= 50;
        const notable = amount < row.amount && (
          amount === 0 || dropPct >= 15 || (dropPct >= 5 && goodDeal)
        );
        add(
          amount < row.amount ? "Price drops" : "Price increases",
          formatPrice(row.amount, deal.currency) + " → " + formatPrice(amount, deal.currency) + " · " + deal.bestShopName,
          notable
        );
      }
      if (game.itad?.lowest?.priceCents != null && (!game.itad.lowest.currency || deal.currency === game.itad.lowest.currency)) {
        if (deal.isHistoricalLow && (row.low === false ||
          row.low && row.amount != null && row.amount > amount) && row.currency === deal.currency)
          add("Historical lows", formatPrice(amount, deal.currency) + " · " + deal.bestShopName);
        row.low = deal.isHistoricalLow;
      } else delete row.low;
      row.amount = amount;
      row.currency = deal.currency;
    }
    if (complete && game.itad?.bundles) {
      const ids = game.itad.bundles;
      if (row.bundles && ids.some(id => !row.bundles!.includes(id))) add("New bundles", "New ITAD bundle listing");
      row.bundles = ids;
    }
    if (game.deckCategory) {
      const labels = ["Unknown", "Unsupported", "Playable", "Verified"];
      if (row.deck && game.deckCategory !== row.deck)
        add("Deck compatibility", labels[row.deck] + " → " + labels[game.deckCategory]);
      row.deck = game.deckCategory;
    }
    if (familyReady || game.familyCopies) {
      const family = (game.familyCopies ?? 0) > 0;
      if (row.family === false && family) add("Steam Family", "Now shared with you");
      row.family = family;
    }
    const upcoming = isUnreleasedGame(game, now / 1000);
    const date = formatCalendarDate(game.releaseDate, game.releaseText);
    if (row.upcoming && !upcoming) add("Released", date || "Available now");
    else if (row.upcoming && upcoming && date && date !== row.date)
      add("Release dates", (row.date || "TBA") + " → " + date);
    row.upcoming = upcoming;
    row.date = date;
  }
  return { ...old, region, prices, previous,
    events: events.concat(old.events.filter(e => e.at >= now - 30 * 86400000)).slice(0, 5000) };
}
