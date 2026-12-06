import { findModule, findModuleExport, getFocusNavController, Navigation } from "@decky/ui";
import {
  decodeSteamInterestStateProtobuf,
  encodeSteamAppIdProtobuf,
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
  try {
    const code = await SteamClient?.User?.GetIPCountry?.();
    if (typeof code === "string" && /^[A-Za-z]{2}$/.test(code.trim())) {
      return code.trim().toUpperCase();
    }
  } catch {
    // Ignore IP country lookup error
  }
  return "US";
}

export function readClientWishlistAppIds(): number[] {
  const result = new Set<number>();

  const extractFromStore = (store: any) => {
    if (!store || typeof store !== "object") return;
    const candidates = [store.m_setWishlistedApps, store.m_setWishlist, store.rgWishlist];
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
    extractFromStore((window as any).dynamicStore);
  } catch {
    // Ignore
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

function resolveDynamicStore(): any {
  try {
    const direct = (window as any).dynamicStore ?? (globalThis as any).dynamicStore;
    if (direct && typeof direct === "object") {
      return direct;
    }
  } catch {
    // Ignore
  }

  try {
    const mod = findModule(
      (m: any) =>
        m &&
        typeof m === "object" &&
        ("BIsAppWishlisted" in m || "m_setWishlistedApps" in m || "m_setOwnedApps" in m)
    );
    if (mod && typeof mod === "object") {
      if ("BIsAppWishlisted" in mod || "m_setOwnedApps" in mod || "m_setIgnoredApps" in mod) {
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
          return val;
        }
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

/**
 * Collect Steam AppIDs that the current user owns, has ignored, or has on their wishlist.
 */
export function readClientExcludedAppIds(extraWishlistIds: number[] = []): number[] {
  const excluded = new Set<number>();

  for (const id of extraWishlistIds) {
    if (Number.isInteger(id) && id > 0 && id < 2147483648) {
      excluded.add(id);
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
    }
  } catch {
    // Ignore
  }

  try {
    const appStore = (globalThis as any).appStore ?? (window as any).appStore;
    if (appStore && typeof appStore === "object") {
      collectPositiveSteamAppIds(appStore.allApps, excluded);
      collectPositiveSteamAppIds(appStore.m_mapApps, excluded);
    }
  } catch {
    // Ignore
  }

  return Array.from(excluded);
}

export function isAppExcludedInClient(appId: number, extraExcluded?: Set<number>): boolean {
  if (!Number.isInteger(appId) || appId <= 0) return false;
  if (extraExcluded?.has(appId)) return true;

  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      if (
        dyn.BIsAppOwned?.(appId) ||
        dyn.BIsAppIgnored?.(appId) ||
        dyn.BIsAppWishlisted?.(appId)
      ) {
        return true;
      }
    }
  } catch {
    // Ignore
  }

  try {
    const appStore = (globalThis as any).appStore ?? (window as any).appStore;
    if (appStore?.GetAppOverviewByAppID?.(appId)) {
      return true;
    }
  } catch {
    // Ignore
  }

  return false;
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

let cachedProtoMsgClass: any | undefined;
let cachedWishlistService: any | undefined;
let cachedStoreService: any | undefined;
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

  class RawResponseProto {
    rawBytes: Uint8Array;
    constructor(bytes?: unknown) {
      this.rawBytes = toUint8Array(bytes);
    }
    getClassName(): string {
      return options?.respProtoName || `${methodName}_Response`;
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
    static deserializeBinary(bytes: unknown): RawResponseProto {
      return new RawResponseProto(bytes);
    }
    static deserializeBinaryFromReader(msg: RawResponseProto, reader: any): RawResponseProto {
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
      return { proto: RawResponseProto, fields: {} };
    }
    static fromObject(): RawResponseProto {
      return new RawResponseProto();
    }
  }

  const realRespClass = options?.respProtoName
    ? resolveProtoClassByName(options.respProtoName)
    : null;
  const noResponseClass =
    !realRespClass && options?.allowNoResponseClass
      ? resolveProtoClassByName("NoResponse")
      : null;
  const ResponseClass = realRespClass || noResponseClass || RawResponseProto;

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
    const sessionId = await SteamClient?.URL?.GetWebSessionID?.();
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

/**
 * Best-effort sync of an ignored app to Steam's dynamicStore / web session.
 * `reason`: "not_interested" -> Steam ignore_reason 0; "owned_elsewhere" -> Steam ignore_reason 2 (Played on another platform).
 * Callers also persist the ignore locally in the plugin DB so it always sticks.
 */
export async function ignoreAppInSteamClient(
  appId: number,
  reason: SteamIgnoreReason = "not_interested"
): Promise<boolean> {
  if (!Number.isInteger(appId) || appId <= 0) return false;

  const steamReason = reason === "owned_elsewhere" ? 2 : 0;

  interestStateCache.set(appId, {
    owned: false,
    wishlist: false,
    ignored: true,
    temporarilyOwned: false,
  });

  let synced = false;
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      const candidates: Array<{ fn?: (...args: any[]) => any; args: any[] }> = [
        { fn: dyn.UpdateAppIgnore, args: [appId, true, steamReason] },
        { fn: dyn.SetAppIgnored, args: [appId, true, steamReason] },
        { fn: dyn.IgnoreApp, args: [appId, steamReason] },
      ];
      for (const cand of candidates) {
        if (typeof cand.fn === "function") {
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (isSteamActionSuccess(res) || dyn.BIsAppIgnored?.(appId)) {
              synced = true;
              break;
            }
          } catch {
            // Try next candidate
          }
        }
      }
      // Keep local client store in sync for this session regardless
      try {
        dyn.m_setIgnoredApps?.add?.(appId);
        if (dyn.m_mapIgnoredApps instanceof Map) {
          dyn.m_mapIgnoredApps.set(appId, steamReason);
        }
      } catch {
        // Ignore read-only collections
      }
    }
  } catch {
    // Fall through
  }

  if (!synced) {
    try {
      const sessionId = await SteamClient?.URL?.GetWebSessionID?.();
      if (typeof sessionId === "string" && sessionId.length > 0 && typeof fetch === "function") {
        const body = new URLSearchParams({
          sessionid: sessionId,
          appid: String(appId),
          ignore_reason: String(steamReason),
          remove: "0",
          snr: "1_5_9__",
        });
        const resp = await fetch("https://store.steampowered.com/recommended/ignorerecommendation/", {
          method: "POST",
          mode: "no-cors",
          credentials: "include",
          body,
        });
        if (resp.type === "opaque" || resp.ok) {
          synced = true;
        }
      }
    } catch {
      // Ignore offline / network failures
    }
  }

  return synced;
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
