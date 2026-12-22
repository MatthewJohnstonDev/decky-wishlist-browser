import React from "react";
import { toaster } from "@decky/api";
import { showModal } from "@decky/ui";
import { GameDetailsPage } from "./GameDetailsPage";
import type { HeroicIndex } from "./heroic";
import { addAppToSteamWishlist, detectCurrentSteamId, ownedSteamIds } from "./steamClient";
import { StoreSearch, type SearchReturn } from "./StoreSearch";
import type { SteamFamilyLibrary, WishlistGame } from "./types";
import { uiStateCache } from "./uiStateCache";

interface Options {
  account: string;
  readOnly: boolean;
  country: string;
  heroic: HeroicIndex;
  familyLibrary: SteamFamilyLibrary;
  setDetailsPage: (page: React.ReactElement | null) => void;
  onAdded: (game: WishlistGame) => void;
  onSimilar: (game: WishlistGame) => void;
}

/** Open Steam Store search. Going back from a result's details returns to the same search. */
export function showStoreSearch(initial: string, options: Options, restore?: SearchReturn) {
  const { account, readOnly, country, heroic, familyLibrary, setDetailsPage, onAdded, onSimilar } = options;
  const add = async (game: WishlistGame) => {
    if (readOnly || !account || account !== detectCurrentSteamId()) return false;
    const ok = await addAppToSteamWishlist(game.appId).then(r => r.synced).catch(() => false);
    if (account !== detectCurrentSteamId()) return false;
    if (ok) onAdded(game);
    toaster.toast({ title: "Steam Wishlist", body: ok ? "Added " + game.name : "Couldn’t confirm " + game.name });
    return ok;
  };
  showModal(<StoreSearch restore={restore} initial={initial} country={country} games={uiStateCache.games}
    add={readOnly ? undefined : add}
    open={(item, query, context) => {
      const game = { ...heroic.annotate(item), familyCopies: familyLibrary.copiesByAppId[item.appId] };
      const back = () => {
        setDetailsPage(null);
        if (account === detectCurrentSteamId()) showStoreSearch(query, options, context);
      };
      const existing = uiStateCache.games.some(g => g.appId === item.appId);
      setDetailsPage(<GameDetailsPage game={game} games={[game]} country={country}
        familyName={familyLibrary.familyName} returnSection="Steam Store" returnTab={query}
        onAdd={readOnly || existing || ownedSteamIds().has(item.appId) ? undefined : g => { void add(g).then(back); }}
        onReturn={back} onLeave={() => setDetailsPage(null)} onSimilar={onSimilar}
        onHltbLoaded={() => {}} onMetacriticLoaded={() => {}} />);
    }} />);
}
