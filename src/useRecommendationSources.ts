import { useEffect, useMemo, useRef, useState } from "react";
import { call } from "@decky/api";
import { createRecommender, playtimeWeights, type Feedback, type TasteGame } from "./discovery";
import { detectCurrentSteamId } from "./steamClient";
import { collectAppStoreOverviews, getAppStoreObject } from "./steamFamily";
import type { WishlistGame } from "./types";
import { uiStateCache } from "./uiStateCache";

const EMPTY_PLAYED: (TasteGame & { played: number })[] = [];

export function useRecommendationSources({
  personal, similar, needsItadKey, playtimeAccount, country, refreshNonce, wishlist, feedback,
}: {
  personal: boolean; similar?: WishlistGame; needsItadKey: boolean; playtimeAccount?: string;
  country: string; refreshNonce: number; wishlist: WishlistGame[]; feedback?: Feedback[];
}) {
  const libraryAccount = personal && !similar && !needsItadKey && playtimeAccount &&
    playtimeAccount === detectCurrentSteamId() ? playtimeAccount : undefined;
  // Ignore previous results immediately, even before effects run or if the new request fails.
  const playtimeScope = useMemo(() => ({ libraryAccount, country, refreshNonce }),
    [libraryAccount, country, refreshNonce]);
  const [playtimeResult, setPlaytimeResult] = useState<{
    scope: typeof playtimeScope; items: typeof EMPTY_PLAYED;
  } | null>(null);
  const played = playtimeResult?.scope === playtimeScope ? playtimeResult.items : EMPTY_PLAYED;
  useEffect(() => {
    const { libraryAccount, country } = playtimeScope;
    if (!libraryAccount) return;
    let cancelled = false;
    const weights = playtimeWeights(collectAppStoreOverviews(getAppStoreObject()));
    if (weights.size) {
      const weightSig = [...weights.entries()].map(([id, w]) => `${id}:${w.toFixed(3)}`).join(",");
      const cacheKey = `${libraryAccount}|${country}|${weightSig}`;
      const cached = uiStateCache.discoverySourcesCache.get(cacheKey);
      if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
        setPlaytimeResult({ scope: playtimeScope, items: cached.items });
        return;
      }
      void call<[number[], string], TasteGame[]>("get_discovery_sources", [...weights.keys()], country)
        .then(games => {
          if (!cancelled && libraryAccount === detectCurrentSteamId()) {
            const enriched = games.map(g => ({ ...g, played: weights.get(g.appId) ?? 0 }));
            if (uiStateCache.discoverySourcesCache.size >= 8) {
              uiStateCache.discoverySourcesCache.delete(uiStateCache.discoverySourcesCache.keys().next().value!);
            }
            uiStateCache.discoverySourcesCache.set(cacheKey, { at: Date.now(), items: enriched });
            setPlaytimeResult({ scope: playtimeScope, items: enriched });
          }
        }).catch(() => { /* Wishlist and feedback still work offline. */ });
    }
    return () => { cancelled = true; };
  }, [playtimeScope]);

  const prevWishlistSourcesRef = useRef<{ sig: string; list: WishlistGame[] }>({ sig: "", list: [] });
  const wishlistSources = useMemo(() => {
    const tagged = wishlist.filter(game => game.tags?.length);
    const sig = tagged.map(g => `${g.appId}:${g.name}:${g.priority}:${g.tags.join(",")}`).join("\n");
    if (sig === prevWishlistSourcesRef.current.sig) return prevWishlistSourcesRef.current.list;
    prevWishlistSourcesRef.current = { sig, list: tagged };
    return tagged;
  }, [wishlist]);

  const sources = useMemo(() => similar ? [similar] : [
    ...wishlistSources, ...played,
  ], [similar, wishlistSources, played]);
  const recommender = useMemo(
    () => (personal ? createRecommender(sources, similar ? undefined : feedback) : undefined),
    [personal, sources, similar, feedback]
  );
  return { played, sources, recommender };
}
