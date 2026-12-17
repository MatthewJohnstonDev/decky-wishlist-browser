import { findModule } from "@decky/ui";
import { accountCache, readCachedInterest, resolveDynamicStore, syncStoreAccount } from "./steamAccount";
import { collectAppStoreOverviews, getAppStoreObject, isOverviewSharedFromFamily } from "./steamFamily";
import type { WishlistGame } from "./types";
import { steamId64ToAccountId } from "./utils";

export function collectPositiveSteamAppIds(source: unknown, target: Set<number>): void {
  if (!source) return;
  const addId = (raw: unknown) => {
    const n = Number(raw);
    if (Number.isInteger(n) && n > 0 && n < 2147483648) {
      target.add(n);
    }
  };

  if (source instanceof Set) {
    source.forEach((v) => addId(v));
  } else if (source instanceof Map) {
    source.forEach((_v, k) => addId(k));
  } else if (Array.isArray(source)) {
    for (const v of source) {
      if (v && typeof v === "object") {
        addId((v as { appid?: unknown; appId?: unknown }).appid ?? (v as { appId?: unknown }).appId);
      } else {
        addId(v);
      }
    }
  } else if (typeof source === "object") {
    for (const key of Object.keys(source as Record<string, unknown>)) {
      addId(key);
    }
  }
}

export function readClientWishlistAppIds(): number[] {
  syncStoreAccount();
  const result = new Set<number>();

  const extractFromStore = (store: any) => {
    if (!store || typeof store !== "object") return;
    const readData = typeof store.ReadData === "function" ? store.ReadData() : null;
    const candidates = [
      store.m_setWishlistedApps,
      store.m_setWishlist,
      store.rgWishlist,
      typeof store.GetWishlistGamesInUserOrder === "function"
        ? store.GetWishlistGamesInUserOrder()
        : null,
      readData?.setWishlist,
      readData?.rgWishlistInOrder,
    ];
    for (const cand of candidates) {
      if (cand instanceof Set) {
        cand.forEach((v) => {
          const n = Number(v);
          if (Number.isInteger(n) && n > 0) result.add(n);
        });
      } else if (Array.isArray(cand)) {
        for (const v of cand) {
          const n = Number(v);
          if (Number.isInteger(n) && n > 0) result.add(n);
        }
      }
    }
  };

  try {
    extractFromStore(resolveDynamicStore());
  } catch {
    // Ignore
  }

  if (result.size === 0) {
    try {
      extractFromStore((window as any).dynamicStore);
    } catch {
      // Ignore
    }
  }

  if (result.size === 0) {
    try {
      const mod = findModule(
        (m: any) =>
          m &&
          typeof m === "object" &&
          ("BIsAppWishlisted" in m || "m_setWishlistedApps" in m)
      );
      extractFromStore(mod);
      if (mod && typeof mod === "object") {
        for (const val of Object.values(mod)) {
          extractFromStore(val);
        }
      }
    } catch {
      // Ignore module scan errors
    }
  }

  return Array.from(result);
}

// App IDs can differ between editions. Read names locally without uploading a library.
export function ownedSteamIds() {
  const ids = new Set<number>();
  syncStoreAccount();
  try {
    const store = resolveDynamicStore();
    collectPositiveSteamAppIds(store?.m_setOwnedApps, ids);
    collectPositiveSteamAppIds(store?.rgOwnedApps, ids);
    collectPositiveSteamAppIds(store?.ReadData?.()?.setOwnedApps, ids);
  } catch { /* The client may still be loading library data. */ }
  return ids;
}

// Steam's public wishlist and DynamicStore can both lag behind a purchase.
// Check the signed-in user's licenses without changing their Steam wishlist.
export function withoutPurchasedGames(games: WishlistGame[], account: string): WishlistGame[] {
  if (!account || account !== syncStoreAccount() || !games.length) return games;
  const owned = ownedSteamIds();
  const store = resolveDynamicStore();
  const library = getAppStoreObject();
  const accountId = steamId64ToAccountId(account);
  const remaining = games.filter(({ appId }) => {
    try {
      const overview = library?.GetAppOverviewByAppID?.(appId);
      if (overview?.BIsBorrowed?.() || overview?.BIsOwnedByAnotherUser?.() ||
          isOverviewSharedFromFamily(overview, accountId)) return true;
      if (readCachedInterest(appId)?.temporarilyOwned) return true;
      if (owned.has(appId) || store?.BOwnsApp?.(appId) || store?.BIsGameOwned?.(appId)) return false;
      // An installed game or a library entry alone can belong to another user.
      return !(overview?.BIsOwnedByCurrentUser?.() ?? overview?.BIsOwned?.());
    } catch {
      return true;
    }
  });
  return remaining.length === games.length ? games : remaining;
}

export function libraryTitles(includeFamily: boolean): string[] {
  const account = steamId64ToAccountId(syncStoreAccount());
  const names: string[] = [];
  const store = getAppStoreObject();
  const overviews = collectAppStoreOverviews(store);
  const seen = new Set<number>();
  const collect = (app: any) => {
    try {
      if (!app || (includeFamily && isOverviewSharedFromFamily(app, account))) return;
      const name = app.display_name || app.strDisplayName || app.name;
      if (typeof name === "string" && name.trim()) {
        names.push(name);
        seen.add(Number(app.appid ?? app.appId));
      }
    } catch { /* Some Steam overviews are unavailable during library hydration. */ }
  };
  overviews.forEach(collect);
  if (typeof store?.GetAppOverviewByAppID === "function") {
    const owned = new Set<number>();
    const dyn = resolveDynamicStore();
    collectPositiveSteamAppIds(dyn?.m_setOwnedApps, owned);
    collectPositiveSteamAppIds(dyn?.rgOwnedApps, owned);
    for (const id of owned) {
      if (seen.has(id)) continue;
      try { collect(store.GetAppOverviewByAppID(id)); } catch { /* Missing local title. */ }
    }
  }
  return names;
}

/**
 * Collect Steam AppIDs that the current user owns, has ignored, or has on their wishlist.
 * By default also excludes Steam Family shared games; pass `{ includeFamilyGames: true }`
 * to keep Steam Family games eligible (still excluding personally owned apps).
 */
export function readClientExcludedAppIds(
  extraWishlistIds: number[] = [],
  options?: { includeFamilyGames?: boolean; familyAppIds?: number[] }
): number[] {
  const account = syncStoreAccount();
  const excluded = new Set<number>();
  const includeFamilyGames = Boolean(options?.includeFamilyGames);
  const currentAccountId = steamId64ToAccountId(account);

  for (const id of extraWishlistIds) {
    if (Number.isInteger(id) && id > 0 && id < 2147483648) {
      excluded.add(id);
    }
  }

  if (!includeFamilyGames && Array.isArray(options?.familyAppIds)) {
    for (const id of options.familyAppIds) {
      if (Number.isInteger(id) && id > 0 && id < 2147483648) {
        excluded.add(id);
      }
    }
  }

  try {
    const dyn = resolveDynamicStore();
    if (dyn && typeof dyn === "object") {
      collectPositiveSteamAppIds(dyn.m_setOwnedApps, excluded);
      collectPositiveSteamAppIds(dyn.rgOwnedApps, excluded);
      collectPositiveSteamAppIds(dyn.m_setIgnoredApps, excluded);
      collectPositiveSteamAppIds(dyn.m_mapIgnoredApps, excluded);
      collectPositiveSteamAppIds(dyn.rgIgnoredApps, excluded);
      collectPositiveSteamAppIds(dyn.m_setWishlistedApps, excluded);
      collectPositiveSteamAppIds(dyn.m_setWishlist, excluded);
      collectPositiveSteamAppIds(dyn.rgWishlist, excluded);
      const readData = typeof dyn.ReadData === "function" ? dyn.ReadData() : null;
      if (readData && typeof readData === "object") {
        collectPositiveSteamAppIds(readData.setOwnedApps, excluded);
        collectPositiveSteamAppIds(readData.mapIgnoredApps, excluded);
        collectPositiveSteamAppIds(readData.setWishlist, excluded);
        collectPositiveSteamAppIds(readData.rgWishlistInOrder, excluded);
      }
    }
  } catch {
    // Ignore
  }

  accountCache.ignoredIds.forEach((aid) => excluded.add(aid));

  try {
    const appStore = getAppStoreObject();
    if (appStore && typeof appStore === "object") {
      const overviews = collectAppStoreOverviews(appStore);
      if (overviews.length > 0) {
        for (const ov of overviews) {
          const aid = Number(ov.appid ?? ov.appId ?? 0);
          if (!Number.isInteger(aid) || aid <= 0 || aid >= 2147483648) continue;
          if (includeFamilyGames && isOverviewSharedFromFamily(ov, currentAccountId)) {
            continue;
          }
          excluded.add(aid);
        }
      } else {
        collectPositiveSteamAppIds(appStore.allApps, excluded);
        collectPositiveSteamAppIds(appStore.m_mapApps, excluded);
      }
    }
  } catch {
    // Ignore
  }

  return Array.from(excluded);
}

/**
 * Build a fast exclusion checker that resolves Steam client stores and account ID
 * once per batch instead of repeating lookups for every card.
 */
export function createClientExclusionChecker(
  extraExcluded?: Set<number>,
  options?: { includeFamilyGames?: boolean }
): (appId: number) => boolean {
  const account = syncStoreAccount();
  const includeFamilyGames = Boolean(options?.includeFamilyGames);
  const dyn = resolveDynamicStore();
  const appStore = getAppStoreObject();
  const currentAccountId = includeFamilyGames ? steamId64ToAccountId(account) : 0;

  return (appId: number): boolean => {
    if (!Number.isInteger(appId) || appId <= 0) return false;
    if (extraExcluded?.has(appId)) return true;
    if (accountCache.ignoredIds.has(appId)) return true;

    if (dyn) {
      try {
        if (
          dyn.BOwnsApp?.(appId) ||
          dyn.BIsGameOwned?.(appId) ||
          dyn.BIsAppOwned?.(appId) ||
          dyn.BIsGameIgnored?.(appId) ||
          dyn.BIsAppIgnored?.(appId) ||
          dyn.BIsGameWishlisted?.(appId) ||
          dyn.BIsAppWishlisted?.(appId)
        ) {
          return true;
        }
      } catch {
        // Ignore
      }
    }

    if (appStore) {
      try {
        const ov = appStore.GetAppOverviewByAppID?.(appId);
        if (ov) {
          if (includeFamilyGames && isOverviewSharedFromFamily(ov, currentAccountId)) {
            return false;
          }
          return true;
        }
      } catch {
        // Ignore
      }
    }

    return false;
  };
}

export function isAppExcludedInClient(
  appId: number,
  extraExcluded?: Set<number>,
  options?: { includeFamilyGames?: boolean }
): boolean {
  return createClientExclusionChecker(extraExcluded, options)(appId);
}
