import { indexHeroic, readHeroic } from "./heroic";
import { readDocument, writeDocument } from "./userData";
import { call, toaster } from "@decky/api";
import { detectCountryCode, detectCurrentSteamId } from "./steamClient";
import { normalizeAlerts, observe, readAlerts, type PriceAlert, type Quote } from "./alerts";
import { computeDealMetrics, formatPrice } from "./utils";

const listeners = new Set<() => void>();
export function subscribeAlerts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function read(account: string) {
  const doc = await readDocument(account, "alerts", () =>
    readAlerts(window.localStorage.getItem("decky-wishlist-browser:alerts:v1:" + account)));
  return { ...doc, data: normalizeAlerts(doc.data) };
}

export async function loadAlerts(account: string) {
  return (await read(account)).data;
}

// Serialize short read-modify-write operations, never the network quote lookup.
let writes = Promise.resolve();
function mutate(account: string, apply: (alerts: PriceAlert[]) => PriceAlert[]) {
  const task = writes.then(async () => {
    const { revision, data } = await read(account);
    const next = apply(data);
    if (next === data) return;
    await writeDocument(account, "alerts", revision, next);
    listeners.forEach(fn => fn());
  });
  writes = task.catch(() => {});
  return task;
}

export function updateAlert(account: string, id: number, next?: PriceAlert) {
  return mutate(account, alerts => {
    const rest = alerts.filter(a => a.appId !== id);
    return next ? [next, ...rest] : rest;
  });
}

export async function addAlerts(account: string, candidates: PriceAlert[]) {
  let added: PriceAlert[] = [];
  await mutate(account, alerts => {
    const existing = new Set(alerts.map(a => a.appId));
    added = candidates.filter(a => {
      if (existing.has(a.appId)) return false;
      existing.add(a.appId);
      return true;
    });
    return added.length ? [...added, ...alerts] : alerts;
  });
  return added.map(a => a.appId);
}

interface Result { items: Quote[]; itadError: boolean; itadConfigured: boolean }
let generation = 0;
let pending = Promise.resolve();

export function checkAlerts(account: string, id?: number | number[]) {
  const session = generation;
  const current = () => session === generation && account === detectCurrentSteamId();
  const task = pending.then(async () => {
    if (!account || !current()) return;
    const requested = id == null ? null : new Set(Array.isArray(id) ? id : [id]);
    let active = (await loadAlerts(account)).filter(a => !a.paused && (!requested || requested.has(a.appId)));
    if (active.length && /^\d{17}$/.test(account)) {
      // The backend only reads caches for the opted-in account with muting enabled.
      const libraries = await readHeroic(account, true).catch(() => null);
      if (libraries) {
        const index = indexHeroic(libraries);
        active = active.filter(alert => !index.owns(alert.name));
      }
    }
    const rules = new Map(active.map(a => [a.appId, a]));
    if (!active.length) return;
    const country = await detectCountryCode();
    const results = new Map<number, { quote: Quote; itadError: boolean }>();
    let failed = false;
    for (let i = 0; i < active.length; i += 50) {
      if (!current()) return;
      const batch = active.slice(i, i + 50);
      const itadIds = batch.filter(a => !a.steamOnly || a.mode === "low").map(a => a.appId);
      try {
        const response = await call<[number[], string, boolean, number[]], Result>(
          "get_alert_prices", batch.map(a => a.appId), country, !itadIds.length, itadIds);
        for (const quote of response.items) results.set(quote.appId, { quote, itadError: response.itadError });
      } catch {
        // Preserve successful batches and leave failed observations untouched for retry.
        failed = true;
      }
    }
    if (!current()) return;
    if (failed && !results.size) throw new Error("No price batches available");
    const now = Date.now() / 1000;
    const hits: PriceAlert[] = [];
    // Re-read after network I/O so edits, pauses and deletions always win.
    await mutate(account, alerts => alerts.map(alert => {
      const result = results.get(alert.appId);
      const quote = result?.quote;
      const rule = rules.get(alert.appId);
      if (session !== generation || !result || !quote || alert.paused || !rule || rule.mode !== alert.mode ||
          rule.steamOnly !== alert.steamOnly || rule.target !== alert.target || rule.currency !== alert.currency) return alert;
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
    }));
    if (current() && hits.length) {
      const first = hits[0];
      toaster.toast({
        title: hits.length === 1 ? "Price alert · " + first.name : hits.length + " price alerts matched",
        body: hits.length === 1 ? formatPrice(first.last!.price, first.currency) + " · " + first.last!.shop
          : hits.slice(0, 3).map(a => a.name).join(", ") + " · See Price alerts",
      });
    }
    if (failed) throw new Error("Some price batches unavailable");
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
