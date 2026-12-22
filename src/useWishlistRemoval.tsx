import React, { useCallback, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { toaster } from "@decky/api";
import { ConfirmModal, showModal } from "@decky/ui";
import { detectCurrentSteamId, removeAppFromSteamWishlist } from "./steamClient";
import type { WishlistGame } from "./types";

interface Options {
  account: string;
  readOnly: boolean;
  setGames: Dispatch<SetStateAction<WishlistGame[]>>;
  visibleGames: WishlistGame[];
  pendingRemoveFocusAppIdRef: MutableRefObject<number | null>;
}

/** Asks before removing a game from the Steam wishlist. Undefined for another account's wishlist. */
export function useWishlistRemoval({ account, readOnly, setGames, visibleGames, pendingRemoveFocusAppIdRef }: Options) {
  const removingAppIdsRef = useRef<Set<number>>(new Set());
  const visibleGamesRef = useRef(visibleGames);
  visibleGamesRef.current = visibleGames;

  const remove = useCallback(async (game: WishlistGame) => {
    if (account !== detectCurrentSteamId() || readOnly || removingAppIdsRef.current.has(game.appId)) return;
    removingAppIdsRef.current.add(game.appId);
    try {
      const res = await removeAppFromSteamWishlist(game.appId);
      if (res.synced) {
        if (account !== detectCurrentSteamId()) return;
        const currentVisible = visibleGamesRef.current;
        const idx = currentVisible.findIndex((g) => g.appId === game.appId);
        if (idx >= 0) {
          const neighbor = currentVisible[idx + 1] ?? currentVisible[idx - 1] ?? null;
          pendingRemoveFocusAppIdRef.current = neighbor ? neighbor.appId : null;
        }
        setGames(prev => prev.filter(g => g.appId !== game.appId));
        toaster.toast({
          title: "Wishlist Browser",
          body: `Removed "${game.name}" from your Steam Wishlist.`,
        });
      } else if (res.method !== "account_changed") {
        const detail = res.debug ? ` (${res.debug})` : "";
        toaster.toast({
          title: "Wishlist Browser",
          body: `Could not remove "${game.name}" from wishlist${detail}.`,
        });
      }
    } finally {
      removingAppIdsRef.current.delete(game.appId);
    }
  }, [account, readOnly]);

  const requestRemove = useCallback(
    (game: WishlistGame) => {
      if (removingAppIdsRef.current.has(game.appId)) return;
      showModal(
        <ConfirmModal
          strTitle="Remove from Wishlist?"
          strDescription={`Are you sure you want to remove "${game.name}" from your Steam Wishlist?`}
          strOKButtonText="Remove"
          strCancelButtonText="Cancel"
          bDestructiveWarning
          onOK={() => {
            void remove(game);
          }}
        />
      );
    },
    [remove]
  );
  return readOnly ? undefined : requestRemove;
}
