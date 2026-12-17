import { findModule } from "@decky/ui";
import { findSteamValue } from "./steamModules";
import type { SteamUserInterestState } from "./steamProtobuf";
import { detectCurrentSteamId } from "./steamTransport";

declare const SteamClient: any;

export type StoreAccountSnapshot = { account: string; gen: number };

const COUNTRY_CODE_TTL_MS = 10 * 60 * 1000;
const DYNAMIC_STORE_MISS_TTL_MS = 10_000;
const INTEREST_STATE_TTL_MS = 5 * 60 * 1000;

// Everything remembered about the signed-in account. Call syncStoreAccount before reading it.
export const accountCache = {
  // Bumped on every clear so a late response can't overwrite a fresh one.
  gen: 0,
  ignoredIds: new Set<number>(),
  ignoredFetchedAt: 0,
  interest: new Map<number, { state: SteamUserInterestState; fetchedAt: number }>(),
  webConfig: undefined as any,
};

let storeAccount: string | undefined;
let storeAccountGen = 0;
let cachedCountryCode: { code: string; fetchedAt: number } | null = null;
let cachedDynamicStoreSingleton: any | undefined;
let cachedDynamicStoreMissAt = 0;

export function clearSteamClientCaches(): void {
  accountCache.gen += 1;
  accountCache.interest.clear();
  accountCache.ignoredIds.clear();
  accountCache.ignoredFetchedAt = 0;
  // Force a fresh lookup but keep this account's last country as an offline fallback.
  if (cachedCountryCode) cachedCountryCode.fetchedAt = -Infinity;
}

export function syncStoreAccount(): string {
  const account = detectCurrentSteamId();
  if (storeAccount !== account) {
    clearSteamClientCaches();
    cachedCountryCode = null;
    accountCache.webConfig = undefined;
    cachedDynamicStoreSingleton = undefined;
    cachedDynamicStoreMissAt = 0;
    storeAccount = account;
    storeAccountGen += 1;
  }
  return account;
}

export function captureStoreAccount(): StoreAccountSnapshot {
  return { account: syncStoreAccount(), gen: storeAccountGen };
}

export function isCurrentStoreAccount(snapshot: StoreAccountSnapshot): boolean {
  return syncStoreAccount() === snapshot.account && storeAccountGen === snapshot.gen;
}

export function readCachedInterest(appId: number): SteamUserInterestState | undefined {
  const cached = accountCache.interest.get(appId);
  return cached && Date.now() - cached.fetchedAt < INTEREST_STATE_TTL_MS ? cached.state : undefined;
}

export async function detectCountryCode(): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const account = captureStoreAccount();
    const cacheGen = accountCache.gen;
    if (cachedCountryCode && Date.now() - cachedCountryCode.fetchedAt < COUNTRY_CODE_TTL_MS) {
      return cachedCountryCode.code;
    }
    let code: unknown;
    try {
      code = await SteamClient?.User?.GetIPCountry?.();
    } catch {
      // A failed lookup may also belong to a previous account.
    }
    if (!isCurrentStoreAccount(account)) continue;
    if (typeof code === "string" && /^[A-Za-z]{2}$/.test(code.trim())) {
      const normalized = code.trim().toUpperCase();
      if (accountCache.gen === cacheGen) {
        cachedCountryCode = { code: normalized, fetchedAt: Date.now() };
      }
      return normalized;
    }
    return cachedCountryCode?.code || "US";
  }
  return "US";
}

export function resolveDynamicStore(): any {
  // 1. Modern SteamUI CDynamicStore singleton (`CDynamicStore.Get()` in steamui bundles)
  if (cachedDynamicStoreSingleton !== undefined && cachedDynamicStoreSingleton !== null) {
    return cachedDynamicStoreSingleton;
  }
  if (
    cachedDynamicStoreSingleton === null &&
    Date.now() - cachedDynamicStoreMissAt < DYNAMIC_STORE_MISS_TTL_MS
  ) {
    return null;
  }
  try {
    const DynamicStoreClass = findSteamValue(
      (e: any) =>
        typeof e === "function" &&
        typeof e.Get === "function" &&
        typeof e.prototype?.UpdateAppIgnore === "function" &&
        typeof e.prototype?.BIsGameIgnored === "function"
    );
    if (DynamicStoreClass) {
      const inst = DynamicStoreClass.Get();
      if (inst && typeof inst === "object") {
        cachedDynamicStoreSingleton = inst;
        return inst;
      }
    }
  } catch {
    // Ignore
  }

  try {
    const inst = findSteamValue(
      (e: any) =>
        e &&
        typeof e === "object" &&
        typeof e.UpdateAppIgnore === "function" &&
        (typeof e.BIsGameIgnored === "function" || typeof e.BIsAppIgnored === "function")
    );
    if (inst && typeof inst === "object") {
      cachedDynamicStoreSingleton = inst;
      return inst;
    }
  } catch {
    // Ignore
  }

  // 2. Legacy global `window.dynamicStore`
  try {
    const direct = (window as any).dynamicStore ?? (globalThis as any).dynamicStore;
    if (direct && typeof direct === "object") {
      cachedDynamicStoreSingleton = direct;
      return direct;
    }
  } catch {
    // Ignore
  }

  // 3. Legacy module scan
  try {
    const mod = findModule(
      (m: any) =>
        m &&
        typeof m === "object" &&
        ("BIsAppWishlisted" in m || "m_setWishlistedApps" in m || "m_setOwnedApps" in m)
    );
    if (mod && typeof mod === "object") {
      if ("BIsAppWishlisted" in mod || "m_setOwnedApps" in mod || "m_setIgnoredApps" in mod) {
        cachedDynamicStoreSingleton = mod;
        return mod;
      }
      for (const val of Object.values(mod)) {
        if (
          val &&
          typeof val === "object" &&
          ("BIsAppWishlisted" in (val as any) ||
            "m_setOwnedApps" in (val as any) ||
            "m_setIgnoredApps" in (val as any))
        ) {
          cachedDynamicStoreSingleton = val;
          return val;
        }
      }
    }
  } catch {
    // Ignore
  }
  cachedDynamicStoreSingleton = null;
  cachedDynamicStoreMissAt = Date.now();
  return null;
}
