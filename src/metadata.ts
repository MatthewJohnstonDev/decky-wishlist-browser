import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { call } from "@decky/api";
import type { HltbData, WishlistGame } from "./types";

export type Metacritic = { score: number | null; url: string | null; loaded: boolean };
type Generation = { current: number };
type Results<T> = Record<string, T>;

// A detail modal can join a batch already fetching its card, and vice versa.
function sharedLookup<T>(request: (games: Pick<WishlistGame, "appId" | "name">[]) => Promise<{ results: Results<T> }>) {
  const pending = new Map<number, Promise<Results<T>>>();
  return async (games: Pick<WishlistGame, "appId" | "name">[]): Promise<Results<T>> => {
    const missing = games.filter((g) => !pending.has(g.appId));
    if (missing.length) {
      const response = request(missing)
        .then((res) => res.results)
        .finally(() => {
          for (const g of missing) pending.delete(g.appId);
        });
      for (const g of missing) pending.set(g.appId, response);
    }
    const results: Results<T> = {};
    await Promise.all(games.map(async ({ appId }) => {
      const batch = await pending.get(appId)?.catch(() => undefined);
      if (batch?.[appId]) results[appId] = batch[appId];
    }));
    return results;
  };
}

export const fetchHltb = sharedLookup<HltbData>((games) =>
  call<[{ appId: number; name: string }[]], { results: Results<HltbData> }>(
    "fetch_hltb_batch", games.map(({ appId, name }) => ({ appId, name }))
  )
);

export const fetchMetacritic = sharedLookup<Metacritic>((games) =>
  call<[number[]], { results: Results<Metacritic> }>(
    "fetch_metacritic_batch", games.map((g) => g.appId)
  )
);

const EMPTY: WishlistGame[] = [];
const MAX_BATCH_RETRIES = 2;

// A modal and the grid may deliver the same response. Keep the original array
// when no cards changed so that the page can reuse its filtered/sorted lists.
const positions = new WeakMap<WishlistGame[], Map<number, number>>();

function mergeCards<T>(
  games: WishlistGame[], updates: Results<T>, apply: (game: WishlistGame, value: T) => WishlistGame
): WishlistGame[] {
  let index = positions.get(games);
  if (!index) {
    index = new Map(games.map((game, i) => [game.appId, i]));
    positions.set(games, index);
  }
  let next = games;
  for (const [id, value] of Object.entries(updates)) {
    const i = index.get(Number(id));
    if (i == null || !value) continue;
    const game = games[i];
    const updated = apply(game, value);
    if (updated === game) continue;
    if (next === games) next = games.slice();
    next[i] = updated;
  }
  // Metadata changes never reorder the array. A new dataset builds its own index.
  if (next !== games) positions.set(next, index);
  return next;
}

function sameHltb(a: HltbData | null | undefined, b: HltbData): boolean {
  if (a === b) return true;
  if (!a) return false;
  return (
    a.status === b.status &&
    a.gameName === b.gameName &&
    a.mainHours === b.mainHours &&
    a.mainExtraHours === b.mainExtraHours &&
    a.completionistHours === b.completionistHours &&
    a.allStylesHours === b.allStylesHours &&
    Boolean(a.stale) === Boolean(b.stale) &&
    Boolean(a.transient) === Boolean(b.transient) &&
    a.retryAfter === b.retryAfter
  );
}

export function useMetadataUpdates(setGames: Dispatch<SetStateAction<WishlistGame[]>>) {
  const mergeHltbUpdates = useCallback((updates: Results<HltbData>) => {
    setGames((games) => mergeCards(games, updates, (game, hltb) =>
      sameHltb(game.hltb, hltb) ? game : { ...game, hltb }
    ));
  }, [setGames]);
  const mergeMetacriticUpdates = useCallback((updates: Results<Metacritic>) => {
    setGames((games) => mergeCards(games, updates, (game, mc) => {
      if (!mc.loaded || (game.metacriticLoaded && game.metacriticScore === mc.score &&
          game.metacriticUrl === mc.url)) return game;
      return { ...game, metacriticScore: mc.score, metacriticUrl: mc.url, metacriticLoaded: true };
    }));
  }, [setGames]);
  return { mergeHltbUpdates, mergeMetacriticUpdates };
}

// One batch at a time per source. Re-evaluate priorities after every commit, but
// invalidate a response only when its dataset was replaced or the view unmounted.
export function useBatchQueue<T>(
  generation: Generation,
  visible: WishlistGame[],
  remaining: WishlistGame[],
  limit: number,
  eligible: (game: WishlistGame) => boolean,
  fetchBatch: (games: WishlistGame[]) => Promise<T>,
  merge: (results: T) => void,
  nextRow: WishlistGame[] = EMPTY,
  scope: unknown = remaining,
  retryDelayMs?: (results: T, appId: number) => number | null
): boolean {
  const renderedGeneration = generation.current;
  const queue = useRef({ generation: -1, attempted: new Set<number>(), busy: false });
  const scan = useRef({ generation: -1, scope, length: 0, cursor: 0 });
  const retryCounts = useRef(new Map<number, number>());
  const retryTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const mounted = useRef(false);
  const mergeRef = useRef(merge);
  const retryDelayRef = useRef(retryDelayMs);
  const [, advance] = useReducer((step: number) => step + 1, 0);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const timer of retryTimers.current) clearTimeout(timer);
      retryTimers.current.clear();
    };
  }, []);

  useEffect(() => {
    mergeRef.current = merge;
    retryDelayRef.current = retryDelayMs;
    // An earlier effect may have started a page replacement in this commit.
    if (renderedGeneration !== generation.current) return;
    if (queue.current.generation !== generation.current) {
      queue.current = { generation: generation.current, attempted: new Set(), busy: false };
      retryCounts.current.clear();
      for (const timer of retryTimers.current) clearTimeout(timer);
      retryTimers.current.clear();
    }
    const current = queue.current;
    if (current.busy) return;
    const batch = new Map<number, WishlistGame>();
    const take = (source: WishlistGame[], cursor = 0) => {
      while (cursor < source.length && batch.size < limit) {
        const game = source[cursor++];
        if (game.appId <= 0 || current.attempted.has(game.appId) || !eligible(game)) continue;
        batch.set(game.appId, game);
      }
      return cursor;
    };
    // Recheck the viewport first, but continue the background scan across
    // metadata-only list replacements. Changed membership starts a new pass.
    take(visible);
    if (scan.current.generation !== renderedGeneration || scan.current.scope !== scope ||
        scan.current.length !== remaining.length) {
      scan.current = { generation: renderedGeneration, scope, length: remaining.length, cursor: 0 };
    }
    scan.current.cursor = take(remaining, scan.current.cursor);
    const valid = () => mounted.current && generation.current === current.generation;
    const start = async () => {
      if (!valid()) return;
      current.busy = true;
      for (const id of batch.keys()) current.attempted.add(id);
      try {
        const results = await fetchBatch([...batch.values()]);
        if (valid()) {
          mergeRef.current(results);
          const getRetryDelay = retryDelayRef.current;
          if (getRetryDelay) {
            const byDelay = new Map<number, number[]>();
            for (const id of batch.keys()) {
              const delay = getRetryDelay(results, id);
              const retries = retryCounts.current.get(id) ?? 0;
              if (delay != null && delay > 0 && retries < MAX_BATCH_RETRIES) {
                retryCounts.current.set(id, retries + 1);
                const group = byDelay.get(delay) ?? [];
                group.push(id);
                byDelay.set(delay, group);
              }
            }
            for (const [delay, ids] of byDelay) {
              const timer = setTimeout(() => {
                retryTimers.current.delete(timer);
                if (!valid() || queue.current !== current) return;
                for (const id of ids) current.attempted.delete(id);
                scan.current.cursor = 0;
                advance();
              }, delay);
              retryTimers.current.add(timer);
            }
          }
        }
      } catch {
        // Skip failed IDs until the next refresh, avoiding a tight retry loop.
      } finally {
        current.busy = false;
        // Even a batch with no matches or no successful responses must advance.
        if (valid()) advance();
      }
    };
    if (batch.size) {
      if (!running) setRunning(true);
      void start();
      return;
    }
    if (running) setRunning(false);
    // Only speculate one row beyond the displayed page when the browser is idle.
    if (nextRow.length && typeof window.requestIdleCallback === "function") {
      take(nextRow);
      if (!batch.size) return;
      const id = window.requestIdleCallback(() => { void start(); });
      return () => window.cancelIdleCallback(id);
    }
  });
  return running;
}

// Ask the browser to cache at most one extra row of covers during idle time.
// Keep the dependency stable when only scores or playtimes change.
function useCoverPrefetch(nextRow: WishlistGame[]) {
  const urls = nextRow.slice(0, 6).map(g => g.headerImage).filter(url => url?.startsWith("https://")).join("\n");
  useEffect(() => {
    if (!urls || typeof window.requestIdleCallback !== "function" || typeof Image === "undefined") return;
    const id = window.requestIdleCallback(() => {
      for (const url of new Set(urls.split("\n"))) {
        const image = new Image();
        image.decoding = "async";
        image.fetchPriority = "low";
        image.src = url;
      }
    });
    return () => window.cancelIdleCallback(id);
  }, [urls]);
}

export function useCardMetadata({
  generation, visible, nextRow, all, enabled, autoHltb, showMc, scanHltb, scanMc, mergeHltb, mergeMc, scope,
}: {
  generation: Generation;
  visible: WishlistGame[];
  nextRow: WishlistGame[];
  all: WishlistGame[];
  enabled: boolean;
  autoHltb: boolean;
  showMc: boolean;
  scope: unknown;
  scanHltb: boolean;
  scanMc: boolean;
  mergeHltb: (updates: Results<HltbData>) => void;
  mergeMc: (updates: Results<Metacritic>) => void;
}) {
  useCoverPrefetch(enabled ? nextRow : EMPTY);
  const hltbRunning = useBatchQueue(
    generation, enabled && autoHltb ? visible : EMPTY,
    enabled && autoHltb && scanHltb ? all : EMPTY, 15,
    (g) => !g.isComingSoon && !!g.name && (!g.hltb || !!g.hltb.stale || !!g.hltb.transient),
    fetchHltb, mergeHltb, enabled && autoHltb && !scanHltb ? nextRow : EMPTY, scope,
    (results, appId) => {
      const entry = results[String(appId)];
      if (!entry?.transient) return null;
      return Math.max(1000, (entry.retryAfter ?? 120) * 1000);
    }
  );
  const needMc = enabled && (showMc || scanMc);
  const mcRunning = useBatchQueue(
    generation, needMc ? visible : EMPTY, enabled && scanMc ? all : EMPTY, 16,
    (g) => !g.isComingSoon && !g.metacriticLoaded,
    fetchMetacritic, mergeMc, needMc && !scanMc ? nextRow : EMPTY, scope
  );
  return { hltbRunning, mcRunning };
}
