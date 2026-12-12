import { findModuleExport } from "@decky/ui";

declare const App: any;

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

let cachedProtoMsgClass: any | undefined;
const protoClassByNameCache = new Map<string, any>();

export function resolveServiceTransport(): any {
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

export function resolveProtoMsgClass(): any {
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

export function resolveProtoClassByName(className: string): any {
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
