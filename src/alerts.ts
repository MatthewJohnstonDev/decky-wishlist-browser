import type { WishlistGame } from "./types";
import { COUNTRY_TO_CURRENCY } from "./formatting.ts";

export type Quote = Pick<WishlistGame, "appId" | "country" | "currency" | "priceCents" | "originalPriceCents" |
  "discountPct" | "discountEndDate" | "isFree" | "itad">;

export interface PriceAlert {
  appId: number;
  name: string;
  currency: string;
  mode: "price" | "discount" | "low";
  target: number;
  steamOnly: boolean;
  paused?: boolean;
  matched?: boolean;
  last?: { price: number; shop: string; checked: number; expiry: number | null };
  issue?: string;
}

export function parseTarget(mode: PriceAlert["mode"], input: string): number | null {
  if (mode === "low") return 0;
  const value = input.trim().replace(",", ".");
  if (mode === "discount") return /^\d{1,3}$/.test(value) && +value > 0 && +value <= 100 ? +value : null;
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(value)) return null;
  return Math.round(Number(value) * 100);
}

export function normalizeAlertCurrency(code: string): string {
  const upper = code.trim().toUpperCase();
  return COUNTRY_TO_CURRENCY[upper] ?? upper;
}

export function normalizeAlerts(alerts: PriceAlert[]): PriceAlert[] {
  let changed = false;
  const next = alerts.map(a => {
    const currency = normalizeAlertCurrency(a.currency);
    if (currency === a.currency) return a;
    changed = true;
    return a.issue?.startsWith("Currency changed")
      ? { ...a, currency, issue: undefined }
      : { ...a, currency };
  });
  return changed ? next : alerts;
}

export function readAlerts(raw: string | null): PriceAlert[] {
  const data = JSON.parse(raw ?? "[]");
  if (!Array.isArray(data) || !data.every(a => a && Number.isSafeInteger(a.appId) && a.appId > 0 &&
      typeof a.name === "string" && typeof a.currency === "string" && typeof a.steamOnly === "boolean" &&
      ["price", "discount", "low"].includes(a.mode) && Number.isSafeInteger(a.target) && a.target >= 0)) {
    throw new Error("Invalid saved alerts");
  }
  return normalizeAlerts(data);
}

export interface Observation {
  price: number | null;
  discount: number;
  shop: string;
  currency: string;
  low: number | null;
  expiry: number | null;
  incomplete: boolean;
}

// A missing price or partial response cannot establish that a sale ended.
export function observe(alert: PriceAlert, offer: Observation, now: number) {
  const { price, discount, shop, currency, low, expiry, incomplete } = offer;
  const skip = (issue: string) => ({ next: { ...alert, issue }, notify: false });
  if (alert.paused) return { next: alert, notify: false };
  if (alert.currency !== currency) return skip("Currency changed · edit from Game actions");
  if (price == null || price < 0 || (expiry != null && expiry <= now)) return skip("Price unavailable");
  if (alert.mode === "low" && low == null) return skip("Historical low unavailable · check ITAD");
  const matched = alert.mode === "price" ? price <= alert.target :
    alert.mode === "discount" ? discount >= alert.target : price <= low!;
  if (!matched && incomplete) return skip("Some prices unavailable");
  return {
    next: { ...alert, matched, last: { price, shop, expiry, checked: now }, issue: undefined },
    notify: matched && !alert.matched,
  };
}
