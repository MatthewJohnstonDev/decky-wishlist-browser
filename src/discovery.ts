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

const SANDBOX_ONLY = new Set(["sandbox", "crafting", "building", "survival"]);

type TraitEntry = { key: string; label: string; rank: number; nonSandbox: boolean };
const PAIR_VALUE = new Float64Array(400);
for (let i = 0; i < 20; i += 1) {
  const wi = 1 / (1 + i / 10);
  for (let j = 0; j < 20; j += 1) {
    PAIR_VALUE[i * 20 + j] = Math.sqrt(wi * (1 / (1 + j / 10)));
  }
}

const EMPTY_TRAITS: TraitEntry[] = [];
const cachedTraits = new WeakMap<string[], TraitEntry[]>();
function traits(game: TasteGame): TraitEntry[] {
  const tags = game.tags;
  if (!tags || tags.length === 0) return EMPTY_TRAITS;
  const cached = cachedTraits.get(tags);
  if (cached) return cached;
  const result: TraitEntry[] = [];
  const seen = new Set<string>();
  const limit = Math.min(20, tags.length);
  for (let i = 0; i < limit; i += 1) {
    const label = tags[i];
    const raw = label.trim().toLowerCase();
    const key = raw === "roguelite" ? "roguelike" : raw;
    if (key && !broad.has(key) && !seen.has(key)) {
      seen.add(key);
      result.push({ key, label, rank: i, nonSandbox: !SANDBOX_ONLY.has(label.toLowerCase()) });
    }
  }
  cachedTraits.set(tags, result);
  return result;
}

export interface Match {
  game: WishlistGame;
  source: Source;
  shared: string[];
  score: number;
}

type SourceMatch = { source: Source; baseScore: number; shared: string[] };

export interface Recommender {
  match(game: WishlistGame): SourceMatch | null;
  rank(candidates: WishlistGame[]): Match[];
}

// Build a reusable tag index over sources + feedback so repeated filter previews
// and metadata-only updates never rescan or reallocate per-pair buckets.
export function createRecommender(sources: Source[], feedback: Feedback[] = []): Recommender {
  const index = new Map<string, number[]>();
  const excluded = new Set<string>();
  const rated = new Set(feedback.map(item => titleKey(item.name)));
  const sourceList: Source[] = [];
  const sourceIdMap = new Map<Source, number>();
  const sourceRanks: Map<string, number | number[]>[] = [];

  const registerSource = (source: Source) => {
    excluded.add(titleKey(source.name));
    let sIdx = sourceIdMap.get(source);
    if (sIdx === undefined) {
      sIdx = sourceList.length;
      sourceIdMap.set(source, sIdx);
      sourceList.push(source);
      sourceRanks.push(new Map());
    }
    const rankMap = sourceRanks[sIdx];
    const sTraits = traits(source);
    for (let j = 0; j < sTraits.length; j += 1) {
      const { key, rank } = sTraits[j];
      let bucket = index.get(key);
      if (!bucket) {
        bucket = [];
        index.set(key, bucket);
      }
      bucket.push((sIdx << 5) | rank);
      const existing = rankMap.get(key);
      if (existing === undefined) {
        rankMap.set(key, rank);
      } else if (typeof existing === "number") {
        rankMap.set(key, [existing, rank]);
      } else {
        existing.push(rank);
      }
    }
  };

  for (let i = 0; i < sources.length; i += 1) {
    if (!rated.has(titleKey(sources[i].name))) registerSource(sources[i]);
  }
  for (let i = 0; i < feedback.length; i += 1) registerSource(feedback[i]);

  const numSources = sourceList.length;
  const sourceMult = new Float64Array(numSources);
  const sourceDir = new Int8Array(numSources);
  for (let i = 0; i < numSources; i += 1) {
    const source = sourceList[i];
    const priority = source.priority && source.priority > 0 ? .2 / (1 + source.priority / 15) : 0;
    sourceMult[i] = 1 + priority + (source.played ?? 0) + (source.direction ? .3 : 0);
    sourceDir[i] = source.direction ?? 0;
  }

  const stamp = new Int32Array(numSources);
  const touched = new Int32Array(numSources);
  const hitCount = new Int32Array(numSources);
  const strongCount = new Int32Array(numSources);
  const flags = new Uint8Array(numSources); // bit 0: anchor (>= 0.77), bit 1: nonSandbox
  const sumVal = new Float64Array(numSources);
  let gen = 0;
  const topBuf: number[] = [];
  const matchCache = new Map<number, { name: string; tags: string[] | undefined; hit: SourceMatch | null }>();

  function topSixSimilarity(cTraits: TraitEntry[], rankMap: Map<string, number | number[]>): number {
    topBuf.length = 0;
    for (let i = 0; i < cTraits.length; i += 1) {
      const ct = cTraits[i];
      const sr = rankMap.get(ct.key);
      if (sr === undefined) continue;
      const rowOffset = ct.rank * 20;
      if (typeof sr === "number") {
        topBuf.push(PAIR_VALUE[rowOffset + sr]);
      } else {
        for (let k = 0; k < sr.length; k += 1) topBuf.push(PAIR_VALUE[rowOffset + sr[k]]);
      }
    }
    topBuf.sort((a, b) => b - a);
    let sim = 0;
    const n = Math.min(6, topBuf.length);
    for (let i = 0; i < n; i += 1) sim += topBuf[i];
    return sim;
  }

  function sharedLabels(cTraits: TraitEntry[], rankMap: Map<string, number | number[]>): string[] {
    const pairs: { label: string; value: number }[] = [];
    for (let i = 0; i < cTraits.length; i += 1) {
      const ct = cTraits[i];
      const sr = rankMap.get(ct.key);
      if (sr === undefined) continue;
      const rowOffset = ct.rank * 20;
      if (typeof sr === "number") {
        pairs.push({ label: ct.label, value: PAIR_VALUE[rowOffset + sr] });
      } else {
        for (let k = 0; k < sr.length; k += 1) pairs.push({ label: ct.label, value: PAIR_VALUE[rowOffset + sr[k]] });
      }
    }
    pairs.sort((a, b) => b.value - a.value);
    return pairs.map(p => p.label);
  }

  function evaluate(game: WishlistGame): SourceMatch | null {
    if (numSources === 0 || excluded.has(titleKey(game.name))) return null;
    const cTraits = traits(game);
    if (cTraits.length === 0) return null;

    gen += 1;
    if (gen === 0x7fffffff) {
      stamp.fill(0);
      gen = 1;
    }
    let touchedLen = 0;
    for (let ci = 0; ci < cTraits.length; ci += 1) {
      const ct = cTraits[ci];
      const bucket = index.get(ct.key);
      if (!bucket) continue;
      const rowOffset = ct.rank * 20;
      const nonSandboxBit = ct.nonSandbox ? 2 : 0;
      for (let bi = 0; bi < bucket.length; bi += 1) {
        const packed = bucket[bi];
        const sIdx = packed >>> 5;
        const val = PAIR_VALUE[rowOffset + (packed & 31)];
        const anchorBit = val >= .77 ? 1 : 0;
        const strongBit = val >= .65 ? 1 : 0;
        if (stamp[sIdx] !== gen) {
          stamp[sIdx] = gen;
          touched[touchedLen++] = sIdx;
          hitCount[sIdx] = 1;
          sumVal[sIdx] = val;
          flags[sIdx] = anchorBit | nonSandboxBit;
          strongCount[sIdx] = strongBit;
        } else {
          hitCount[sIdx] += 1;
          sumVal[sIdx] += val;
          flags[sIdx] |= anchorBit | nonSandboxBit;
          strongCount[sIdx] += strongBit;
        }
      }
    }

    let bestIdx = -1;
    let bestScore = -1;
    let preference = 0;
    for (let ti = 0; ti < touchedLen; ti += 1) {
      const sIdx = touched[ti];
      const c = hitCount[sIdx];
      if (c < 2) continue;
      const f = flags[sIdx];
      if ((f & 2) === 0) continue;
      // One defining tag must rank highly on both games. Two top source traits
      // can also match a hybrid game where both appear further down its list.
      if ((f & 1) === 0 && strongCount[sIdx] < 2) continue;
      const dir = sourceDir[sIdx];
      if (dir === 0 && bestIdx !== -1) {
        const upperSim = c <= 6 ? sumVal[sIdx] : (sumVal[sIdx] < 6 ? sumVal[sIdx] : 6);
        if (upperSim * sourceMult[sIdx] <= bestScore) continue;
      }
      const similarity = c <= 6 ? sumVal[sIdx] : topSixSimilarity(cTraits, sourceRanks[sIdx]);
      if (similarity < 1.5) continue;
      // Feedback only transfers across a strong match. A dislike cannot create a suggestion.
      if (dir) preference += dir * Math.min(1, similarity / 3);
      if (dir === -1) continue;
      const score = similarity * sourceMult[sIdx];
      if (bestIdx === -1 || score > bestScore) {
        bestIdx = sIdx;
        bestScore = score;
      }
    }

    if (bestIdx === -1) return null;
    return {
      source: sourceList[bestIdx],
      baseScore: bestScore * (1 + Math.max(-.8, Math.min(.5, preference * .45))),
      shared: sharedLabels(cTraits, sourceRanks[bestIdx]),
    };
  }

  function match(game: WishlistGame): SourceMatch | null {
    if (game.appId > 0) {
      const cached = matchCache.get(game.appId);
      if (cached && cached.name === game.name && cached.tags === game.tags) {
        return cached.hit;
      }
      const hit = evaluate(game);
      matchCache.set(game.appId, { name: game.name, tags: game.tags, hit });
      return hit;
    }
    return evaluate(game);
  }

  function rank(candidates: WishlistGame[]): Match[] {
    if (numSources === 0 || candidates.length === 0) return [];
    const matches: Match[] = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const game = candidates[i];
      const hit = match(game);
      if (hit) {
        matches.push({ game, source: hit.source, score: hit.baseScore, shared: hit.shared });
      }
    }
    if (matches.length <= 1) return matches;
    // Interleave strong picks from different interests without promoting weak matches to the top.
    const counts = new Map<number, number>();
    matches.sort((a, b) => b.score - a.score);
    for (let i = 0; i < matches.length; i += 1) {
      const m = matches[i];
      const count = counts.get(m.source.appId) ?? 0;
      m.score /= 1 + count * .25;
      counts.set(m.source.appId, count + 1);
    }
    return matches.sort((a, b) => b.score - a.score);
  }

  return { match, rank };
}

// Match against individual titles so unrelated wishlist interests never combine into a false match.
export function recommend(candidates: WishlistGame[], sources: Source[], feedback: Feedback[] = []): Match[] {
  return createRecommender(sources, feedback).rank(candidates);
}
