import { findModuleExport } from "@decky/ui";
import { detectCurrentSteamId, resolveServiceTransport, resolveProtoMsgClass, resolveProtoClassByName } from "./steamTransport";
import type { SteamFamilyLibrary } from "./types";
import { steamId64ToAccountId } from "./utils";

declare const App: any;
declare const SteamClient: any;

function getCurrentUserObject(): any {
  try {
    return App?.m_CurrentUser ?? App?.GetCurrentUser?.() ?? null;
  } catch {
    return null;
  }
}

export function getAppStoreObject(): any {
  try {
    return (globalThis as any).appStore ?? (window as any).appStore ?? null;
  } catch {
    return null;
  }
}

export function isOverviewSharedFromFamily(overview: any, currentAccountId: number): boolean {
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

export function collectAppStoreOverviews(appStore: any): any[] {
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

let cachedFamilyGroupsService: any | undefined;
let cachedFamilyLibrary: { account: string; data: SteamFamilyLibrary; fetchedAt: number } | null = null;
let pendingFamily: { account: string; task: Promise<SteamFamilyLibrary> } | undefined;
const FAMILY_LIBRARY_TTL_MS = 5 * 60 * 1000;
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
export async function fetchSteamFamilyLibrary(forceRefresh = false): Promise<SteamFamilyLibrary> {
  const account = detectCurrentSteamId();
  if (!forceRefresh && pendingFamily?.account === account) return pendingFamily.task;
  if (
    !forceRefresh &&
    cachedFamilyLibrary?.account === account &&
    Date.now() - cachedFamilyLibrary.fetchedAt < FAMILY_LIBRARY_TTL_MS
  ) {
    return cachedFamilyLibrary.data;
  }

  const task = queryFamilyLibrary(account);
  pendingFamily = { account, task };
  try {
    const data = await task;
    if (pendingFamily?.task === task && account === detectCurrentSteamId()) {
      cachedFamilyLibrary = { account, data, fetchedAt: Date.now() };
    }
    return data;
  } finally {
    if (pendingFamily?.task === task) pendingFamily = undefined;
  }
}

async function queryFamilyLibrary(currentSteamId: string): Promise<SteamFamilyLibrary> {
  const base = readClientFamilyLibrary();
  const copiesByAppId: Record<number, number> = { ...base.copiesByAppId };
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
  return result;
}

/**
 * Check how many Steam Family copies (owned by other family members) exist for a single app.
 */
export async function fetchAppFamilyCopyCount(appId: number): Promise<number> {
  if (!Number.isInteger(appId) || appId <= 0) return 0;

  const currentSteamId = detectCurrentSteamId();
  let count = cachedFamilyLibrary?.account === currentSteamId ? cachedFamilyLibrary.data.copiesByAppId[appId] ?? 0 : 0;

  try {
    const lenders = await SteamClient?.FamilySharing?.GetAvailableLenders?.(appId);
    if (Array.isArray(lenders) && lenders.length > 0) {
      const otherLenders = lenders.filter((l: any) => {
        const sid = String(l?.steamid || "").trim();
        return !sid || !currentSteamId || sid !== currentSteamId;
      });
      if (otherLenders.length > count) {
        count = otherLenders.length;
        if (cachedFamilyLibrary?.account === currentSteamId) {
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

  if (cachedFamilyLibrary?.account === currentSteamId) {
    cachedFamilyLibrary.data.copiesByAppId = {
      ...cachedFamilyLibrary.data.copiesByAppId,
      ...merged,
    };
  }
  return merged;
}
