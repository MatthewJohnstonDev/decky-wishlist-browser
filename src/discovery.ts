import type { WishlistGame } from "./types";

// Strip marketing suffixes only. Keep subtitles, years, numbers and Roman numerals.
const edition = / (?:(?:game of the year|goty|remastered|remaster|director s cut|directors cut|digital deluxe|deluxe|ultimate|definitive|complete|enhanced|anniversary|gold|premium|standard|special|collector s|collectors|legendary|platinum|royal|extended|classic|original|digital premium|the definitive|the complete) (?:edition|version)|game of the year|goty|remastered|remaster|director s cut|directors cut|digital deluxe|deluxe|ultimate|enhanced|redux)$/u;

const TITLE_CACHE_MAX = 4000;
const cleanTitleCache = new Map<string, string>();
const titleKeyCache = new Map<string, string>();

export function cleanTitle(title: string) {
  const cached = cleanTitleCache.get(title);
  if (cached !== undefined) return cached;
  const clean = title.replace(/[™®©]/g, "").normalize("NFKD").toLowerCase()
    .replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (cleanTitleCache.size >= TITLE_CACHE_MAX) cleanTitleCache.clear();
  cleanTitleCache.set(title, clean);
  return clean;
}

export function titleKey(title: string) {
  const cached = titleKeyCache.get(title);
  if (cached !== undefined) return cached;
  const clean = cleanTitle(title);
  let key = clean;
  while (edition.test(key)) key = key.replace(edition, "");
  const result = key || clean;
  if (titleKeyCache.size >= TITLE_CACHE_MAX) titleKeyCache.clear();
  titleKeyCache.set(title, result);
  return result;
}

export function uniqueEditions(games: WishlistGame[], blocked: Set<string>) {
  const seen = new Map<string, WishlistGame>();
  for (const game of games) {
    const key = titleKey(game.name);
    if (key && blocked.has(key)) continue;
    const id = key || "#" + game.appId;
    const previous = seen.get(id);
    // Prefer the base listing if both versions are on sale.
    if (!previous || (cleanTitle(game.name) === key && cleanTitle(previous.name) !== key)) seen.set(id, game);
  }
  return [...seen.values()];
}

const broad = new Set([
  "singleplayer", "multiplayer", "indie", "action", "adventure", "casual", "rpg", "strategy",
  "simulation", "sports", "early access", "free to play", "great soundtrack", "controller",
  "atmospheric", "story rich", "colorful", "funny", "2d", "3d", "cute", "violent", "gore",
  "beautiful", "fantasy", "sci-fi", "open world", "co-op", "online co-op", "pvp", "pve",
  "difficulty", "difficult", "replay value", "sexual content", "nudity", "mature", "lgbtq+", "relaxing",
  "character customization", "local co-op", "local multiplayer", "family friendly", "female protagonist",
  "third person", "first-person", "pixel graphics", "exploration", "anime", "realistic",
]);

export type TasteGame = Pick<WishlistGame, "appId" | "name" | "tags">;
export type Feedback = TasteGame & { direction: 1 | -1 };
type Source = TasteGame & { priority?: number; played?: number; direction?: 1 | -1 };

// Keep raw minutes in the Steam client. Cap lifetime influence after 100 hours.
export function playtimeWeights(overviews: any[]) {
  const weights = new Map<number, number>();
  for (const app of overviews) {
    try {
      const id = Number(app.appid ?? app.appId);
      if (!Number.isInteger(id) || id <= 0 || id > 0xffffffff || (app.app_type != null && app.app_type !== 1)) continue;
      const total = Number(app.minutes_playtime_forever ?? 0);
      const recent = Number(app.minutes_playtime_last_two_weeks ?? 0);
      if (![total, recent].every(n => Number.isFinite(n) && n >= 0)) continue;
      if (total < 60 && recent < 30) continue;
      const weight = .25 * Math.min(1, Math.log1p(total / 60) / Math.log(101))
        + .15 * Math.min(1, recent / 180);
      weights.set(id, Math.max(weights.get(id) ?? 0, weight));
    } catch { /* Steam can invalidate an overview during library refresh. */ }
  }
  return new Map([...weights].sort((a, b) => b[1] - a[1]).slice(0, 40));
}

export function updateFeedback(previous: Feedback[] = [], game: TasteGame, direction: 1 | -1 | 0) {
  const next = previous.filter(item => item.appId !== game.appId);
  if (direction) next.push({ appId: game.appId, name: game.name, tags: game.tags.slice(0, 20), direction });
  return next.slice(-100);
}

type Traits = Map<string, { label: string; weight: number }>;
const cachedTraits = new WeakMap<string[], Traits>();
function traits(game: TasteGame) {
  const cached = cachedTraits.get(game.tags);
  if (cached) return cached;
  const result: Traits = new Map();
  for (const [i, label] of (game.tags ?? []).slice(0, 20).entries()) {
    const raw = label.trim().toLowerCase();
    const key = raw === "roguelite" ? "roguelike" : raw;
    if (key && !broad.has(key) && !result.has(key)) result.set(key, { label, weight: 1 / (1 + i / 10) });
  }
  if (game.tags) cachedTraits.set(game.tags, result);
  return result;
}

export interface Match {
  game: WishlistGame;
  source: Source;
  shared: string[];
  score: number;
}

const SANDBOX_ONLY = new Set(["sandbox", "crafting", "building", "survival"]);

// Match against individual titles so unrelated wishlist interests never combine into a false match.
export function recommend(candidates: WishlistGame[], sources: Source[], feedback: Feedback[] = []): Match[] {
  const index = new Map<string, { source: Source; weight: number }[]>();
  const excluded = new Set<string>();
  const rated = new Set(feedback.map(item => titleKey(item.name)));
  for (const source of [...sources.filter(s => !rated.has(titleKey(s.name))), ...feedback]) {
    excluded.add(titleKey(source.name));
    for (const [tag, { weight }] of traits(source)) {
      const bucket = index.get(tag) ?? [];
      bucket.push({ source, weight });
      index.set(tag, bucket);
    }
  }
  const matches: Match[] = [];
  for (const game of candidates) {
    if (excluded.has(titleKey(game.name))) continue;
    const bySource = new Map<Source, { label: string; value: number }[]>();
    for (const [tag, { label, weight }] of traits(game)) {
      for (const entry of index.get(tag) ?? []) {
        const shared = bySource.get(entry.source) ?? [];
        shared.push({ label, value: Math.sqrt(weight * entry.weight) });
        bySource.set(entry.source, shared);
      }
    }
    let best: Match | undefined;
    let preference = 0;
    for (const [source, shared] of bySource) {
      if (shared.length < 2) continue;
      shared.sort((a, b) => b.value - a.value);
      let similarity = 0;
      let anchor = false;
      let strongCount = 0;
      let allSandbox = true;
      for (let i = 0; i < shared.length; i += 1) {
        const item = shared[i];
        if (i < 6) similarity += item.value;
        if (item.value >= .77) anchor = true;
        if (item.value >= .65) strongCount += 1;
        if (allSandbox && !SANDBOX_ONLY.has(item.label.toLowerCase())) allSandbox = false;
      }
      // One defining tag must rank highly on both games. Two top source traits
      // can also match a hybrid game where both appear further down its list.
      if (allSandbox) continue;
      if (similarity < 1.5 || (!anchor && strongCount < 2)) continue;
      // Feedback only transfers across a strong match. A dislike cannot create a suggestion.
      if (source.direction) preference += source.direction * Math.min(1, similarity / 3);
      if (source.direction === -1) continue;
      const priority = source.priority && source.priority > 0 ? .2 / (1 + source.priority / 15) : 0;
      const score = similarity * (1 + priority + (source.played ?? 0) + (source.direction ? .3 : 0));
      if (!best || score > best.score) best = { game, source, score, shared: shared.map(t => t.label) };
    }
    if (best) {
      best.score *= 1 + Math.max(-.8, Math.min(.5, preference * .45));
      matches.push(best);
    }
  }
  // Interleave strong picks from different interests without promoting weak matches to the top.
  const counts = new Map<number, number>();
  matches.sort((a, b) => b.score - a.score);
  for (const match of matches) {
    const count = counts.get(match.source.appId) ?? 0;
    match.score /= 1 + count * .25;
    counts.set(match.source.appId, count + 1);
  }
  return matches.sort((a, b) => b.score - a.score);
}
