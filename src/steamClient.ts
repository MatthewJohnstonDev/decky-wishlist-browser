import { findModule, findModuleExport, getFocusNavController, Navigation } from "@decky/ui";
import type { SteamFamilyLibrary } from "./types";
import {
  decodeSteamIgnoreListProtobuf,
  decodeSteamInterestStateProtobuf,
  encodeSteamAppIdProtobuf,
  steamId64ToAccountId,
  type SteamUserInterestState,
} from "./utils";

declare const App: any;
declare const SteamClient: any;

export function detectCurrentSteamId(): string {
  try {
    const id = App?.m_CurrentUser?.strSteamID;
    if (typeof id === "string" && /^\d{17}$/.test(id)) {
      return id;
    }
  } catch {
    // Ignore global lookup failures
  }

  try {
    const userStore = App?.GetCurrentUser?.();
    const id = userStore?.strSteamID;
    if (typeof id === "string" && /^\d{17}$/.test(id)) {
      return id;
    }
  } catch {
    // Ignore
  }

  return "";
}

export async function detectCountryCode(): Promise<string> {
  if (cachedCountryCode && Date.now() - cachedCountryCode.fetchedAt < COUNTRY_CODE_TTL_MS) {
    return cachedCountryCode.code;
  }
  try {
    const code = await SteamClient?.User?.GetIPCountry?.();
    if (typeof code === "string" && /^[A-Za-z]{2}$/.test(code.trim())) {
      const normalized = code.trim().toUpperCase();
      cachedCountryCode = { code: normalized, fetchedAt: Date.now() };
      return normalized;
    }
  } catch {
    // Ignore IP country lookup error
  }
  return cachedCountryCode?.code || "US";
}

export function readClientWishlistAppIds(): number[] {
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
      // Ignore webpack scan errors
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
    const DynamicStoreClass = findModuleExport(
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
    const inst = findModuleExport(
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

  // 3. Legacy webpack module scan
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

function getCurrentUserObject(): any {
  try {
    return App?.m_CurrentUser ?? App?.GetCurrentUser?.() ?? null;
  } catch {
    return null;
  }
}

function getAppStoreObject(): any {
  try {
    return (globalThis as any).appStore ?? (window as any).appStore ?? null;
  } catch {
    return null;
  }
}

function isOverviewSharedFromFamily(overview: any, currentAccountId: number): boolean {
  if (!overview || typeof overview !== "object") return false;
  try {
    const ownerAccountId = Number(overview.owner_account_id ?? 0);
    if (typeof overview.BIsOwnedByCurrentUser === "function") {
      const ownedBySelf = Boolean(overview.BIsOwnedByCurrentUser());
      if (!ownedBySelf && (ownerAccountId > 0 || overview.BIsShared?.() || overview.rt_purchased_time)) {
        return true;
      }
      if (ownedBySelf) {
        return false;
      }
    }
    if (currentAccountId > 0 && ownerAccountId > 0 && ownerAccountId !== currentAccountId) {
      return true;
    }
    if (overview.BIsShared?.() === true) {
      return true;
    }
  } catch {
    // Ignore overview property errors
  }
  return false;
}

function collectAppStoreOverviews(appStore: any): any[] {
  const out: any[] = [];
  if (!appStore || typeof appStore !== "object") return out;
  try {
    if (Array.isArray(appStore.allApps)) {
      for (const item of appStore.allApps) {
        if (item && typeof item === "object") out.push(item);
      }
    } else if (appStore.m_mapApps instanceof Map) {
      appStore.m_mapApps.forEach((val: any) => {
        if (val && typeof val === "object") out.push(val);
      });
    }
  } catch {
    // Ignore appStore iteration errors
  }
  return out;
}

/**
 * Synchronously read Steam Family library info available in Steam's local client stores.
 */
export function readClientFamilyLibrary(): SteamFamilyLibrary {
  const currentSteamId = detectCurrentSteamId();
  const currentAccountId = steamId64ToAccountId(currentSteamId);
  const currentUser = getCurrentUserObject();
  const familyGroupId = String(currentUser?.strFamilyGroupID || "").trim();
  const familyName = String(currentUser?.strFamilyGroupName || "").trim();
  const copiesByAppId: Record<number, number> = {};

  const appStore = getAppStoreObject();
  if (appStore) {
    for (const ov of collectAppStoreOverviews(appStore)) {
      const aid = Number(ov.appid ?? ov.appId ?? 0);
      if (!Number.isInteger(aid) || aid <= 0 || aid >= 2147483648) continue;
      if (isOverviewSharedFromFamily(ov, currentAccountId)) {
        copiesByAppId[aid] = Math.max(copiesByAppId[aid] ?? 0, 1);
      }
    }
  }

  const hasGroup = Boolean(familyGroupId && familyGroupId !== "0");
  return {
    inFamily: hasGroup || Object.keys(copiesByAppId).length > 0,
    familyGroupId: hasGroup ? familyGroupId : "",
    familyName,
    copiesByAppId,
  };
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
  const excluded = new Set<number>();
  const includeFamilyGames = Boolean(options?.includeFamilyGames);
  const currentAccountId = steamId64ToAccountId(detectCurrentSteamId());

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
  const includeFamilyGames = Boolean(options?.includeFamilyGames);
  const dyn = resolveDynamicStore();
  const appStore = getAppStoreObject();
  const currentAccountId = includeFamilyGames ? steamId64ToAccountId(detectCurrentSteamId()) : 0;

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

let cachedProtoMsgClass: any | undefined;
let cachedWishlistService: any | undefined;
let cachedStoreService: any | undefined;
let cachedStorePreferencesService: any | undefined;
let cachedFamilyGroupsService: any | undefined;
let cachedFamilyLibrary: { data: SteamFamilyLibrary; fetchedAt: number } | null = null;
const FAMILY_LIBRARY_TTL_MS = 5 * 60 * 1000;
const STEAM_IGNORE_LIST_TTL_MS = 5 * 60 * 1000;
let cachedSteamIgnoredFetchedAt = 0;
const cachedSteamIgnoredSet = new Set<number>();
const protoClassByNameCache = new Map<string, any>();
const interestStateCache = new Map<number, SteamUserInterestState>();

function resolveServiceTransport(): any {
  try {
    const g = globalThis as any;
    const w = window as any;
    return (
      g.App?.m_cm?.m_ServiceTransport ??
      g.App?.m_cm?.GetServiceTransport?.() ??
      g.cmInterface?.GetServiceTransport?.() ??
      w.App?.m_cm?.m_ServiceTransport ??
      w.App?.m_cm?.GetServiceTransport?.() ??
      w.cmInterface?.GetServiceTransport?.() ??
      g.storeItemCache?.GetServiceTransport?.() ??
      w.storeItemCache?.GetServiceTransport?.() ??
      null
    );
  } catch {
    return null;
  }
}

function resolveProtoMsgClass(): any {
  if (cachedProtoMsgClass !== undefined) {
    return cachedProtoMsgClass;
  }
  try {
    cachedProtoMsgClass =
      findModuleExport(
        (e: any) =>
          typeof e === "function" &&
          typeof e.Init === "function" &&
          typeof e.prototype?.BSuccess === "function" &&
          typeof e.prototype?.GetEResult === "function" &&
          typeof e.prototype?.Body === "function"
      ) ?? null;
  } catch {
    cachedProtoMsgClass = null;
  }
  return cachedProtoMsgClass;
}

function resolveProtoClassByName(className: string): any {
  if (protoClassByNameCache.has(className)) {
    return protoClassByNameCache.get(className);
  }
  let found: any = null;
  try {
    found =
      findModuleExport((e: any) => {
        if (typeof e !== "function" || typeof e.deserializeBinary !== "function") {
          return false;
        }
        try {
          return typeof e.prototype?.getClassName === "function" && e.prototype.getClassName() === className;
        } catch {
          return false;
        }
      }) ?? null;
  } catch {
    found = null;
  }
  protoClassByNameCache.set(className, found);
  return found;
}

function resolveSteamWishlistService(): any {
  if (cachedWishlistService !== undefined) {
    return cachedWishlistService;
  }
  try {
    cachedWishlistService =
      findModuleExport(
        (e: any) =>
          e &&
          typeof e === "object" &&
          typeof e.AddToWishlist === "function" &&
          typeof e.RemoveFromWishlist === "function"
      ) ?? null;
  } catch {
    cachedWishlistService = null;
  }
  return cachedWishlistService;
}

function resolveSteamStoreService(): any {
  if (cachedStoreService !== undefined) {
    return cachedStoreService;
  }
  try {
    cachedStoreService =
      findModuleExport(
        (e: any) =>
          e &&
          typeof e === "object" &&
          typeof e.GetUserGameInterestState === "function"
      ) ?? null;
  } catch {
    cachedStoreService = null;
  }
  return cachedStoreService;
}

function resolveSteamStorePreferencesService(): any {
  if (cachedStorePreferencesService !== undefined) {
    return cachedStorePreferencesService;
  }
  try {
    cachedStorePreferencesService =
      findModuleExport(
        (e: any) =>
          e &&
          typeof e === "object" &&
          typeof e.GetIgnoreList === "function"
      ) ?? null;
  } catch {
    cachedStorePreferencesService = null;
  }
  return cachedStorePreferencesService;
}

/**
 * Fetch the signed-in user's Steam Store ignore list via Steam's authenticated CM RPC
 * (`StorePreferences.GetIgnoreList#1`) plus any locally loaded DynamicStore entries.
 */
export async function fetchSteamIgnoredAppIds(forceRefresh = false): Promise<number[]> {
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
        cachedSteamIgnoredSet.clear();
        nextSet.forEach((aid) => cachedSteamIgnoredSet.add(aid));
        cachedSteamIgnoredFetchedAt = Date.now();
      }
    }
  } catch {
    // Non-fatal: fall back to DynamicStore / per-card GetUserGameInterestState
  }

  if (cachedSteamIgnoredFetchedAt === 0 && nextSet.size > 0) {
    nextSet.forEach((aid) => cachedSteamIgnoredSet.add(aid));
  }

  return Array.from(cachedSteamIgnoredSet);
}

function resolveSteamFamilyGroupsService(): any {
  if (cachedFamilyGroupsService !== undefined) {
    return cachedFamilyGroupsService;
  }
  try {
    cachedFamilyGroupsService =
      findModuleExport(
        (e: any) =>
          e &&
          typeof e === "object" &&
          typeof e.GetSharedLibraryApps === "function"
      ) ?? null;
  } catch {
    cachedFamilyGroupsService = null;
  }
  return cachedFamilyGroupsService;
}

/**
 * Fetch the full Steam Family shared library (copy counts owned by other family members)
 * by combining Steam's local `appStore` with `FamilyGroups.GetSharedLibraryApps#1`.
 */
export async function fetchSteamFamilyLibrary(
  forceRefresh = false
): Promise<SteamFamilyLibrary> {
  if (
    !forceRefresh &&
    cachedFamilyLibrary &&
    Date.now() - cachedFamilyLibrary.fetchedAt < FAMILY_LIBRARY_TTL_MS
  ) {
    return cachedFamilyLibrary.data;
  }

  const base = readClientFamilyLibrary();
  const copiesByAppId: Record<number, number> = { ...base.copiesByAppId };
  const currentSteamId = detectCurrentSteamId();
  let inFamily = base.inFamily;

  try {
    const transport = resolveServiceTransport();
    const ProtoMsgClass = resolveProtoMsgClass();
    const ReqClass = resolveProtoClassByName("CFamilyGroups_GetSharedLibraryApps_Request");
    const RespClass = resolveProtoClassByName("CFamilyGroups_GetSharedLibraryApps_Response");
    const familySvc = resolveSteamFamilyGroupsService();

    if (
      transport &&
      typeof transport.SendMsg === "function" &&
      ProtoMsgClass &&
      ReqClass &&
      (familySvc || RespClass) &&
      (base.familyGroupId || base.inFamily)
    ) {
      if (typeof transport.MakeReady === "function") {
        await transport.MakeReady();
      }
      const reqMsg = ProtoMsgClass.Init(ReqClass);
      const reqBody = typeof reqMsg?.Body === "function" ? reqMsg.Body() : null;
      if (reqBody) {
        if (base.familyGroupId && typeof reqBody.set_family_groupid === "function") {
          reqBody.set_family_groupid(base.familyGroupId);
        }
        reqBody.set_include_own?.(true);
        reqBody.set_include_excluded?.(false);
        reqBody.set_include_non_games?.(false);
      }

      const resp = familySvc
        ? await familySvc.GetSharedLibraryApps(transport, reqMsg)
        : await transport.SendMsg("FamilyGroups.GetSharedLibraryApps#1", reqMsg, RespClass, {
            ePrivilege: 1,
          });
      const eresult = typeof resp?.GetEResult === "function" ? Number(resp.GetEResult()) : null;
      if (resp?.BSuccess?.() || eresult === 1) {
        const body = typeof resp?.Body === "function" ? resp.Body() : null;
        const rawApps =
          typeof body?.apps === "function"
            ? body.apps()
            : body?.toObject?.()?.apps ?? [];
        if (Array.isArray(rawApps)) {
          if (rawApps.length > 0) {
            inFamily = true;
          }
          for (const entry of rawApps) {
            const aid = Number(
              typeof entry?.appid === "function" ? entry.appid() : entry?.appid ?? 0
            );
            if (!Number.isInteger(aid) || aid <= 0 || aid >= 2147483648) continue;
            const excludeReason = Number(
              typeof entry?.exclude_reason === "function"
                ? entry.exclude_reason()
                : entry?.exclude_reason ?? 0
            );
            if (excludeReason !== 0) continue;
            const rawOwners =
              typeof entry?.owner_steamids === "function"
                ? entry.owner_steamids()
                : entry?.owner_steamids ?? [];
            const otherOwners = Array.isArray(rawOwners)
              ? rawOwners
                  .map((sid: unknown) => String(sid || "").trim())
                  .filter((sid: string) => Boolean(sid) && sid !== currentSteamId)
              : [];
            if (otherOwners.length > 0) {
              copiesByAppId[aid] = Math.max(copiesByAppId[aid] ?? 0, otherOwners.length);
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal: fall back to appStore + FamilySharing.GetAvailableLenders
  }

  const result: SteamFamilyLibrary = {
    inFamily: inFamily || Object.keys(copiesByAppId).length > 0,
    familyGroupId: base.familyGroupId,
    familyName: base.familyName,
    copiesByAppId,
  };
  cachedFamilyLibrary = { data: result, fetchedAt: Date.now() };
  return result;
}

/**
 * Check how many Steam Family copies (owned by other family members) exist for a single app.
 */
export async function fetchAppFamilyCopyCount(appId: number): Promise<number> {
  if (!Number.isInteger(appId) || appId <= 0) return 0;

  let count = cachedFamilyLibrary?.data.copiesByAppId[appId] ?? 0;
  const currentSteamId = detectCurrentSteamId();

  try {
    const lenders = await SteamClient?.FamilySharing?.GetAvailableLenders?.(appId);
    if (Array.isArray(lenders) && lenders.length > 0) {
      const otherLenders = lenders.filter((l: any) => {
        const sid = String(l?.steamid || "").trim();
        return !sid || !currentSteamId || sid !== currentSteamId;
      });
      if (otherLenders.length > count) {
        count = otherLenders.length;
        if (cachedFamilyLibrary) {
          cachedFamilyLibrary.data.copiesByAppId[appId] = count;
          cachedFamilyLibrary.data.inFamily = true;
        }
      }
    }
  } catch {
    // Ignore FamilySharing bridge unavailability
  }

  return count;
}

/**
 * Enrich copy counts via `SteamClient.FamilySharing.GetAvailableLenders` for specific apps
 * (useful for accurate multi-copy counts when the FamilyGroups CM RPC didn't populate them).
 */
export async function enrichFamilyCopyCountsForApps(
  appIds: number[],
  baseLibrary: SteamFamilyLibrary
): Promise<Record<number, number>> {
  const merged: Record<number, number> = { ...baseLibrary.copiesByAppId };
  if (typeof SteamClient?.FamilySharing?.GetAvailableLenders !== "function") {
    return merged;
  }

  // Only probe apps that are either already known family apps (to refine copy counts > 1)
  // or, if user is in a family group but we got 0 apps so far, probe up to 40 wishlist apps.
  const knownCount = Object.keys(merged).length;
  const targets =
    knownCount > 0
      ? appIds.filter((id) => (merged[id] ?? 0) > 0)
      : baseLibrary.inFamily
        ? appIds.slice(0, 40)
        : [];

  if (targets.length === 0) return merged;

  const currentSteamId = detectCurrentSteamId();
  const BATCH = 10;
  for (let i = 0; i < targets.length; i += BATCH) {
    const batch = targets.slice(i, i + BATCH);
    await Promise.allSettled(
      batch.map(async (aid) => {
        try {
          const lenders = await SteamClient.FamilySharing.GetAvailableLenders(aid);
          if (Array.isArray(lenders) && lenders.length > 0) {
            const otherLenders = lenders.filter((l: any) => {
              const sid = String(l?.steamid || "").trim();
              return !sid || !currentSteamId || sid !== currentSteamId;
            });
            if (otherLenders.length > 0) {
              merged[aid] = Math.max(merged[aid] ?? 0, otherLenders.length);
            }
          }
        } catch {
          // Ignore per-app errors
        }
      })
    );
  }

  if (cachedFamilyLibrary) {
    cachedFamilyLibrary.data.copiesByAppId = {
      ...cachedFamilyLibrary.data.copiesByAppId,
      ...merged,
    };
  }
  return merged;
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
  if (!opts?.bypassCache) {
    const cached = interestStateCache.get(appId);
    if (cached) return cached;
  }

  const storeSvc = resolveSteamStoreService();
  const res = await sendSteamAppIdServiceMsg("Store.GetUserGameInterestState#1", appId, {
    reqProtoName: "CStore_GetUserGameInterestState_Request",
    respProtoName: "CStore_GetUserGameInterestState_Response",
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

  interestStateCache.set(appId, state);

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

  // 2. SteamUI webpack Config object (`STORE_BASE_URL` + `SESSIONID`)
  try {
    if (cachedWebConfig === undefined) {
      cachedWebConfig =
        findModuleExport(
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

function markAppIgnoredLocally(appId: number, steamReason: number): void {
  interestStateCache.set(appId, {
    owned: false,
    wishlist: false,
    ignored: true,
    temporarilyOwned: false,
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
}

function markAppUnignoredLocally(appId: number): void {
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
}

function markAppWishlistedLocally(appId: number): void {
  interestStateCache.set(appId, {
    owned: false,
    wishlist: true,
    ignored: false,
    temporarilyOwned: false,
  });
  try {
    resolveDynamicStore()?.m_setWishlistedApps?.add?.(appId);
  } catch {
    // Ignore read-only collections
  }
}

function markAppRemovedFromWishlistLocally(appId: number): void {
  const prev = interestStateCache.get(appId);
  interestStateCache.set(appId, {
    owned: prev?.owned ?? false,
    wishlist: false,
    ignored: prev?.ignored ?? false,
    temporarilyOwned: prev?.temporarilyOwned ?? false,
  });
  try {
    resolveDynamicStore()?.m_setWishlistedApps?.delete?.(appId);
  } catch {
    // Ignore read-only collections
  }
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

  const trace: string[] = [];

  // 1. Direct authenticated Steam CM RPC (`Wishlist.RemoveFromWishlist#1`)
  const wishlistSvc = resolveSteamWishlistService();
  const cmRes = await sendSteamAppIdServiceMsg("Wishlist.RemoveFromWishlist#1", appId, {
    reqProtoName: "CWishlist_RemoveFromWishlist_Request",
    respProtoName: "CWishlist_RemoveFromWishlist_Response",
    allowNoResponseClass: true,
    serviceCall: wishlistSvc
      ? (transport, reqMsg) => wishlistSvc.RemoveFromWishlist(transport, reqMsg)
      : undefined,
  });
  if (cmRes.ok) {
    markAppRemovedFromWishlistLocally(appId);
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
          dynTried = true;
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            const confirmedGone =
              typeof dyn.BIsAppWishlisted === "function" && !dyn.BIsAppWishlisted(appId);
            if (isSteamActionSuccess(res) || confirmedGone) {
              markAppRemovedFromWishlistLocally(appId);
              return { synced: true, method: cand.name };
            }
            trace.push(`dyn:${cand.name}=${typeof res}`);
          } catch (err) {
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
    trace.push("dyn=throw");
  }

  // 3. Fallback: Store web session endpoint (`mode: "no-cors"`)
  try {
    const sessionId = await resolveSteamWebSessionId();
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
      if (resp.type === "opaque") {
        markAppRemovedFromWishlistLocally(appId);
        return { synced: true, method: "web_session_no_cors" };
      }
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (
          data === null ||
          isSteamActionSuccess(data) ||
          (typeof data === "object" && data.success !== false && data.success !== 0)
        ) {
          markAppRemovedFromWishlistLocally(appId);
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
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  // 4. Final authoritative check via GetUserGameInterestState
  const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (verified && !verified.wishlist) {
    markAppRemovedFromWishlistLocally(appId);
    return { synced: true, method: "verified_interest" };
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

  const trace: string[] = [];

  // 1. Direct authenticated Steam CM RPC (`Wishlist.AddToWishlist#1`) — prefer Valve's
  // compiled Wishlist service & protobuf response classes so response deserialization
  // matches steamui's runtime exactly.
  const wishlistSvc = resolveSteamWishlistService();
  const cmRes = await sendSteamAppIdServiceMsg("Wishlist.AddToWishlist#1", appId, {
    reqProtoName: "CWishlist_AddToWishlist_Request",
    respProtoName: "CWishlist_AddToWishlist_Response",
    allowNoResponseClass: true,
    serviceCall: wishlistSvc
      ? (transport, reqMsg) => wishlistSvc.AddToWishlist(transport, reqMsg)
      : undefined,
  });
  if (cmRes.ok) {
    markAppWishlistedLocally(appId);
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
          dynTried = true;
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (isSteamActionSuccess(res) || dyn.BIsAppWishlisted?.(appId)) {
              markAppWishlistedLocally(appId);
              return { synced: true, method: cand.name };
            }
            trace.push(`dyn:${cand.name}=${typeof res}`);
          } catch (err) {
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
    trace.push("dyn=throw");
  }

  // 3. Fallback: Store web session endpoint (`mode: "no-cors"`).
  // Passing URLSearchParams directly lets Fetch set the CORS-safelisted form Content-Type
  // while sending Steam cookies + sessionid; `no-cors` resolves the opaque response instead
  // of throwing a CORS TypeError (offline/network failures still reject cleanly).
  try {
    const sessionId = await resolveSteamWebSessionId();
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
      if (resp.type === "opaque") {
        markAppWishlistedLocally(appId);
        return { synced: true, method: "web_session_no_cors" };
      }
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (
          data === null ||
          isSteamActionSuccess(data) ||
          (typeof data === "object" && data.success !== false && data.success !== 0)
        ) {
          markAppWishlistedLocally(appId);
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
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  // 4. Final authoritative check: if an earlier path (e.g. CM RPC) actually succeeded on
  // Steam's server even though response parsing threw, `GetUserGameInterestState` confirms it.
  const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (verified?.wishlist) {
    markAppWishlistedLocally(appId);
    return { synced: true, method: "verified_interest" };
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
          dynTried = true;
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (!isExplicitSteamIgnoreFailure(res)) {
              if (isSteamActionSuccess(res)) {
                markAppIgnoredLocally(appId, steamReason);
                return { synced: true, method: `dyn_${cand.name}` };
              }
              // Steam's /recommended/ignorerecommendation often returns empty/200; verify via CM RPC
              const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
              if (verified?.ignored) {
                markAppIgnoredLocally(appId, steamReason);
                return { synced: true, method: `dyn_${cand.name}_verified` };
              }
              trace.push(`dyn:${cand.name}=unverified`);
            } else {
              trace.push(`dyn:${cand.name}=fail_${res?.success ?? typeof res}`);
            }
          } catch (err) {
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
    trace.push("dyn=throw");
  }

  // 2. Fallback: Store web session FormData POST (same payload as SteamUI's CDynamicStore.UpdateAppIgnore)
  try {
    const sessionId = await resolveSteamWebSessionId();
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
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          if (!isExplicitSteamIgnoreFailure(data)) {
            if (isSteamActionSuccess(data)) {
              markAppIgnoredLocally(appId, steamReason);
              return { synced: true, method: "web_session" };
            }
            const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
            if (verified?.ignored) {
              markAppIgnoredLocally(appId, steamReason);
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
        const msg = corsErr instanceof Error ? corsErr.message : String(corsErr);
        trace.push(`web=nocors(${msg.slice(0, 16)})`);
      }
    } else {
      trace.push("web=nosess");
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  // 3. Final authoritative check via Store.GetUserGameInterestState#1
  const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (verified?.ignored) {
    markAppIgnoredLocally(appId, steamReason);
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

  markAppUnignoredLocally(appId);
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
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (!isExplicitSteamIgnoreFailure(res)) {
              if (isSteamActionSuccess(res)) {
                markAppUnignoredLocally(appId);
                return { synced: true, method: `dyn_${cand.name}` };
              }
              const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
              if (verified && !verified.ignored) {
                markAppUnignoredLocally(appId);
                return { synced: true, method: `dyn_${cand.name}_verified` };
              }
              trace.push(`dyn:${cand.name}=unverified`);
            } else {
              trace.push(`dyn:${cand.name}=fail_${res?.success ?? typeof res}`);
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            trace.push(`dyn:${cand.name}=err:${msg.slice(0, 24)}`);
          }
        }
      }
    } else {
      trace.push("dyn=none");
    }
  } catch {
    trace.push("dyn=throw");
  }

  try {
    const sessionId = await resolveSteamWebSessionId();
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
        if (resp.ok) {
          const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
          if (!verified || !verified.ignored) {
            markAppUnignoredLocally(appId);
            return { synced: true, method: "web_session" };
          }
        }
      } catch {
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
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    trace.push(`web=err:${msg.slice(0, 24)}`);
  }

  const verified = await fetchSteamUserGameInterestState(appId, { bypassCache: true });
  if (verified && !verified.ignored) {
    markAppUnignoredLocally(appId);
    return { synced: true, method: "verified_interest" };
  }

  return { synced: false, method: "none", debug: trace.join("|") };
}

const FOCUS_SOURCE_BROWSER = 3; // EFocusSource.BROWSER: focus without triggering Steam auto-scroll

function findNavNodeByElement(root: any, target: Element): any {
  if (!root || !target) return null;
  const stack: any[] = [root];
  const visited = new Set<any>();
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || visited.has(node)) continue;
    visited.add(node);
    const el = node.Element ?? node.m_element;
    if (el === target) {
      return node;
    }
    const children = node.m_rgChildren;
    if (Array.isArray(children)) {
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push(children[i]);
      }
    }
  }
  return null;
}

export function focusGamepadElement(navHandle: any, element: HTMLElement | null): boolean {
  let focused = false;

  try {
    if (typeof navHandle?.TakeFocus === "function") {
      navHandle.TakeFocus(FOCUS_SOURCE_BROWSER);
      focused = true;
    } else if (typeof navHandle?.BTakeFocus === "function") {
      navHandle.BTakeFocus(FOCUS_SOURCE_BROWSER);
      focused = true;
    } else if (typeof navHandle?.Node === "function") {
      const node = navHandle.Node();
      if (typeof node?.BTakeFocus === "function") {
        node.BTakeFocus(FOCUS_SOURCE_BROWSER);
        focused = true;
      }
    }
  } catch {
    // Fall back to nav tree lookup / DOM focus
  }

  if (!focused && element) {
    try {
      const focusNav = getFocusNavController();
      const ctx =
        focusNav?.GetActiveContext?.() ||
        focusNav?.m_ActiveContext ||
        focusNav?.m_LastActiveContext;
      const activeTree =
        ctx?.FindNavTreeInFocusedWindow?.() ||
        ctx?.m_LastActiveFocusNavTree ||
        ctx?.m_LastActiveNavTree;
      const root = activeTree?.Root || activeTree?.m_Root;
      const navNode = findNavNodeByElement(root, element);
      if (typeof navNode?.BTakeFocus === "function") {
        navNode.BTakeFocus(FOCUS_SOURCE_BROWSER);
        focused = true;
      }
    } catch {
      // Fall back to DOM focus
    }
  }

  if (element && typeof element.focus === "function") {
    try {
      element.focus({ preventScroll: true });
      focused = true;
    } catch {
      // Ignore DOM focus errors
    }
  }

  return focused;
}
