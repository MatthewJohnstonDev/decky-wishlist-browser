import { call } from "@decky/api";
import { withoutPurchasedGames } from "./steamClient";
import type { WishlistResponse } from "./types";

export async function requestWishlist(account: string, country: string, clientIds: number[], force: boolean) {
  const response = await call<[string, string, number[], boolean], WishlistResponse>(
    "get_wishlist", account, country, clientIds, force
  );
  // An override may point at someone else's public wishlist.
  if (!account || response.status !== "ok" || response.steamId !== account) return response;
  const items = withoutPurchasedGames(response.items, account);
  return items === response.items ? response : { ...response, items, totalCount: items.length };
}
