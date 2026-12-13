import { call } from "@decky/api";
import { detectCurrentSteamId } from "./steamClient";

type Kind = "organizer" | "changes";
export interface Document<T> { revision: number; data: T }

function ensureCurrent(account: string) {
  if (!account || account !== detectCurrentSteamId()) throw new Error("Steam account unavailable");
}

export async function writeDocument<T>(account: string, kind: Kind, revision: number, data: T) {
  ensureCurrent(account);
  const result = await call<[string, Kind, number, T], { saved: boolean; revision: number }>(
    "save_user_data", account, kind, revision, data);
  ensureCurrent(account);
  if (!result.saved) throw new Error("Data changed. Reopen and try again.");
  return result.revision;
}

export async function readDocument<T>(account: string, kind: Kind, legacy: () => T): Promise<Document<T>> {
  const read = async () => {
    ensureCurrent(account);
    const result = await call<[string, Kind], Document<T>>("get_user_data", account, kind);
    ensureCurrent(account);
    return result;
  };
  const current = await read();
  if (current.revision !== 0) return current;
  // Leave the account-specific legacy copy intact for rollback. Never import shared "local" data.
  const data = legacy();
  try {
    return { revision: await writeDocument(account, kind, 0, data), data };
  } catch (error) {
    // Another window can win the first import.
    const latest = await read();
    if (latest.revision > 0) return latest;
    throw error;
  }
}
