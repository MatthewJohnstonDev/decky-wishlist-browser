import { useEffect, useMemo, useRef } from "react";
import type { HeroicIndex } from "./heroic";
import { enrichFamilyCopyCountsForApps } from "./steamClient";
import type { SteamFamilyLibrary } from "./types";
import type { useWishlistData } from "./useWishlistData";
import { withFamilyCopies } from "./utils";

type Options = Pick<ReturnType<typeof useWishlistData>,
  "games" | "loading" | "familyLibrary" | "setFamilyLibrary" | "familyEnrichedAppIdsRef"> & { heroic: HeroicIndex };

/** The wishlist with Steam Family copies and Heroic ownership filled in. */
export function useFamilyGames({
  games, loading, familyLibrary, setFamilyLibrary, familyEnrichedAppIdsRef, heroic,
}: Options) {
  // Metadata updates replace the games array. Keep the same IDs array until the games themselves change.
  const prevWishlistAppIdsRef = useRef<number[]>([]);
  const wishlistAppIds = useMemo(() => {
    const prev = prevWishlistAppIdsRef.current;
    if (prev.length === games.length && games.every((game, i) => game.appId === prev[i])) return prev;
    const next = games.map((g) => g.appId);
    prevWishlistAppIdsRef.current = next;
    return next;
  }, [games]);

  const gamesWithFamily = useMemo(() => games.map(game => {
    const annotated = heroic.annotate(game);
    const copies = familyLibrary.copiesByAppId[game.appId] ?? annotated.familyCopies ?? 0;
    return withFamilyCopies(annotated, copies);
  }), [games, familyLibrary.copiesByAppId, heroic]);

  const familyLibraryRef = useRef(familyLibrary);
  familyLibraryRef.current = familyLibrary;

  // Enrich copy counts via SteamClient.FamilySharing.GetAvailableLenders only once per appId
  useEffect(() => {
    if (loading || wishlistAppIds.length === 0 || !familyLibrary.inFamily) return;
    const uncheckedIds = wishlistAppIds.filter((id) => !familyEnrichedAppIdsRef.current.has(id));
    if (uncheckedIds.length === 0) return;
    for (const id of uncheckedIds) {
      familyEnrichedAppIdsRef.current.add(id);
    }

    let cancelled = false;
    const baseLib = familyLibraryRef.current;
    enrichFamilyCopyCountsForApps(uncheckedIds, baseLib)
      .then((enriched) => {
        if (cancelled) return;
        const currentCopies = familyLibraryRef.current.copiesByAppId;
        const changed = Object.entries(enriched).some(
          ([k, v]) => currentCopies[Number(k)] !== v
        );
        if (changed) {
          setFamilyLibrary((prev) => {
            const next: SteamFamilyLibrary = {
              ...prev,
              inFamily: prev.inFamily || Object.keys(enriched).length > 0,
              copiesByAppId: { ...prev.copiesByAppId, ...enriched },
            };
            return next;
          });
        }
      })
      .catch(() => {
        // Non-fatal family enrichment failure
      });
    return () => {
      cancelled = true;
    };
  }, [loading, wishlistAppIds, familyLibrary.inFamily]);

  return { wishlistAppIds, gamesWithFamily };
}
