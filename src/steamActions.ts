import {
  accountCache,
  captureStoreAccount,
  isCurrentStoreAccount,
  resolveDynamicStore,
  type StoreAccountSnapshot,
} from "./steamAccount";
import { fetchSteamUserGameInterestState, resolveSteamWishlistService, sendSteamAppIdServiceMsg } from "./steamMessages";
import { findSteamValue } from "./steamModules";

declare const SteamClient: any;

export type SteamIgnoreReason = "not_interested" | "owned_elsewhere";
export type SteamActionResult = { synced: boolean; method: string; debug?: string };

type StoreMethod = { name: string; fn?: (...args: any[]) => any; args: any[] };

const INVALID_APP: SteamActionResult = { synced: false, method: "invalid", debug: "invalid_appid" };
const ACCOUNT_CHANGED: SteamActionResult = { synced: false, method: "account_changed", debug: "account_changed" };

function errorTrace(err: unknown, length = 24): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, length);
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

function isExplicitSteamIgnoreFailure(res: any): boolean {
  if (res === false || res === 0) return true;
  if (res && typeof res === "object") {
    if (res.success === false || res.success === 0 || res.success === 2) return true;
    if (typeof res.BSuccess === "function" && !res.BSuccess()) return true;
    if (typeof res.GetEResult === "function" && Number(res.GetEResult()) !== 1) return true;
  }
  return false;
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
    if (accountCache.webConfig === undefined) {
      accountCache.webConfig =
        findSteamValue(
          (e: any) =>
            e &&
            typeof e === "object" &&
            typeof e.STORE_BASE_URL === "string" &&
            typeof e.SESSIONID === "string" &&
            e.SESSIONID.length > 0
        ) ?? null;
    }
    if (accountCache.webConfig && typeof accountCache.webConfig.SESSIONID === "string" && accountCache.webConfig.SESSIONID.trim()) {
      return accountCache.webConfig.SESSIONID.trim();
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

function rememberIgnored(appId: number, ignored: boolean, steamReason: number): void {
  if (ignored) {
    accountCache.interest.set(appId, {
      state: { owned: false, wishlist: false, ignored: true, temporarilyOwned: false },
      fetchedAt: Date.now(),
    });
    accountCache.ignoredIds.add(appId);
  } else {
    accountCache.interest.delete(appId);
    accountCache.ignoredIds.delete(appId);
  }
  try {
    const dyn = resolveDynamicStore();
    if (ignored) dyn?.m_setIgnoredApps?.add?.(appId);
    else dyn?.m_setIgnoredApps?.delete?.(appId);
    if (dyn?.m_mapIgnoredApps instanceof Map) {
      if (ignored) dyn.m_mapIgnoredApps.set(appId, steamReason);
      else dyn.m_mapIgnoredApps.delete(appId);
    }
  } catch {
    // Ignore read-only collections
  }
}

function rememberWishlisted(appId: number, wishlisted: boolean): void {
  const prev = wishlisted ? undefined : accountCache.interest.get(appId)?.state;
  accountCache.interest.set(appId, {
    state: {
      owned: prev?.owned ?? false,
      wishlist: wishlisted,
      ignored: prev?.ignored ?? false,
      temporarilyOwned: prev?.temporarilyOwned ?? false,
    },
    fetchedAt: Date.now(),
  });
  try {
    const ids = resolveDynamicStore()?.m_setWishlistedApps;
    if (wishlisted) ids?.add?.(appId);
    else ids?.delete?.(appId);
  } catch {
    // Ignore read-only collections
  }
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
 * Add or remove a wishlist game via Steam's authenticated CM ServiceTransport, then DynamicStore,
 * then the store web session. `synced` is true only when Steam confirmed or accepted the update.
 */
async function setSteamWishlisted(appId: number, wishlisted: boolean): Promise<SteamActionResult> {
  if (!Number.isInteger(appId) || appId <= 0) return INVALID_APP;

  const account = captureStoreAccount();
  const changed = () => !isCurrentStoreAccount(account);
  const trace: string[] = [];
  const action = wishlisted ? "AddToWishlist" : "RemoveFromWishlist";
  const confirm = (method: string): SteamActionResult => {
    rememberWishlisted(appId, wishlisted);
    return { synced: true, method };
  };

  // 1. Direct authenticated Steam CM RPC. Prefer Valve's compiled Wishlist service and protobuf
  // response classes so response deserialization matches steamui's runtime exactly.
  const wishlistSvc = resolveSteamWishlistService();
  const cmRes = await sendSteamAppIdServiceMsg(`Wishlist.${action}#1`, appId, {
    reqProtoName: `CWishlist_${action}_Request`,
    respProtoName: `CWishlist_${action}_Response`,
    allowNoResponseClass: true,
    expectedAccount: account,
    serviceCall: wishlistSvc
      ? (transport, reqMsg) => wishlistSvc[action](transport, reqMsg)
      : undefined,
  });
  if (changed()) return ACCOUNT_CHANGED;
  if (cmRes.ok) return confirm(wishlistSvc ? "cm_wishlist_svc" : "cm_wishlist_raw");
  trace.push(`cm=${cmRes.detail}`);

  // 2. Fallback: Steam dynamicStore methods if loaded in this context
  try {
    const dyn = resolveDynamicStore();
    const methods: StoreMethod[] = [
      { name: "UpdateAppWishlist", fn: dyn?.UpdateAppWishlist, args: [appId, wishlisted] },
      { name: action, fn: dyn?.[action], args: [appId] },
      { name: "SetAppWishlisted", fn: dyn?.SetAppWishlisted, args: [appId, wishlisted] },
      { name: "ModifyWishlist", fn: dyn?.ModifyWishlist, args: [appId, wishlisted] },
    ].filter(({ fn }) => typeof fn === "function");
    if (!methods.length) trace.push(dyn ? "dyn=nomethod" : "dyn=none");
    for (const { name, fn, args } of methods) {
      if (changed()) return ACCOUNT_CHANGED;
      try {
        const res = await fn!.apply(dyn, args);
        if (changed()) return ACCOUNT_CHANGED;
        const confirmed = typeof dyn.BIsAppWishlisted === "function" &&
          Boolean(dyn.BIsAppWishlisted(appId)) === wishlisted;
        if (isSteamActionSuccess(res) || confirmed) return confirm(name);
        trace.push(`dyn:${name}=${typeof res}`);
      } catch (err) {
        if (changed()) return ACCOUNT_CHANGED;
        trace.push(`dyn:${name}=err:${errorTrace(err)}`);
      }
    }
  } catch {
    if (changed()) return ACCOUNT_CHANGED;
    trace.push("dyn=throw");
  }

  // 3. Fallback: Store web session endpoint (`mode: "no-cors"`).
  // Passing URLSearchParams directly lets Fetch set the CORS-safelisted form Content-Type
  // while sending Steam cookies + sessionid. Opaque responses do not confirm HTTP success,
  // so require authoritative CM verification below.
  if (changed()) return ACCOUNT_CHANGED;
  let webOpaqueSent = false;
  try {
    const sessionId = await resolveSteamWebSessionId();
    if (changed()) return ACCOUNT_CHANGED;
    if (sessionId && typeof fetch === "function") {
      const resp = await fetch(`https://store.steampowered.com/api/${action.toLowerCase()}`, {
        method: "POST",
        mode: "no-cors",
        credentials: "include",
        body: new URLSearchParams({ sessionid: sessionId, appid: String(appId) }),
      });
      if (changed()) return ACCOUNT_CHANGED;
      if (resp.type === "opaque") {
        webOpaqueSent = true;
        trace.push("web=opaque");
      } else if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (changed()) return ACCOUNT_CHANGED;
        if (
          data === null ||
          isSteamActionSuccess(data) ||
          (typeof data === "object" && data.success !== false && data.success !== 0)
        ) {
          return confirm("web_session");
        }
        trace.push("web=json_fail");
      } else {
        trace.push(`web=http_${resp.status}_${resp.type}`);
      }
    } else {
      trace.push("web=nosess");
    }
  } catch (err) {
    if (changed()) return ACCOUNT_CHANGED;
    trace.push(`web=err:${errorTrace(err)}`);
  }

  // 4. Final authoritative check: if an earlier path (e.g. CM RPC or no-cors web POST)
  // succeeded on Steam's server, `GetUserGameInterestState` confirms it.
  if (changed()) return ACCOUNT_CHANGED;
  const verified = await verifyWishlistInterestState(appId, wishlisted, webOpaqueSent, account);
  if (changed()) return ACCOUNT_CHANGED;
  if (verified) return confirm(webOpaqueSent ? "web_session_verified" : "verified_interest");

  const debug = trace.join("|");
  console.warn(`[WishlistBrowser] ${action} failed`, appId, debug);
  return { synced: false, method: "none", debug };
}

export function addAppToSteamWishlist(appId: number): Promise<SteamActionResult> {
  return setSteamWishlisted(appId, true);
}

export function removeAppFromSteamWishlist(appId: number): Promise<SteamActionResult> {
  return setSteamWishlisted(appId, false);
}

/**
 * Update Steam's ignore list via SteamUI's `CDynamicStore.UpdateAppIgnore(appId, ignored, snr, reason)`
 * or the Store web session endpoint, then authoritatively verify with `Store.GetUserGameInterestState#1`.
 * Steam ignore_reason is 0 for "not interested" and 2 for "played on another platform".
 */
async function setSteamIgnored(appId: number, ignored: boolean, steamReason: number): Promise<SteamActionResult> {
  if (!Number.isInteger(appId) || appId <= 0) return INVALID_APP;

  const account = captureStoreAccount();
  const changed = () => !isCurrentStoreAccount(account);
  const trace: string[] = [];
  const confirm = (method: string): SteamActionResult => {
    rememberIgnored(appId, ignored, steamReason);
    return { synced: true, method };
  };
  const isVerified = async () =>
    (await fetchSteamUserGameInterestState(appId, { bypassCache: true }))?.ignored === ignored;

  // The caller has already restored the game locally, whatever Steam says.
  if (!ignored) rememberIgnored(appId, false, steamReason);

  // 1. SteamUI DynamicStore
  try {
    const dyn = resolveDynamicStore();
    const methods: StoreMethod[] = [
      { name: "UpdateAppIgnore", fn: dyn?.UpdateAppIgnore, args: [appId, ignored, "1_5_9__", steamReason] },
      { name: "SetAppIgnored", fn: dyn?.SetAppIgnored, args: [appId, ignored, steamReason] },
      { name: "IgnoreApp", fn: ignored ? dyn?.IgnoreApp : undefined, args: [appId, steamReason] },
    ].filter(({ fn }) => typeof fn === "function");
    if (!methods.length) trace.push(dyn ? "dyn=nomethod" : "dyn=none");
    for (const { name, fn, args } of methods) {
      if (changed()) return ACCOUNT_CHANGED;
      try {
        const res = await fn!.apply(dyn, args);
        if (changed()) return ACCOUNT_CHANGED;
        if (isExplicitSteamIgnoreFailure(res)) {
          trace.push(`dyn:${name}=fail_${res?.success ?? typeof res}`);
          continue;
        }
        if (isSteamActionSuccess(res)) return confirm(`dyn_${name}`);
        // Steam's /recommended/ignorerecommendation often returns empty/200; verify via CM RPC
        const verified = await isVerified();
        if (changed()) return ACCOUNT_CHANGED;
        if (verified) return confirm(`dyn_${name}_verified`);
        trace.push(`dyn:${name}=unverified`);
      } catch (err) {
        if (changed()) return ACCOUNT_CHANGED;
        trace.push(`dyn:${name}=err:${errorTrace(err)}`);
      }
    }
  } catch {
    if (changed()) return ACCOUNT_CHANGED;
    trace.push("dyn=throw");
  }

  // 2. Fallback: Store web session POST (same payload as SteamUI's CDynamicStore.UpdateAppIgnore)
  if (changed()) return ACCOUNT_CHANGED;
  try {
    const sessionId = await resolveSteamWebSessionId();
    if (changed()) return ACCOUNT_CHANGED;
    if (sessionId && typeof fetch === "function") {
      const fields = {
        sessionid: sessionId,
        appid: String(appId),
        remove: ignored ? "0" : "1",
        snr: "1_5_9__",
        ignore_reason: String(steamReason),
      };
      const form = new FormData();
      for (const [name, value] of Object.entries(fields)) form.append(name, value);

      const url = "https://store.steampowered.com/recommended/ignorerecommendation";
      try {
        const resp = await fetch(url, { method: "POST", credentials: "include", body: form });
        if (changed()) return ACCOUNT_CHANGED;
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          if (changed()) return ACCOUNT_CHANGED;
          if (isExplicitSteamIgnoreFailure(data)) {
            trace.push(`web=json_fail_${data?.success ?? "0"}`);
          } else {
            if (isSteamActionSuccess(data)) return confirm("web_session");
            const verified = await isVerified();
            if (changed()) return ACCOUNT_CHANGED;
            if (verified) return confirm("web_session_verified");
            trace.push("web=unverified");
          }
        } else {
          trace.push(`web=http_${resp.status}`);
        }
      } catch (corsErr) {
        if (changed()) return ACCOUNT_CHANGED;
        // Retry with URLSearchParams + no-cors, then require authoritative CM verification below
        await fetch(`${url}/`, {
          method: "POST",
          mode: "no-cors",
          credentials: "include",
          body: new URLSearchParams(fields),
        });
        if (changed()) return ACCOUNT_CHANGED;
        trace.push(`web=nocors(${errorTrace(corsErr, 16)})`);
      }
    } else {
      trace.push("web=nosess");
    }
  } catch (err) {
    if (changed()) return ACCOUNT_CHANGED;
    trace.push(`web=err:${errorTrace(err)}`);
  }

  // 3. Final authoritative check via Store.GetUserGameInterestState#1
  if (changed()) return ACCOUNT_CHANGED;
  const verified = await isVerified();
  if (changed()) return ACCOUNT_CHANGED;
  if (verified) return confirm("verified_interest");

  const debug = trace.join("|");
  console.warn(`[WishlistBrowser] ${ignored ? "Ignore" : "Unignore"} failed`, appId, debug);
  return { synced: false, method: "none", debug };
}

/** Callers also save the ignore in the plugin DB, so it sticks in Discover even when Steam can't confirm it. */
export function ignoreAppInSteamClient(
  appId: number,
  reason: SteamIgnoreReason = "not_interested"
): Promise<SteamActionResult> {
  return setSteamIgnored(appId, true, reason === "owned_elsewhere" ? 2 : 0);
}

export function unignoreAppInSteamClient(appId: number): Promise<SteamActionResult> {
  return setSteamIgnored(appId, false, 0);
}
