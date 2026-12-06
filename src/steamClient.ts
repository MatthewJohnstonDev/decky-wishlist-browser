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
