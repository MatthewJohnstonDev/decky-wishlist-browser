import { findModule, getFocusNavController, Navigation } from "@decky/ui";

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
    if (res.success === true || res.success === 1) return true;
    if (res.bSuccess === true || res.result === 1 || res.eresult === 1) return true;
  }
  return false;
}

/**
 * Attempt to add an app to the user's Steam Wishlist via Steam's dynamicStore
 * or authenticated store web session. Returns `{ synced: true }` when Steam
 * confirmed the update, or `{ synced: false }` so callers can fall back cleanly.
 */
export async function addAppToSteamWishlist(
  appId: number
): Promise<{ synced: boolean; method: string }> {
  if (!Number.isInteger(appId) || appId <= 0) {
    return { synced: false, method: "invalid" };
  }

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
          try {
            const res = await cand.fn.apply(dyn, cand.args);
            if (isSteamActionSuccess(res) || dyn.BIsAppWishlisted?.(appId)) {
              dyn.m_setWishlistedApps?.add?.(appId);
              return { synced: true, method: cand.name };
            }
          } catch {
            // Try next candidate
          }
        }
      }
    }
  } catch {
    // Fall through to web session fallback
  }

  try {
    const sessionId = await SteamClient?.URL?.GetWebSessionID?.();
    if (typeof sessionId === "string" && sessionId.length > 0 && typeof fetch === "function") {
      const body = new URLSearchParams({
        sessionid: sessionId,
        appid: String(appId),
      });
      const resp = await fetch("https://store.steampowered.com/api/addtowishlist", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body: body.toString(),
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (isSteamActionSuccess(data)) {
          resolveDynamicStore()?.m_setWishlistedApps?.add?.(appId);
          return { synced: true, method: "web_session" };
        }
      }
    }
  } catch {
    // Ignore CORS / offline failures
  }

  return { synced: false, method: "none" };
}

/**
 * Best-effort sync of an ignored app to Steam's dynamicStore / web session.
 * Callers also persist the ignore locally in the plugin DB so it always sticks.
 */
export async function ignoreAppInSteamClient(appId: number): Promise<boolean> {
  if (!Number.isInteger(appId) || appId <= 0) return false;

  let synced = false;
  try {
    const dyn = resolveDynamicStore();
    if (dyn) {
      const candidates: Array<{ fn?: (...args: any[]) => any; args: any[] }> = [
        { fn: dyn.UpdateAppIgnore, args: [appId, true] },
        { fn: dyn.SetAppIgnored, args: [appId, true] },
        { fn: dyn.IgnoreApp, args: [appId, 0] },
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
          dyn.m_mapIgnoredApps.set(appId, 0);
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
          snr: "1_5_9__",
        });
        const resp = await fetch("https://store.steampowered.com/recommended/ignorerecommendation/", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
          body: body.toString(),
        });
        if (resp.ok) {
          synced = true;
        }
      }
    } catch {
      // Ignore CORS / offline failures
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
