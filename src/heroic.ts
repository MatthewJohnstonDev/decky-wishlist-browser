import { call } from "@decky/api";
import { useEffect, useMemo, useState } from "react";
import { cleanTitle, titleKey } from "./discovery";
import type { WishlistGame, WishlistSettings } from "./types";

export type Libraries = Record<string, { status: "ready" | "missing" | "error"; updated?: number; titles: string[] }>;
export const stores = ["Epic", "GOG", "Amazon"];
export const heroicChanged = "dwb-heroic-changed";

export function readHeroic(account: string, alerts = false) {
  return call<[string, boolean], Libraries>("get_heroic_library", account, alerts);
}

// Only the complete title can count as owned. The looser discovery key is informational.
export function indexHeroic(libraries: Libraries) {
  const exact = new Map<string, Set<string>>();
  const editions = new Map<string, Set<string>>();
  function add(map: Map<string, Set<string>>, key: string, store: string) {
    if (!key) return;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(store);
  }
  for (const store of stores) {
    for (const name of libraries[store]?.titles ?? []) {
      add(exact, cleanTitle(name), store);
      add(editions, titleKey(name), store);
    }
  }
  const annotations = new WeakMap<WishlistGame, WishlistGame>();
  return {
    owns: (name: string) => exact.has(cleanTitle(name)),
    annotate(game: WishlistGame) {
      if (!exact.size) return game;
      const cached = annotations.get(game);
      if (cached) return cached;
      const owned = exact.get(cleanTitle(game.name));
      const other = [...(editions.get(titleKey(game.name)) ?? [])].filter(store => !owned?.has(store));
      const result = owned || other.length ? { ...game, ownedOn: [...(owned ?? [])], otherEditions: other } : game;
      annotations.set(game, result);
      return result;
    },
  };
}

export type HeroicIndex = ReturnType<typeof indexHeroic>;

export function useHeroic(account: string, settings: WishlistSettings, refresh: number) {
  const enabled = !!account && account === settings.heroicAccount;
  const [state, setState] = useState<{ account: string; libraries?: Libraries; failed?: boolean }>();
  useEffect(() => {
    if (!enabled) { setState(undefined); return; }
    let active = true;
    readHeroic(account).then(libraries => {
      if (active) setState({ account, libraries });
    }, () => { if (active) setState({ account, failed: true }); });
    return () => { active = false; };
  }, [enabled, account, refresh]);
  const result = enabled && state?.account === account ? state : undefined;
  const index = useMemo(() => indexHeroic(result?.libraries ?? {}), [result]);
  return { enabled, index, libraries: result?.libraries, failed: result?.failed };
}
