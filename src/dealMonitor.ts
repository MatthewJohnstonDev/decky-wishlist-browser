import { call } from "@decky/api";
import { getSession, subscribeSession } from "./browserSession";
import { dealPriceScope, normalizeNotifyMode, observe } from "./changes";
import { updateJournal } from "./dealJournal";
import { detectCountryCode, detectCurrentSteamId, readClientWishlistAppIds } from "./steamClient";
import { subscribeToSteamResume } from "./steamModules";
import type { WishlistSettings } from "./types";
import { applyWishlistResponseToCache, getWishlistRequestKey, selectBrowserAccount, uiStateCache } from "./uiStateCache";
import { requestWishlist } from "./wishlistRequest";

const CHECK_INTERVAL = 30 * 60_000;
const SETTLE_DELAY = 20_000;
const SIGN_IN_RETRY = 60_000;

// The QAM and route both unmount. Keep a single timer for the plugin lifetime.
export function startDealMonitor() {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let checking = false;
  let revision = 0;
  let mode = getSession().settings.newDealsNotify;
  let pricing = getSession().pricingRevision;

  async function check(account: string) {
    const generation = revision;
    const current = () => !stopped && generation === revision && detectCurrentSteamId() === account;
    const settings = await call<[], WishlistSettings>("get_settings");
    const notify = normalizeNotifyMode(settings.newDealsNotify);
    if (!current() || notify === "off" || (settings.steamIdOverride && settings.steamIdOverride !== account)) return;

    const country = await detectCountryCode();
    if (!current()) return;
    const clientIds = readClientWishlistAppIds();
    const key = getWishlistRequestKey(settings, account, country, clientIds);
    const fetchedAt = uiStateCache.fetchedAt;
    const pending = uiStateCache.pendingWishlistPrefetch;
    // Non-forced calls share the backend's per-store caches and in-flight requests.
    const response = await (pending?.requestKey === key
      ? pending.promise : requestWishlist(account, country, clientIds, false));
    // A shared prefetch may already have populated the cache. Only abandon
    // this result when a different refresh overtook it.
    const stillLatest = () => current() &&
      (fetchedAt === uiStateCache.fetchedAt || uiStateCache.games === response.items);
    if (!stillLatest() || response.steamId !== account || response.status !== "ok" || response.itadError) return;
    if (response.items.length) {
      const prices = dealPriceScope(response.itadConfigured, response.settings ?? settings);
      const now = Date.now();
      await updateJournal(account, old => observe(old, response.items, response.country, prices, true, now),
        { games: response.items, mode: notify, nowSec: now / 1000 }, stillLatest);
    }
    if (!current() || fetchedAt !== uiStateCache.fetchedAt) return;
    selectBrowserAccount(account);
    applyWishlistResponseToCache(response, key, country);
  }

  function schedule(delay: number) {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (stopped || checking) return;
      const account = detectCurrentSteamId();
      if (!account) {
        schedule(SIGN_IN_RETRY);
        return;
      }
      checking = true;
      const generation = revision;
      try {
        await check(account);
      } catch {
        // Steam may still be signing in or offline. Retry on the next check.
      } finally {
        checking = false;
        if (!stopped) schedule(generation === revision ? CHECK_INTERVAL : SETTLE_DELAY);
      }
    }, delay);
  }

  const unsubscribe = subscribeSession(() => {
    const session = getSession();
    if (session.settings.newDealsNotify === mode && session.pricingRevision === pricing) return;
    mode = session.settings.newDealsNotify;
    pricing = session.pricingRevision;
    revision++;
    schedule(SETTLE_DELAY);
  });
  const unsubscribeWake = subscribeToSteamResume(() => {
    // A request that started before suspend may return stale prices.
    revision++;
    schedule(SETTLE_DELAY);
  });
  schedule(SETTLE_DELAY);
  return () => {
    stopped = true;
    clearTimeout(timer);
    unsubscribe();
    unsubscribeWake?.();
  };
}
