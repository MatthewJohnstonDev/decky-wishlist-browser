import type { Feedback } from "./discovery";
import type { DiscoverOrder, HotDealsSortMode, SortMode, WishlistFilters, WishlistGame } from "./types";

export type Selection = { filters: WishlistFilters } & (
  | { mode: "wishlist"; sort: SortMode }
  | { mode: "hot_deals"; sort: HotDealsSortMode; order?: DiscoverOrder; includeFamily: boolean }
);
export type Named = { id: string; name: string };
export type Collection = Named & { appIds: number[] };
export type Preset = Named & Selection;
export interface Organizer {
  feedback?: Feedback[];
  usePlaytime?: boolean;
  hiddenRecommendations?: string[];
  groups: Collection[];
  presets: Preset[];
}

export function storageKey(account: string): string {
  return "decky-wishlist-browser:collections:v1:" + (account || "local");
}

export function readOrganizer(key: string, strict = false): Organizer {
  const empty = { groups: [], presets: [] };
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return empty;
    const { groups, presets } = JSON.parse(raw);
    const named = (item: Named) => typeof item?.id === "string" && typeof item.name === "string";
    const valid: Organizer = {
      groups: Array.isArray(groups) ? groups.filter(g =>
        named(g) && Array.isArray(g.appIds) && g.appIds.every(Number.isSafeInteger)) : [],
      presets: Array.isArray(presets) ? presets.filter(p => named(p) &&
        (p.mode === "wishlist" || p.mode === "hot_deals") &&
        typeof p.sort === "string" && typeof p.filters?.searchQuery === "string") : [],
    };
    if (strict && (!Array.isArray(groups) || !Array.isArray(presets) ||
        valid.groups.length !== groups.length || valid.presets.length !== presets.length)) {
      throw new Error("Invalid saved collections");
    }
    return valid;
  } catch (error) {
    if (strict) throw error;
    return empty;
  }
}

export function toggleMembership(group: Collection, appId: number): Collection {
  return { ...group, appIds: group.appIds.includes(appId)
    ? group.appIds.filter(id => id !== appId) : [...group.appIds, appId] };
}

export function removeItem(data: Organizer, id: string): Organizer {
  return {
    ...data,
    groups: data.groups.filter(g => g.id !== id),
    presets: data.presets.filter(p => p.id !== id).map(p =>
      p.filters.collectionId === id ? { ...p, filters: { ...p.filters, collectionId: undefined } } : p),
  };
}

export function collectionGames(games: WishlistGame[], group?: Collection) {
  if (!group) return games;
  const ids = new Set(group.appIds);
  return games.filter(game => ids.has(game.appId));
}

export function randomGame(games: WishlistGame[]): WishlistGame | undefined {
  return games[Math.floor(Math.random() * games.length)];
}

export function smartPresets(current: Selection, defaults: WishlistFilters, itad: boolean) {
  const result: (Selection & { name: string })[] = [];
  const add = (name: string, options: Partial<WishlistFilters>, sort: SortMode) => {
    const filters = { ...defaults, ...options };
    if (current.mode === "wishlist") result.push({ mode: "wishlist", name, filters, sort });
    else result.push({ ...current, name, filters });
  };
  const onSaleOnly = current.mode === "wishlist";
  add("Bargain Bin", { maxPrice: 5, onSaleOnly }, "price_asc");
  add("Perfect for Deck", { deckVerifiedOnly: true, fullControllerOnly: true, minReviewPercent: 85 }, "reviews");
  add("Weekend Games", { lengthFilter: "short", onSaleOnly }, "hltb_asc");
  if (itad) add("Must Buy", { historicalLowOnly: true, minReviewPercent: 90 }, "deal_score");
  if (onSaleOnly) add("Already Available", { familyFilter: "only_family" }, "priority");
  add("Fresh Releases", { releaseDateFilter: "30d" }, "release_date");
  add("Hidden Gems", { reviewCountFilter: "under1000", minReviewPercent: 90 }, "reviews");
  return result;
}
