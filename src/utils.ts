import { UTC_FULL_MONTHS } from "./formatting.ts";
import type { CalendarSection, WishlistGame } from "./types";
import { isUnreleasedGame } from "./filtering.ts";
import { computeDealMetrics } from "./dealMetrics.ts";
export * from "./dealMetrics.ts";
export * from "./filtering.ts";
export * from "./formatting.ts";

const familyCopyCache = new WeakMap<WishlistGame, { copies: number; game: WishlistGame }>();

export function withFamilyCopies(game: WishlistGame, copies: number): WishlistGame {
  if (copies === (game.familyCopies ?? 0)) return game;
  const cached = familyCopyCache.get(game);
  if (cached && cached.copies === copies) return cached.game;
  const wrapped = { ...game, familyCopies: copies };
  familyCopyCache.set(game, { copies, game: wrapped });
  return wrapped;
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
