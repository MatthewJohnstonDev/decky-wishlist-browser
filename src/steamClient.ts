import { findModule, Navigation } from "@decky/ui";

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

export function openDiscoveryQueueWeb(): void {
  openWebUrl("https://store.steampowered.com/explore/");
}

export function openPersonalCalendarWeb(): void {
  openWebUrl("https://store.steampowered.com/personalcalendar");
}

function isValidWebApiToken(candidate: unknown): candidate is string {
  return (
    typeof candidate === "string" &&
    candidate.length >= 20 &&
    candidate.length <= 2048 &&
    !/\s/.test(candidate)
  );
}

export async function readSteamWebApiToken(): Promise<string> {
  try {
    const t = App?.m_CurrentUser?.strWebAPIToken;
    if (isValidWebApiToken(t)) return t;
  } catch {
    // Ignore
  }

  try {
    const t = App?.GetCurrentUser?.()?.strWebAPIToken;
    if (isValidWebApiToken(t)) return t;
  } catch {
    // Ignore
  }

  try {
    if (typeof SteamClient?.User?.GetWebAPIToken === "function") {
      const t = await SteamClient.User.GetWebAPIToken();
      if (isValidWebApiToken(t)) return t;
    }
  } catch {
    // Ignore
  }

  try {
    const win = window as any;
    for (const candidate of [
      win?.ApplicationConfig?.WEBAPI_TOKEN,
      win?.SSR?.renderContext?.webapi_token,
      win?.g_rgAppConfig?.webapi_token,
    ]) {
      if (isValidWebApiToken(candidate)) return candidate;
    }
  } catch {
    // Ignore
  }

  try {
    const mod = findModule(
      (m: any) =>
        m &&
        typeof m === "object" &&
        (isValidWebApiToken(m.webapi_token) ||
          isValidWebApiToken(m.strWebAPIToken) ||
          isValidWebApiToken(m.m_strWebAPIToken))
    );
    if (mod && typeof mod === "object") {
      for (const candidate of [mod.webapi_token, mod.strWebAPIToken, mod.m_strWebAPIToken]) {
        if (isValidWebApiToken(candidate)) return candidate;
      }
    }
  } catch {
    // Ignore webpack scan errors
  }

  return "";
}

export async function tryClientAddToWishlist(appId: number): Promise<boolean> {
  if (!Number.isInteger(appId) || appId <= 0) return false;

  const tryStore = async (store: any): Promise<boolean> => {
    if (!store || typeof store !== "object") return false;
    try {
      if (typeof store.UpdateAppWishlist === "function") {
        await store.UpdateAppWishlist(appId, true);
        return true;
      }
      if (typeof store.AddToWishlist === "function") {
        await store.AddToWishlist(appId);
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  try {
    if (await tryStore((window as any).dynamicStore)) {
      return true;
    }
  } catch {
    // Ignore
  }

  try {
    const mod = findModule(
      (m: any) =>
        m &&
        typeof m === "object" &&
        ("UpdateAppWishlist" in m || "AddToWishlist" in m || "BIsAppWishlisted" in m)
    );
    if (await tryStore(mod)) {
      return true;
    }
    if (mod && typeof mod === "object") {
      for (const val of Object.values(mod)) {
        if (await tryStore(val)) {
          return true;
        }
      }
    }
  } catch {
    // Ignore webpack scan errors
  }

  return false;
}
