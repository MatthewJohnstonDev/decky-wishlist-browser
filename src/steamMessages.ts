import {
  accountCache,
  captureStoreAccount,
  isCurrentStoreAccount,
  readCachedInterest,
  resolveDynamicStore,
  type StoreAccountSnapshot,
} from "./steamAccount";
import { getAppStoreObject } from "./steamFamily";
import { collectPositiveSteamAppIds } from "./steamLibrary";
import { findSteamValue } from "./steamModules";
import {
  decodeSteamIgnoreListProtobuf,
  decodeSteamInterestStateProtobuf,
  encodeSteamAppIdProtobuf,
  type SteamUserInterestState,
} from "./steamProtobuf";
import { resolveProtoClassByName, resolveProtoMsgClass, resolveServiceTransport } from "./steamTransport";

/** Name the undocumented Steam client parts this plugin relies on that a Steam update has moved. */
export function findMissingSteamParts(): string[] {
  const parts: [string, unknown][] = [
    ["account connection", typeof resolveServiceTransport()?.SendMsg === "function"],
    ["account messages", resolveProtoMsgClass()],
    ["store data", resolveDynamicStore()],
    ["game library", getAppStoreObject()],
  ];
  return parts.filter(([, found]) => !found).map(([name]) => name);
}

const STEAM_IGNORE_LIST_TTL_MS = 5 * 60 * 1000;

let cachedWishlistService: any | undefined;
let cachedStoreService: any | undefined;
let cachedStorePreferencesService: any | undefined;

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

export function resolveSteamWishlistService(): any {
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

export async function sendSteamAppIdServiceMsg(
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
 * Fetch the signed-in user's Steam Store ignore list via Steam's authenticated CM RPC
 * (`StorePreferences.GetIgnoreList#1`) plus any locally loaded DynamicStore entries.
 */
export async function fetchSteamIgnoredAppIds(forceRefresh = false): Promise<number[]> {
  const account = captureStoreAccount();
  const cacheGen = accountCache.gen;
  if (
    !forceRefresh &&
    accountCache.ignoredFetchedAt > 0 &&
    Date.now() - accountCache.ignoredFetchedAt < STEAM_IGNORE_LIST_TTL_MS
  ) {
    return Array.from(accountCache.ignoredIds);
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
        if (accountCache.gen === cacheGen) {
          accountCache.ignoredIds.clear();
          nextSet.forEach((aid) => accountCache.ignoredIds.add(aid));
          accountCache.ignoredFetchedAt = Date.now();
        }
      }
    }
  } catch {
    // Non-fatal: fall back to DynamicStore / per-card GetUserGameInterestState
  }

  if (!isCurrentStoreAccount(account)) return [];
  if (accountCache.gen !== cacheGen) {
    return accountCache.ignoredFetchedAt > 0
      ? Array.from(accountCache.ignoredIds)
      : Array.from(nextSet);
  }
  if (accountCache.ignoredFetchedAt === 0 && nextSet.size > 0) {
    nextSet.forEach((aid) => accountCache.ignoredIds.add(aid));
  }

  return Array.from(accountCache.ignoredIds);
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
  const cacheGen = accountCache.gen;
  if (!opts?.bypassCache) {
    const cached = readCachedInterest(appId);
    if (cached) return cached;
    accountCache.interest.delete(appId);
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
  if (accountCache.gen !== cacheGen) return state;
  if (accountCache.interest.size >= 2000) accountCache.interest.delete(accountCache.interest.keys().next().value!);
  accountCache.interest.set(appId, { state, fetchedAt: Date.now() });

  if (state.ignored) {
    accountCache.ignoredIds.add(appId);
  } else {
    accountCache.ignoredIds.delete(appId);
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
