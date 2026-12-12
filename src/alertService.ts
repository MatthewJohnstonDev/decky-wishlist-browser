import { call, toaster } from "@decky/api";
import { detectCountryCode, detectCurrentSteamId } from "./steamClient";
import { observe, readAlerts, type PriceAlert, type Quote } from "./alerts";
import { computeDealMetrics, formatPrice } from "./utils";

const listeners = new Set<() => void>();
export function subscribeAlerts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function key(account: string) {
  if (!account || account !== detectCurrentSteamId()) throw new Error("Steam account unavailable");
  return "decky-wishlist-browser:alerts:v1:" + account;
}

export function loadAlerts(account: string) {
  return readAlerts(window.localStorage.getItem(key(account)));
}

function save(account: string, alerts: PriceAlert[]) {
  window.localStorage.setItem(key(account), JSON.stringify(alerts));
  listeners.forEach(fn => fn());
}

export function updateAlert(account: string, id: number, next?: PriceAlert) {
  const alerts = loadAlerts(account).filter(a => a.appId !== id);
  if (next) alerts.unshift(next);
  save(account, alerts);
}

interface Result { items: Quote[]; itadError: boolean; itadConfigured: boolean }
let generation = 0;
let pending = Promise.resolve();

export function checkAlerts(account: string, id?: number) {
  const session = generation;
  const current = () => session === generation && account === detectCurrentSteamId();
  const task = pending.then(async () => {
    if (!account || !current()) return;
    const active = loadAlerts(account).filter(a => !a.paused && (!id || a.appId === id));
    if (!active.length) return;
    const country = await detectCountryCode();
    const results = new Map<number, Result>();
    for (let i = 0; i < active.length; i += 50) {
      if (!current()) return;
      const batch = active.slice(i, i + 50);
      const steamOnly = batch.every(a => a.steamOnly && a.mode !== "low");
      const response = await call<[number[], string, boolean], Result>(
        "get_alert_prices", batch.map(a => a.appId), country, steamOnly);
      batch.forEach(a => results.set(a.appId, response));
    }
    if (!current()) return;
    const now = Date.now() / 1000;
    const hits: PriceAlert[] = [];
    // Re-read after network I/O so edits, pauses and deletions always win.
    const updated = loadAlerts(account).map(alert => {
      const result = results.get(alert.appId);
      const quote = result?.items.find(item => item.appId === alert.appId);
      if (!result || !quote || alert.paused ||
          !active.some(a => a.appId === alert.appId && a.mode === alert.mode &&
            a.steamOnly === alert.steamOnly && a.target === alert.target)) return alert;
      const deal = computeDealMetrics(alert.steamOnly ? { ...quote, itad: null } : quote, now);
      const low = quote.itad?.lowest;
      const { next, notify } = observe(alert, {
        price: deal.bestPriceCents, shop: deal.bestShopName, discount: deal.bestDiscountPct,
        currency: deal.currency, expiry: deal.expiry,
        low: low?.currency === deal.currency ? low.priceCents : null,
        incomplete: deal.steamCents == null || (!alert.steamOnly && result.itadError),
      }, now);
      if (notify) hits.push(next);
      return next;
    });
    save(account, updated);
    if (hits.length) {
      const first = hits[0];
      toaster.toast({
        title: hits.length === 1 ? "Price alert · " + first.name : hits.length + " price alerts matched",
        body: hits.length === 1 ? formatPrice(first.last!.price, first.currency) + " · " + first.last!.shop
          : hits.slice(0, 3).map(a => a.name).join(", ") + " · See Price alerts",
      });
    }
  });
  pending = task.catch(() => {});
  return task;
}

export function startAlertChecks() {
  const run = () => void checkAlerts(detectCurrentSteamId()).catch(() => {
    console.warn("Wishlist Browser could not check price alerts");
  });
  const initial = setTimeout(run, 15000);
  const hourly = setInterval(run, 3600000);
  return () => {
    generation++;
    clearTimeout(initial);
    clearInterval(hourly);
  };
}
