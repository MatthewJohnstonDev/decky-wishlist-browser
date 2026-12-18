import { toaster } from "@decky/api";

// Keep the original device-local keys used by the player.
const keys = { autoplay: "dwb-muted-autoplay", sound: "dwb-trailer-sound" };
export type TrailerPreference = keyof typeof keys;

export function readTrailerPreference(name: TrailerPreference) {
  try { return window.localStorage.getItem(keys[name]) !== "false"; }
  catch { return true; }
}

export function saveTrailerPreference(name: TrailerPreference, value: boolean) {
  try { window.localStorage.setItem(keys[name], String(value)); }
  catch { toaster.toast({ title: "Trailer settings", body: "Couldn’t save this preference on this device." }); }
}
