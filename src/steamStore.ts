import { findModule, Navigation } from "@decky/ui";
import { findSteamValue } from "./steamModules";
import { detectCurrentSteamId, resolveServiceTransport, resolveProtoMsgClass, resolveProtoClassByName } from "./steamTransport";
import { getAppStoreObject, isOverviewSharedFromFamily, collectAppStoreOverviews } from "./steamFamily";
import {
  decodeSteamIgnoreListProtobuf,
  decodeSteamInterestStateProtobuf,
  encodeSteamAppIdProtobuf,
  type SteamUserInterestState,
} from "./steamProtobuf";
import { steamId64ToAccountId } from "./utils";
import type { WishlistGame } from "./types";

declare const App: any;
declare const SteamClient: any;

export async function detectCountryCode(): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const account = captureStoreAccount();
    const cacheGen = storeCacheGen;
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
      if (storeCacheGen === cacheGen) {
        cachedCountryCode = { code: normalized, fetchedAt: Date.now() };
      }
      return normalized;
    }
    return cachedCountryCode?.code || "US";
  }
  return "US";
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

function collectPositiveSteamAppIds(source: unknown, target: Set<number>): void {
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

let cachedDynamicStoreSingleton: any | undefined;
let cachedDynamicStoreMissAt = 0;
const DYNAMIC_STORE_MISS_TTL_MS = 10_000;

function resolveDynamicStore(): any {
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
      const interest = interestStateCache.get(appId);
      if (interest?.state.temporarilyOwned && Date.now() - interest.fetchedAt < INTEREST_STATE_TTL_MS) return true;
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

  cachedSteamIgnoredSet.forEach((aid) => excluded.add(aid));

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
    if (cachedSteamIgnoredSet.has(appId)) return true;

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

export function openSteamStorePage(appId: number): void {
  const url = `https://store.steampowered.com/app/${appId}/`;
  try {
    Navigation.NavigateToSteamWeb(url);
  } catch {
    try {
      Navigation.NavigateToExternalWeb(url);
    } catch {
      // Ignore
    }
  }
}

export function openWebUrl(url: string): void {
  if (!url) return;
  try {
    Navigation.NavigateToSteamWeb(url);
  } catch {
    try {
      Navigation.NavigateToExternalWeb(url);
    } catch {
      // Ignore
    }
  }
}

export function openPersonalCalendarWeb(): void {
  openWebUrl("https://store.steampowered.com/personalcalendar");
}

function isSteamActionSuccess(res: any): boolean {
  if (res === true || res === 1) return true;
  if (res && typeof res === "object") {
    if (typeof res.BSuccess === "function" && res.BSuccess()) return true;
    if (typeof res.GetEResult === "function" && Number(res.GetEResult()) === 1) return true;
    if (res.success === true || res.success === 1 || res.success === "true") return true;
    if (res.bSuccess === true || res.result === 1 || res.eresult === 1) return true;
    if (typeof res.wishlistCount === "number" || typeof res.wishlist_count === "number") return true;
  }
  return false;
}

let cachedWebConfig: any | undefined;
let cachedCountryCode: { code: string; fetchedAt: number } | null = null;
const COUNTRY_CODE_TTL_MS = 10 * 60 * 1000;

class EmptyIgnoreListRequestProto {
  getClassName(): string {
    return "CStorePreferences_GetIgnoreList_Request";
  }
  serializeBinary(): Uint8Array {
    return new Uint8Array(0);
  }
  serializeBase64String(): string {
    return "";
  }
  toObject(): Record<string, unknown> {
    return {};
  }
  static fromObject(): EmptyIgnoreListRequestProto {
    return new EmptyIgnoreListRequestProto();
  }
}

class RawSteamResponseProto {
  rawBytes: Uint8Array;
  constructor(bytes?: unknown) {
    this.rawBytes = toUint8Array(bytes);
  }
  getClassName(): string {
    return "RawSteamResponseProto";
  }
  serializeBinary(): Uint8Array {
    return this.rawBytes;
  }
  serializeBase64String(): string {
    return bytesToBase64(this.rawBytes);
  }
  toObject(): Record<string, unknown> {
    return {};
  }
  static deserializeBinary(bytes: unknown): RawSteamResponseProto {
    return new RawSteamResponseProto(bytes);
  }
  static deserializeBinaryFromReader(
    msg: RawSteamResponseProto,
    reader: any
  ): RawSteamResponseProto {
    try {
      const buf =
        reader?.decoder_?.bytes_ ??
        reader?.m_rgBuffer ??
        reader?.getBuffer?.() ??
        null;
      if (buf) {
        msg.rawBytes = toUint8Array(buf);
      }
      if (typeof reader?.nextField === "function") {
        while (reader.nextField()) {
          if (typeof reader.isEndGroup === "function" && reader.isEndGroup()) break;
          reader.skipField?.();
        }
      }
    } catch {
      // Ignore reader inspection errors
    }
    return msg;
  }
  static M(): Record<string, unknown> {
    return { proto: RawSteamResponseProto, fields: {} };
  }
  static fromObject(): RawSteamResponseProto {
    return new RawSteamResponseProto();
  }
}

let cachedWishlistService: any | undefined;
let cachedStoreService: any | undefined;
let cachedStorePreferencesService: any | undefined;
const STEAM_IGNORE_LIST_TTL_MS = 5 * 60 * 1000;
const INTEREST_STATE_TTL_MS = 5 * 60 * 1000;
let cachedSteamIgnoredFetchedAt = 0;
const cachedSteamIgnoredSet = new Set<number>();
const interestStateCache = new Map<number, { state: SteamUserInterestState; fetchedAt: number }>();
type StoreAccountSnapshot = { account: string; gen: number };
let storeAccount: string | undefined;
let storeAccountGen = 0;
let storeCacheGen = 0;

export function clearSteamClientCaches(): void {
  storeCacheGen += 1;
  interestStateCache.clear();
  cachedSteamIgnoredSet.clear();
  cachedSteamIgnoredFetchedAt = 0;
  // Force a fresh lookup but keep this account's last country as an offline fallback.
  if (cachedCountryCode) cachedCountryCode.fetchedAt = -Infinity;
}

function syncStoreAccount(): string {
  const account = detectCurrentSteamId();
  if (storeAccount !== account) {
    clearSteamClientCaches();
    cachedCountryCode = null;
    cachedWebConfig = undefined;
    cachedDynamicStoreSingleton = undefined;
    cachedDynamicStoreMissAt = 0;
    storeAccount = account;
    storeAccountGen += 1;
  }
  return account;
}

function captureStoreAccount(): StoreAccountSnapshot {
  return { account: syncStoreAccount(), gen: storeAccountGen };
}

function isCurrentStoreAccount(snapshot: StoreAccountSnapshot): boolean {
  return syncStoreAccount() === snapshot.account && storeAccountGen === snapshot.gen;
}

function accountChangedResult(): { synced: false; method: string; debug: string } {
  return { synced: false, method: "account_changed", debug: "account_changed" };
}

function resolveSteamWishlistService(): any {
  if (cachedWishlistService !== undefined) {
    return cachedWishlistService;
  }
  cachedWishlistService = findSteamValue(e =>
    typeof e === "object" &&
    typeof e?.AddToWishlist === "function" &&
    typeof e.RemoveFromWishlist === "function"
  );
  return cachedWishlistService;
}

function resolveSteamStoreService(): any {
  if (cachedStoreService !== undefined) {
    return cachedStoreService;
  }
  cachedStoreService = findSteamValue(e =>
    typeof e === "object" && typeof e?.GetUserGameInterestState === "function"
  );
  return cachedStoreService;
}

function resolveSteamStorePreferencesService(): any {
  if (cachedStorePreferencesService !== undefined) {
    return cachedStorePreferencesService;
  }
  cachedStorePreferencesService = findSteamValue(e =>
    typeof e === "object" && typeof e?.GetIgnoreList === "function"
  );
  return cachedStorePreferencesService;
}

/**
 * Fetch the signed-in user's Steam Store ignore list via Steam's authenticated CM RPC
 * (`StorePreferences.GetIgnoreList#1`) plus any locally loaded DynamicStore entries.
 */
export async function fetchSteamIgnoredAppIds(forceRefresh = false): Promise<number[]> {
  const account = captureStoreAccount();
  const cacheGen = storeCacheGen;
  if (
    !forceRefresh &&
    cachedSteamIgnoredFetchedAt > 0 &&
    Date.now() - cachedSteamIgnoredFetchedAt < STEAM_IGNORE_LIST_TTL_MS
  ) {
    return Array.from(cachedSteamIgnoredSet);
  }

  const nextSet = new Set<number>();

  // Kick off DynamicStore lazy hydration in the background if available
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      if (typeof dyn.BIsLoaded === "function" && !dyn.BIsLoaded() && typeof dyn.HintLoad === "function") {
        void Promise.resolve(dyn.HintLoad()).catch(() => {});
      }
      const readData = typeof dyn.ReadData === "function" ? dyn.ReadData() : null;
      collectPositiveSteamAppIds(readData?.mapIgnoredApps, nextSet);
      collectPositiveSteamAppIds(dyn.m_setIgnoredApps, nextSet);
      collectPositiveSteamAppIds(dyn.m_mapIgnoredApps, nextSet);
      collectPositiveSteamAppIds(dyn.rgIgnoredApps, nextSet);
    }
  } catch {
    // Ignore DynamicStore read errors
  }

  try {
    const transport = resolveServiceTransport();
    const ProtoMsgClass = resolveProtoMsgClass();
    if (transport && typeof transport.SendMsg === "function" && ProtoMsgClass) {
      if (typeof transport.MakeReady === "function") {
        await transport.MakeReady();
      }
      if (!isCurrentStoreAccount(account)) return [];
      const prefSvc = resolveSteamStorePreferencesService();
      const RealReqClass = resolveProtoClassByName("CStorePreferences_GetIgnoreList_Request");
      const RealRespClass = resolveProtoClassByName("CStorePreferences_GetIgnoreList_Response");

      const reqMsg = ProtoMsgClass.Init(RealReqClass || EmptyIgnoreListRequestProto);
      const resp =
        prefSvc && RealReqClass
          ? await prefSvc.GetIgnoreList(transport, reqMsg)
          : await transport.SendMsg(
              "StorePreferences.GetIgnoreList#1",
              reqMsg,
              RealRespClass || RawSteamResponseProto,
              { bConstMethod: true, ePrivilege: 1 }
            );
      const eresult = typeof resp?.GetEResult === "function" ? Number(resp.GetEResult()) : null;
      if (resp?.BSuccess?.() || eresult === 1) {
        const body = typeof resp?.Body === "function" ? resp.Body() : null;
        const rawEntries =
          typeof body?.ignore_list === "function"
            ? body.ignore_list()
            : body?.toObject?.()?.ignore_list ?? null;
        if (Array.isArray(rawEntries)) {
          for (const entry of rawEntries) {
            const aid = Number(
              typeof entry?.appid === "function" ? entry.appid() : entry?.appid ?? 0
            );
            if (Number.isInteger(aid) && aid > 0 && aid < 2147483648) {
              nextSet.add(aid);
            }
          }
        } else {
          const rawBytes =
            body?.rawBytes instanceof Uint8Array
              ? body.rawBytes
              : typeof body?.serializeBinary === "function"
                ? toUint8Array(body.serializeBinary())
                : null;
          if (rawBytes && rawBytes.length > 0) {
            for (const aid of decodeSteamIgnoreListProtobuf(rawBytes)) {
              nextSet.add(aid);
            }
          }
        }
        if (!isCurrentStoreAccount(account)) return [];
        if (storeCacheGen === cacheGen) {
          cachedSteamIgnoredSet.clear();
          nextSet.forEach((aid) => cachedSteamIgnoredSet.add(aid));
          cachedSteamIgnoredFetchedAt = Date.now();
        }
      }
    }
  } catch {
    // Non-fatal: fall back to DynamicStore / per-card GetUserGameInterestState
  }

  if (!isCurrentStoreAccount(account)) return [];
  if (storeCacheGen !== cacheGen) {
    return cachedSteamIgnoredFetchedAt > 0
      ? Array.from(cachedSteamIgnoredSet)
      : Array.from(nextSet);
  }
  if (cachedSteamIgnoredFetchedAt === 0 && nextSet.size > 0) {
    nextSet.forEach((aid) => cachedSteamIgnoredSet.add(aid));
  }

  return Array.from(cachedSteamIgnoredSet);
}

function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) return new Uint8Array(data);
  return new Uint8Array(0);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return typeof btoa === "function" ? btoa(binary) : "";
}

function buildAppIdRequestMsg(
  ProtoMsgClass: any,
  methodName: string,
  appId: number,
  preferredProtoName?: string
): any {
  if (preferredProtoName) {
    const RealReqClass = resolveProtoClassByName(preferredProtoName);
    if (RealReqClass) {
      try {
        const msg = ProtoMsgClass.Init(RealReqClass);
        const body = typeof msg?.Body === "function" ? msg.Body() : null;
        if (typeof body?.set_appid === "function") {
          body.set_appid(appId);
          return msg;
        }
      } catch {
        // Fall back to synthetic AppIdRequestProto
      }
    }
  }

  const encoded = encodeSteamAppIdProtobuf(appId);
  class AppIdRequestProto {
    getClassName(): string {
      return preferredProtoName || methodName;
    }
    serializeBinary(): Uint8Array {
      return encoded;
    }
    serializeBase64String(): string {
      return bytesToBase64(encoded);
    }
    toObject(): Record<string, unknown> {
      return { appid: appId };
    }
    static fromObject(): AppIdRequestProto {
      return new AppIdRequestProto();
    }
  }

  return ProtoMsgClass.Init(AppIdRequestProto);
}

async function sendSteamAppIdServiceMsg(
  methodName: string,
  appId: number,
  options?: {
    reqProtoName?: string;
    respProtoName?: string;
    allowNoResponseClass?: boolean;
    serviceCall?: (transport: any, reqMsg: any) => Promise<any>;
    expectedAccount?: StoreAccountSnapshot;
  }
): Promise<{
  ok: boolean;
  body: any;
  rawBytes: Uint8Array | null;
  eresult: number | null;
  detail: string;
}> {
  const transport = resolveServiceTransport();
  const ProtoMsgClass = resolveProtoMsgClass();
  if (!transport || typeof transport.SendMsg !== "function") {
    return { ok: false, body: null, rawBytes: null, eresult: null, detail: "no_transport" };
  }
  if (!ProtoMsgClass) {
    return { ok: false, body: null, rawBytes: null, eresult: null, detail: "no_protomsg" };
  }

  const realRespClass = options?.respProtoName
    ? resolveProtoClassByName(options.respProtoName)
    : null;
  const noResponseClass =
    !realRespClass && options?.allowNoResponseClass
      ? resolveProtoClassByName("NoResponse")
      : null;
  const ResponseClass = realRespClass || noResponseClass || RawSteamResponseProto;

  try {
    if (typeof transport.MakeReady === "function") {
      await transport.MakeReady();
    }
    if (options?.expectedAccount && !isCurrentStoreAccount(options.expectedAccount)) {
      return { ok: false, body: null, rawBytes: null, eresult: null, detail: "account_changed" };
    }
    const reqMsg = buildAppIdRequestMsg(ProtoMsgClass, methodName, appId, options?.reqProtoName);
    const resp = options?.serviceCall
      ? await options.serviceCall(transport, reqMsg)
      : await transport.SendMsg(methodName, reqMsg, ResponseClass, { ePrivilege: 1 });
    const eresult = typeof resp?.GetEResult === "function" ? Number(resp.GetEResult()) : null;
    const ok = Boolean(resp?.BSuccess?.() || eresult === 1);
    const body = typeof resp?.Body === "function" ? resp.Body() : null;
    const rawBytes =
      body?.rawBytes instanceof Uint8Array
        ? body.rawBytes
        : typeof body?.serializeBinary === "function"
          ? toUint8Array(body.serializeBinary())
          : null;
    return {
      ok,
      body,
      rawBytes,
      eresult,
      detail: ok ? "ok" : `er=${eresult ?? "null"}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      body: null,
      rawBytes: null,
      eresult: null,
      detail: `err:${msg.slice(0, 48)}`,
    };
  }
}

/**
 * Query Steam's authenticated `Store.GetUserGameInterestState#1` RPC for an app's
 * authoritative owned / wishlisted / ignored status for the signed-in user.
 */
export async function fetchSteamUserGameInterestState(
  appId: number,
  opts?: { bypassCache?: boolean }
): Promise<SteamUserInterestState | null> {
  if (!Number.isInteger(appId) || appId <= 0) return null;
  const account = captureStoreAccount();
  const cacheGen = storeCacheGen;
  if (!opts?.bypassCache) {
    const cached = interestStateCache.get(appId);
    if (cached && Date.now() - cached.fetchedAt < INTEREST_STATE_TTL_MS) {
      return cached.state;
    }
    if (cached) {
      interestStateCache.delete(appId);
    }
  }

  const storeSvc = resolveSteamStoreService();
  const res = await sendSteamAppIdServiceMsg("Store.GetUserGameInterestState#1", appId, {
    reqProtoName: "CStore_GetUserGameInterestState_Request",
    respProtoName: "CStore_GetUserGameInterestState_Response",
    expectedAccount: account,
    serviceCall: storeSvc
      ? (transport, reqMsg) => storeSvc.GetUserGameInterestState(transport, reqMsg)
      : undefined,
  });
  if (!res.ok) {
    return null;
  }

  let state: SteamUserInterestState | null = null;
  if (
    res.body &&
    (typeof res.body.owned === "function" ||
      typeof res.body.wishlist === "function" ||
      typeof res.body.ignored === "function")
  ) {
    state = {
      owned: Boolean(res.body.owned?.()),
      wishlist: Boolean(res.body.wishlist?.()),
      ignored: Boolean(res.body.ignored?.()),
      temporarilyOwned: Boolean(res.body.temporarily_owned?.()),
    };
  } else if (res.rawBytes) {
    state = decodeSteamInterestStateProtobuf(res.rawBytes);
  }

  if (!state) {
    return null;
  }

  if (!isCurrentStoreAccount(account)) return null;
  if (storeCacheGen !== cacheGen) return state;
  if (interestStateCache.size >= 2000) interestStateCache.delete(interestStateCache.keys().next().value!);
  interestStateCache.set(appId, { state, fetchedAt: Date.now() });

  if (state.ignored) {
    cachedSteamIgnoredSet.add(appId);
  } else {
    cachedSteamIgnoredSet.delete(appId);
  }

  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      if (state.owned) dyn.m_setOwnedApps?.add?.(appId);
      if (state.wishlist) dyn.m_setWishlistedApps?.add?.(appId);
      if (state.ignored) {
        dyn.m_setIgnoredApps?.add?.(appId);
        if (dyn.m_mapIgnoredApps instanceof Map) {
          dyn.m_mapIgnoredApps.set(appId, 0);
        }
      }
    }
  } catch {
    // Ignore read-only client store collections
  }

  return state;
}

async function resolveSteamWebSessionId(): Promise<string> {
  // 1. Cookie (`sessionid=...`) — same source SteamUI's own `he()` helper reads
  try {
    const cookieStr = typeof document !== "undefined" ? String(document.cookie || "") : "";
    const match = cookieStr.match(/(?:^|;\s*)sessionid=([^;]+)/);
    if (match && match[1]) {
      return decodeURIComponent(match[1]).trim();
    }
  } catch {
    // Ignore cookie read errors
  }

  // 2. SteamUI Config object (`STORE_BASE_URL` + `SESSIONID`)
  try {
    if (cachedWebConfig === undefined) {
      cachedWebConfig =
        findSteamValue(
          (e: any) =>
            e &&
            typeof e === "object" &&
            typeof e.STORE_BASE_URL === "string" &&
            typeof e.SESSIONID === "string" &&
            e.SESSIONID.length > 0
        ) ?? null;
    }
    if (cachedWebConfig && typeof cachedWebConfig.SESSIONID === "string" && cachedWebConfig.SESSIONID.trim()) {
      return cachedWebConfig.SESSIONID.trim();
    }
  } catch {
    // Ignore
  }

  // 3. Global `g_sessionID` or legacy `SteamClient.URL.GetWebSessionID`
  try {
    const gSid = (window as any).g_sessionID ?? (globalThis as any).g_sessionID;
    if (typeof gSid === "string" && gSid.trim()) {
      return gSid.trim();
    }
  } catch {
    // Ignore
  }

  try {
    const sid = await SteamClient?.URL?.GetWebSessionID?.();
    if (typeof sid === "string" && sid.trim()) {
      return sid.trim();
    }
  } catch {
    // Ignore
  }

  return "";
}

function markAppIgnoredLocally(
  appId: number,
  steamReason: number,
  expectedAccount?: StoreAccountSnapshot
): boolean {
  if (expectedAccount) {
    if (!isCurrentStoreAccount(expectedAccount)) return false;
  } else {
    syncStoreAccount();
  }
  interestStateCache.set(appId, {
    state: {
      owned: false,
      wishlist: false,
      ignored: true,
      temporarilyOwned: false,
    },
    fetchedAt: Date.now(),
  });
  cachedSteamIgnoredSet.add(appId);
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      dyn.m_setIgnoredApps?.add?.(appId);
      if (dyn.m_mapIgnoredApps instanceof Map) {
        dyn.m_mapIgnoredApps.set(appId, steamReason);
      }
    }
  } catch {
    // Ignore read-only collections
  }
  return true;
}

function markAppUnignoredLocally(
  appId: number,
  expectedAccount?: StoreAccountSnapshot
): boolean {
  if (expectedAccount) {
    if (!isCurrentStoreAccount(expectedAccount)) return false;
  } else {
    syncStoreAccount();
  }
  interestStateCache.delete(appId);
  cachedSteamIgnoredSet.delete(appId);
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      dyn.m_setIgnoredApps?.delete?.(appId);
      if (dyn.m_mapIgnoredApps instanceof Map) {
        dyn.m_mapIgnoredApps.delete(appId);
      }
    }
  } catch {
    // Ignore read-only collections
  }
  return true;
}

function markAppWishlistedLocally(
  appId: number,
  expectedAccount?: StoreAccountSnapshot
): boolean {
  if (expectedAccount) {
    if (!isCurrentStoreAccount(expectedAccount)) return false;
  } else {
    syncStoreAccount();
  }
  interestStateCache.set(appId, {
    state: {
      owned: false,
      wishlist: true,
      ignored: false,
      temporarilyOwned: false,
    },
    fetchedAt: Date.now(),
  });
  try {
    resolveDynamicStore()?.m_setWishlistedApps?.add?.(appId);
  } catch {
    // Ignore read-only collections
  }
  return true;
}

function markAppRemovedFromWishlistLocally(
  appId: number,
  expectedAccount?: StoreAccountSnapshot
): boolean {
  if (expectedAccount) {
    if (!isCurrentStoreAccount(expectedAccount)) return false;
  } else {
    syncStoreAccount();
  }
  const prev = interestStateCache.get(appId)?.state;
  interestStateCache.set(appId, {
    state: {
      owned: prev?.owned ?? false,
      wishlist: false,
      ignored: prev?.ignored ?? false,
      temporarilyOwned: prev?.temporarilyOwned ?? false,
    },
    fetchedAt: Date.now(),
  });
  try {
    resolveDynamicStore()?.m_setWishlistedApps?.delete?.(appId);
  } catch {
    // Ignore read-only collections
  }
  return true;
}

async function verifyWishlistInterestState(
  appId: number,
  expectedWishlisted: boolean,
  allowPropagationRetry: boolean,
  expectedAccount: StoreAccountSnapshot
): Promise<boolean> {
  if (!isCurrentStoreAccount(expectedAccount)) return false;
  const first = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (!isCurrentStoreAccount(expectedAccount)) return false;
  if (first && first.wishlist === expectedWishlisted) return true;
  if (!allowPropagationRetry || first === null) return false;
  await new Promise((resolve) => setTimeout(resolve, 250));
  if (!isCurrentStoreAccount(expectedAccount)) return false;
  const second = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (!isCurrentStoreAccount(expectedAccount)) return false;
  return Boolean(second && second.wishlist === expectedWishlisted);
}

/**
 * Attempt to remove an app from the user's Steam Wishlist via Steam's authenticated
 * CM ServiceTransport (`Wishlist.RemoveFromWishlist#1`), dynamicStore, or store web session.
 * Returns `{ synced: true }` when Steam confirmed or accepted the update.
 */
export async function removeAppFromSteamWishlist(
  appId: number
): Promise<{ synced: boolean; method: string; debug?: string }> {
  if (!Number.isInteger(appId) || appId <= 0) {
    return { synced: false, method: "invalid", debug: "invalid_appid" };
  }

  const account = captureStoreAccount();
  const trace: string[] = [];

  // 1. Direct authenticated Steam CM RPC (`Wishlist.RemoveFromWishlist#1`)
  const wishlistSvc = resolveSteamWishlistService();
  const cmRes = await sendSteamAppIdServiceMsg("Wishlist.RemoveFromWishlist#1", appId, {
    reqProtoName: "CWishlist_RemoveFromWishlist_Request",
    respProtoName: "CWishlist_RemoveFromWishlist_Response",
    allowNoResponseClass: true,
    expectedAccount: account,
    serviceCall: wishlistSvc
      ? (transport, reqMsg) => wishlistSvc.RemoveFromWishlist(transport, reqMsg)
      : undefined,
  });
  if (!isCurrentStoreAccount(account)) {
    return accountChangedResult();
  }
  if (cmRes.ok) {
    markAppRemovedFromWishlistLocally(appId, account);
    return { synced: true, method: wishlistSvc ? "cm_wishlist_svc" : "cm_wishlist_raw" };
  }
  trace.push(`cm=${cmRes.detail}`);

  // 2. Fallback: Steam dynamicStore methods if loaded in this context
  let dynTried = false;
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      const candidates: Array<{ name: string; fn?: (...args: any[]) => any; args: any[] }> = [
        { name: "UpdateAppWishlist", fn: dyn.UpdateAppWishlist, args: [appId, false] },
        { name: "RemoveFromWishlist", fn: dyn.RemoveFromWishlist, args: [appId] },
        { name: "SetAppWishlisted", fn: dyn.SetAppWishlisted, args: [appId, false] },
        { name: "ModifyWishlist", fn: dyn.ModifyWishlist, args: [appId, false] },
      ];
      for (const cand of candidates) {
        if (typeof cand.fn === "function") {
          if (!isCurrentStoreAccount(account)) return accountChangedResult();
          dynTried = true;
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            const confirmedGone =
              typeof dyn.BIsAppWishlisted === "function" && !dyn.BIsAppWishlisted(appId);
            if (isSteamActionSuccess(res) || confirmedGone) {
              markAppRemovedFromWishlistLocally(appId, account);
              return { synced: true, method: cand.name };
            }
            trace.push(`dyn:${cand.name}=${typeof res}`);
          } catch (err) {
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            const msg = err instanceof Error ? err.message : String(err);
            trace.push(`dyn:${cand.name}=err:${msg.slice(0, 24)}`);
          }
        }
      }
      if (!dynTried) {
        trace.push("dyn=nomethod");
      }
    } else {
      trace.push("dyn=none");
    }
  } catch {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    trace.push("dyn=throw");
  }

  // 3. Fallback: Store web session endpoint (`mode: "no-cors"`).
  // An opaque response never confirms HTTP status; require authoritative CM verification below.
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  let webOpaqueSent = false;
  try {
    const sessionId = await resolveSteamWebSessionId();
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    if (typeof sessionId === "string" && sessionId.length > 0 && typeof fetch === "function") {
      const body = new URLSearchParams({
        sessionid: sessionId,
        appid: String(appId),
      });
      const resp = await fetch("https://store.steampowered.com/api/removefromwishlist", {
        method: "POST",
        mode: "no-cors",
        credentials: "include",
        body,
      });
      if (!isCurrentStoreAccount(account)) return accountChangedResult();
      if (resp.type === "opaque") {
        webOpaqueSent = true;
        trace.push("web=opaque");
      } else if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
        if (
          data === null ||
          isSteamActionSuccess(data) ||
          (typeof data === "object" && data.success !== false && data.success !== 0)
        ) {
          markAppRemovedFromWishlistLocally(appId, account);
          return { synced: true, method: "web_session" };
        }
        trace.push("web=json_fail");
      } else {
        trace.push(`web=http_${resp.status}_${resp.type}`);
      }
    } else {
      trace.push("web=nosess");
    }
  } catch (err) {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  // 4. Final authoritative check via GetUserGameInterestState
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  const verified = await verifyWishlistInterestState(appId, false, webOpaqueSent, account);
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  if (verified) {
    markAppRemovedFromWishlistLocally(appId, account);
    return { synced: true, method: webOpaqueSent ? "web_session_verified" : "verified_interest" };
  }

  const debug = trace.join("|");
  console.warn("[WishlistBrowser] removeAppFromSteamWishlist failed", appId, debug);
  return { synced: false, method: "none", debug };
}

/**
 * Attempt to add an app to the user's Steam Wishlist via Steam's authenticated
 * CM ServiceTransport (`Wishlist.AddToWishlist#1`), dynamicStore, or store web session.
 * Returns `{ synced: true }` when Steam confirmed or accepted the update.
 */
export async function addAppToSteamWishlist(
  appId: number
): Promise<{ synced: boolean; method: string; debug?: string }> {
  if (!Number.isInteger(appId) || appId <= 0) {
    return { synced: false, method: "invalid", debug: "invalid_appid" };
  }

  const account = captureStoreAccount();
  const trace: string[] = [];

  // 1. Direct authenticated Steam CM RPC (`Wishlist.AddToWishlist#1`) — prefer Valve's
  // compiled Wishlist service & protobuf response classes so response deserialization
  // matches steamui's runtime exactly.
  const wishlistSvc = resolveSteamWishlistService();
  const cmRes = await sendSteamAppIdServiceMsg("Wishlist.AddToWishlist#1", appId, {
    reqProtoName: "CWishlist_AddToWishlist_Request",
    respProtoName: "CWishlist_AddToWishlist_Response",
    allowNoResponseClass: true,
    expectedAccount: account,
    serviceCall: wishlistSvc
      ? (transport, reqMsg) => wishlistSvc.AddToWishlist(transport, reqMsg)
      : undefined,
  });
  if (!isCurrentStoreAccount(account)) {
    return accountChangedResult();
  }
  if (cmRes.ok) {
    markAppWishlistedLocally(appId, account);
    return { synced: true, method: wishlistSvc ? "cm_wishlist_svc" : "cm_wishlist_raw" };
  }
  trace.push(`cm=${cmRes.detail}`);

  // 2. Fallback: Steam dynamicStore methods if loaded in this context
  let dynTried = false;
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      const candidates: Array<{ name: string; fn?: (...args: any[]) => any; args: any[] }> = [
        { name: "UpdateAppWishlist", fn: dyn.UpdateAppWishlist, args: [appId, true] },
        { name: "AddToWishlist", fn: dyn.AddToWishlist, args: [appId] },
        { name: "SetAppWishlisted", fn: dyn.SetAppWishlisted, args: [appId, true] },
        { name: "ModifyWishlist", fn: dyn.ModifyWishlist, args: [appId, true] },
      ];
      for (const cand of candidates) {
        if (typeof cand.fn === "function") {
          if (!isCurrentStoreAccount(account)) return accountChangedResult();
          dynTried = true;
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            if (isSteamActionSuccess(res) || dyn.BIsAppWishlisted?.(appId)) {
              markAppWishlistedLocally(appId, account);
              return { synced: true, method: cand.name };
            }
            trace.push(`dyn:${cand.name}=${typeof res}`);
          } catch (err) {
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            const msg = err instanceof Error ? err.message : String(err);
            trace.push(`dyn:${cand.name}=err:${msg.slice(0, 24)}`);
          }
        }
      }
      if (!dynTried) {
        trace.push("dyn=nomethod");
      }
    } else {
      trace.push("dyn=none");
    }
  } catch {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    trace.push("dyn=throw");
  }

  // 3. Fallback: Store web session endpoint (`mode: "no-cors"`).
  // Passing URLSearchParams directly lets Fetch set the CORS-safelisted form Content-Type
  // while sending Steam cookies + sessionid; opaque responses do not confirm HTTP success,
  // so require authoritative CM verification below.
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  let webOpaqueSent = false;
  try {
    const sessionId = await resolveSteamWebSessionId();
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    if (typeof sessionId === "string" && sessionId.length > 0 && typeof fetch === "function") {
      const body = new URLSearchParams({
        sessionid: sessionId,
        appid: String(appId),
      });
      const resp = await fetch("https://store.steampowered.com/api/addtowishlist", {
        method: "POST",
        mode: "no-cors",
        credentials: "include",
        body,
      });
      if (!isCurrentStoreAccount(account)) return accountChangedResult();
      if (resp.type === "opaque") {
        webOpaqueSent = true;
        trace.push("web=opaque");
      } else if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
        if (
          data === null ||
          isSteamActionSuccess(data) ||
          (typeof data === "object" && data.success !== false && data.success !== 0)
        ) {
          markAppWishlistedLocally(appId, account);
          return { synced: true, method: "web_session" };
        }
        trace.push(`web=json_fail`);
      } else {
        trace.push(`web=http_${resp.status}_${resp.type}`);
      }
    } else {
      trace.push("web=nosess");
    }
  } catch (err) {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  // 4. Final authoritative check: if an earlier path (e.g. CM RPC or no-cors web POST)
  // succeeded on Steam's server, `GetUserGameInterestState` confirms it.
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  const verified = await verifyWishlistInterestState(appId, true, webOpaqueSent, account);
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  if (verified) {
    markAppWishlistedLocally(appId, account);
    return { synced: true, method: webOpaqueSent ? "web_session_verified" : "verified_interest" };
  }

  const debug = trace.join("|");
  console.warn("[WishlistBrowser] addAppToSteamWishlist failed", appId, debug);
  return { synced: false, method: "none", debug };
}

export type SteamIgnoreReason = "not_interested" | "owned_elsewhere";

function isExplicitSteamIgnoreFailure(res: any): boolean {
  if (res === false || res === 0) return true;
  if (res && typeof res === "object") {
    if (res.success === false || res.success === 0 || res.success === 2) return true;
    if (typeof res.BSuccess === "function" && !res.BSuccess()) return true;
    if (typeof res.GetEResult === "function" && Number(res.GetEResult()) !== 1) return true;
  }
  return false;
}

/**
 * Sync an ignored app to Steam via SteamUI's `CDynamicStore.UpdateAppIgnore(appId, true, snr, reason)`
 * or the Store web session endpoint, then authoritatively verify with `Store.GetUserGameInterestState#1`.
 * `reason`: "not_interested" -> Steam ignore_reason 0; "owned_elsewhere" -> Steam ignore_reason 2 (Played on another platform).
 * Callers also persist the ignore locally in the plugin DB so it always sticks in Discover.
 */
export async function ignoreAppInSteamClient(
  appId: number,
  reason: SteamIgnoreReason = "not_interested"
): Promise<{ synced: boolean; method: string; debug?: string }> {
  if (!Number.isInteger(appId) || appId <= 0) {
    return { synced: false, method: "invalid", debug: "invalid_appid" };
  }

  const account = captureStoreAccount();
  const steamReason = reason === "owned_elsewhere" ? 2 : 0;
  const trace: string[] = [];

  // 1. SteamUI DynamicStore (`UpdateAppIgnore(appId, bIgnore, snr, ignoreReason)`)
  let dynTried = false;
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      const candidates: Array<{ name: string; fn?: (...args: any[]) => any; args: any[] }> = [
        { name: "UpdateAppIgnore", fn: dyn.UpdateAppIgnore, args: [appId, true, "1_5_9__", steamReason] },
        { name: "SetAppIgnored", fn: dyn.SetAppIgnored, args: [appId, true, steamReason] },
        { name: "IgnoreApp", fn: dyn.IgnoreApp, args: [appId, steamReason] },
      ];
      for (const cand of candidates) {
        if (typeof cand.fn === "function") {
          if (!isCurrentStoreAccount(account)) return accountChangedResult();
          dynTried = true;
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            if (!isExplicitSteamIgnoreFailure(res)) {
              if (isSteamActionSuccess(res)) {
                markAppIgnoredLocally(appId, steamReason, account);
                return { synced: true, method: `dyn_${cand.name}` };
              }
              // Steam's /recommended/ignorerecommendation often returns empty/200; verify via CM RPC
              const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
              if (!isCurrentStoreAccount(account)) return accountChangedResult();
              if (verified?.ignored) {
                markAppIgnoredLocally(appId, steamReason, account);
                return { synced: true, method: `dyn_${cand.name}_verified` };
              }
              trace.push(`dyn:${cand.name}=unverified`);
            } else {
              trace.push(`dyn:${cand.name}=fail_${res?.success ?? typeof res}`);
            }
          } catch (err) {
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            const msg = err instanceof Error ? err.message : String(err);
            trace.push(`dyn:${cand.name}=err:${msg.slice(0, 24)}`);
          }
        }
      }
      if (!dynTried) {
        trace.push("dyn=nomethod");
      }
    } else {
      trace.push("dyn=none");
    }
  } catch {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    trace.push("dyn=throw");
  }

  // 2. Fallback: Store web session FormData POST (same payload as SteamUI's CDynamicStore.UpdateAppIgnore)
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  try {
    const sessionId = await resolveSteamWebSessionId();
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    if (sessionId && typeof fetch === "function") {
      const buildFormBody = () => {
        const form = new FormData();
        form.append("sessionid", sessionId);
        form.append("appid", String(appId));
        form.append("remove", "0");
        form.append("snr", "1_5_9__");
        form.append("ignore_reason", String(steamReason));
        return form;
      };

      const url = "https://store.steampowered.com/recommended/ignorerecommendation";
      try {
        const resp = await fetch(url, {
          method: "POST",
          credentials: "include",
          body: buildFormBody(),
        });
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          if (!isCurrentStoreAccount(account)) return accountChangedResult();
          if (!isExplicitSteamIgnoreFailure(data)) {
            if (isSteamActionSuccess(data)) {
              markAppIgnoredLocally(appId, steamReason, account);
              return { synced: true, method: "web_session" };
            }
            const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            if (verified?.ignored) {
              markAppIgnoredLocally(appId, steamReason, account);
              return { synced: true, method: "web_session_verified" };
            }
            trace.push("web=unverified");
          } else {
            trace.push(`web=json_fail_${data?.success ?? "0"}`);
          }
        } else {
          trace.push(`web=http_${resp.status}`);
        }
      } catch (corsErr) {
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
        // Retry with URLSearchParams + no-cors, then require authoritative CM verification below
        const params = new URLSearchParams({
          sessionid: sessionId,
          appid: String(appId),
          remove: "0",
          snr: "1_5_9__",
          ignore_reason: String(steamReason),
        });
        await fetch(`${url}/`, {
          method: "POST",
          mode: "no-cors",
          credentials: "include",
          body: params,
        });
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
        const msg = corsErr instanceof Error ? corsErr.message : String(corsErr);
        trace.push(`web=nocors(${msg.slice(0, 16)})`);
      }
    } else {
      trace.push("web=nosess");
    }
  } catch (err) {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  // 3. Final authoritative check via Store.GetUserGameInterestState#1
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  if (verified?.ignored) {
    markAppIgnoredLocally(appId, steamReason, account);
    return { synced: true, method: "verified_interest" };
  }

  const debug = trace.join("|");
  console.warn("[WishlistBrowser] ignoreAppInSteamClient failed", appId, debug);
  return { synced: false, method: "none", debug };
}

/**
 * Best-effort unignore of an app in Steam via CDynamicStore.UpdateAppIgnore(appId, false, ...)
 * or Steam's store web session endpoint, clearing local ignore caches.
 */
export async function unignoreAppInSteamClient(
  appId: number
): Promise<{ synced: boolean; method: string; debug?: string }> {
  if (!Number.isInteger(appId) || appId <= 0) {
    return { synced: false, method: "invalid", debug: "invalid_appid" };
  }

  const account = captureStoreAccount();
  markAppUnignoredLocally(appId, account);
  const trace: string[] = [];

  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      const candidates: Array<{ name: string; fn?: (...args: any[]) => any; args: any[] }> = [
        { name: "UpdateAppIgnore", fn: dyn.UpdateAppIgnore, args: [appId, false, "1_5_9__", 0] },
        { name: "SetAppIgnored", fn: dyn.SetAppIgnored, args: [appId, false, 0] },
      ];
      for (const cand of candidates) {
        if (typeof cand.fn === "function") {
          if (!isCurrentStoreAccount(account)) return accountChangedResult();
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            if (!isExplicitSteamIgnoreFailure(res)) {
              if (isSteamActionSuccess(res)) {
                markAppUnignoredLocally(appId, account);
                return { synced: true, method: `dyn_${cand.name}` };
              }
              const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
              if (!isCurrentStoreAccount(account)) return accountChangedResult();
              if (verified && !verified.ignored) {
                markAppUnignoredLocally(appId, account);
                return { synced: true, method: `dyn_${cand.name}_verified` };
              }
              trace.push(`dyn:${cand.name}=unverified`);
            } else {
              trace.push(`dyn:${cand.name}=fail_${res?.success ?? typeof res}`);
            }
          } catch (err) {
            if (!isCurrentStoreAccount(account)) return accountChangedResult();
            const msg = err instanceof Error ? err.message : String(err);
            trace.push(`dyn:${cand.name}=err:${msg.slice(0, 24)}`);
          }
        }
      }
    } else {
      trace.push("dyn=none");
    }
  } catch {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    trace.push("dyn=throw");
  }

  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  try {
    const sessionId = await resolveSteamWebSessionId();
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    if (sessionId && typeof fetch === "function") {
      const form = new FormData();
      form.append("sessionid", sessionId);
      form.append("appid", String(appId));
      form.append("remove", "1");
      form.append("snr", "1_5_9__");
      form.append("ignore_reason", "0");

      const url = "https://store.steampowered.com/recommended/ignorerecommendation";
      try {
        const resp = await fetch(url, {
          method: "POST",
          credentials: "include",
          body: form,
        });
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
        if (resp.ok) {
          const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
          if (!isCurrentStoreAccount(account)) return accountChangedResult();
          if (!verified || !verified.ignored) {
            markAppUnignoredLocally(appId, account);
            return { synced: true, method: "web_session" };
          }
        }
      } catch {
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
        const params = new URLSearchParams({
          sessionid: sessionId,
          appid: String(appId),
          remove: "1",
          snr: "1_5_9__",
          ignore_reason: "0",
        });
        await fetch(`${url}/`, {
          method: "POST",
          mode: "no-cors",
          credentials: "include",
          body: params,
        });
        if (!isCurrentStoreAccount(account)) return accountChangedResult();
      }
    }
  } catch (err) {
    if (!isCurrentStoreAccount(account)) return accountChangedResult();
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (!isCurrentStoreAccount(account)) return accountChangedResult();
  if (verified && !verified.ignored) {
    markAppUnignoredLocally(appId, account);
    return { synced: true, method: "verified_interest" };
  }

  return { synced: false, method: "none", debug: trace.join("|") };
}
