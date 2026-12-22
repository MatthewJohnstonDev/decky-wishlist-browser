import { useEffect, useRef } from "react";
import { useSessionField } from "./browserSession";
import type { WishlistGame } from "./types";

interface Options {
  /** The wishlist is on screen and no game's details cover it. */
  ready: boolean;
  /** Everything has loaded, so the deal history is about to update. */
  settled: boolean;
  newDeals: WishlistGame[];
  games: WishlistGame[];
  open: (game: WishlistGame) => void;
}

// Quick Access asks for a game's Deals & Details. Open it from New Deals so LB / RB page
// through the other new deals. The deal history updates shortly after the wishlist loads,
// so if the game isn't listed by then, open it from the wishlist instead.
export function useOpenDetailsRequest({ ready, settled, newDeals, games, open }: Options) {
  const [requested, setRequested] = useSessionField("openDetails");
  const openRef = useRef(open);
  openRef.current = open;
  const gamesRef = useRef(games);
  gamesRef.current = games;
  useEffect(() => {
    if (requested == null || !ready) return;
    const listed = newDeals.find(game => game.appId === requested);
    if (listed) {
      setRequested(null);
      openRef.current(listed);
      return;
    }
    if (!settled) return;
    const timer = setTimeout(() => {
      setRequested(null);
      const game = gamesRef.current.find(item => item.appId === requested);
      if (game) openRef.current(game);
    }, 2000);
    return () => clearTimeout(timer);
  }, [requested, ready, newDeals, settled]);
}
