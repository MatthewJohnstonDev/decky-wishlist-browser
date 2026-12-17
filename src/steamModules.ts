import { findModuleExport, findVar } from "@decky/ui";

// Steam's ES modules keep some services and protobuf classes private. Decky 4
// can search module scope too. Older loaders only expose the export lookup.
export function findSteamValue(matches: (value: any) => boolean): any {
  for (const find of [findModuleExport, findVar]) {
    try {
      const value = find?.(matches);
      if (value != null) return value;
    } catch {
      // A module getter can fail while Steam is still initializing.
    }
  }
  return null;
}

let sleepManager: {
  RegisterForNotifyResumeFromSuspend(callback: () => void): { unregister(): void } | null;
} | undefined;

export function subscribeToSteamResume(wake: () => void) {
  try {
    const subscription = globalThis.SteamClient?.System?.RegisterForOnResumeFromSuspend?.(wake);
    if (subscription) return () => subscription.unregister();
  } catch {
    // Steam moved resume notifications to SleepManager.
  }

  sleepManager ??= findSteamValue(value => typeof value?.RegisterForNotifyResumeFromSuspend === "function");
  try {
    const subscription = sleepManager?.RegisterForNotifyResumeFromSuspend(wake);
    return () => subscription?.unregister();
  } catch {
    // The normal clock timer still runs if Steam's notification registry is unavailable.
  }
}
