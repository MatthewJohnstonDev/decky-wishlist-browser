import assert from "node:assert/strict";
import test from "node:test";
import * as changes from "../src/changes.ts";
import { DEFAULT_SETTINGS } from "../src/types.ts";
import * as ui from "../src/uiStateCache.ts";
import * as session from "../src/browserSession.ts";
import { makeGame } from "./gameFixture.mjs";
import { defaults, load } from "./harness.mjs";

function monitor(t) {
  session.resetSession();
  Object.assign(ui.uiStateCache, structuredClone(defaults));
  let now = 1_800_000_000_000;
  t.mock.method(Date, "now", () => now);
  const timers = new Map();
  let id = 0;
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    timers.set(++id, { callback, delay });
    return id;
  });
  t.mock.method(globalThis, "clearTimeout", key => timers.delete(key));
  const state = {
    timers,
    account: "76561198000000001",
    settings: { ...DEFAULT_SETTINGS, newDealsNotify: "all_time_low" },
    journal: changes.emptyJournal(),
    price: 1999, requests: 0, toasts: [],
    tick(delay) {
      assert.equal(timers.size, 1);
      const [[key, timer]] = timers;
      assert.equal(timer.delay, delay);
      timers.delete(key);
      now += delay;
      return timer.callback();
    },
  };
  ui.selectBrowserAccount(state.account);
  const modules = {
    "./changes": changes,
    "./uiStateCache": ui,
    "./steamModules": {
      subscribeToSteamResume(fn) { state.wake = fn; return () => { state.wake = null; }; },
    },
    "./steamClient": {
      detectCountryCode: async () => "US",
      detectCurrentSteamId: () => state.account,
      readClientWishlistAppIds: () => [100],
      withoutPurchasedGames: games => state.purchased ? [] : games,
    },
    "./userData": {
      readDocument: async () => ({ revision: 1, data: state.journal }),
      writeDocument: async (_account, _kind, _revision, data) => {
        if (state.failWrite) throw new Error("write failed");
        state.journal = data;
      },
    },
    "@decky/api": {
      call: async (method, account, country, ids, force) => {
        if (method === "get_settings") return state.settings;
        assert.equal(method, "get_wishlist");
        assert.equal(force, false);
        assert.deepEqual(ids, [100]);
        state.requests++;
        await state.waitForResponse?.();
        return {
          status: "ok", steamId: account, country, itadConfigured: true, itadError: state.error,
          items: [makeGame({ priceCents: state.price,
            itad: { lowest: { priceCents: Math.min(state.price, 1299), currency: "USD" } } })],
        };
      },
      toaster: { toast: msg => state.toasts.push(msg) },
    },
  };
  modules["./dealJournal"] = load("dealJournal.ts", modules);
  state.update = modules["./dealJournal"].updateJournal;
  state.start = load("dealMonitor.ts", modules).startDealMonitor;
  state.stop = state.start();
  t.after(() => state.stop());
  return state;
}

const settle = 20_000;
const interval = 30 * 60_000;

test("a slow Steam sign-in retries promptly and the last purchase clears the cached wishlist", async t => {
  const m = monitor(t);
  const account = m.account;
  m.account = "";
  await m.tick(settle);
  assert.equal(m.requests, 0);
  m.account = account;
  await m.tick(60_000);
  assert.equal(ui.uiStateCache.games.length, 1);
  m.purchased = true;
  m.price = 999;
  await m.tick(interval);
  assert.equal(ui.uiStateCache.games.length, 0);
  assert.equal(m.toasts.length, 0);
});

test("startup and wake find new records with the browser closed, without consuming Unseen or repeating toasts", async t => {
  const m = monitor(t);
  await m.tick(settle);
  assert.equal(m.requests, 1);
  assert.equal(m.toasts.length, 0);
  m.price = 999;
  m.wake();
  m.wake();
  await m.tick(settle);
  assert.equal(m.toasts.length, 1);
  assert.match(m.toasts[0].body, /Sample Game.*9\.99.*Previous low \$12\.99/);
  assert.equal(m.journal.seen, 0);
  assert.equal(m.journal.notifiedThrough, m.journal.events[0].at);
  assert.equal(ui.uiStateCache.games[0].priceCents, 999);
  await m.tick(interval);
  m.stop();
  assert.equal(m.timers.size, 0);
  assert.equal(m.wake, null);
  m.stop = m.start();
  await m.tick(settle);
  assert.equal(m.toasts.length, 1);

  m.price = 599;
  await m.tick(interval);
  assert.equal(m.toasts.length, 2);
  assert.match(m.toasts[1].body, /Previous low \$9\.99/);
  assert.equal(m.journal.events.length, 2);
});

test("opt-out, account overrides, partial prices and persistence failures cannot issue spurious alerts", async t => {
  const m = monitor(t);
  m.settings.newDealsNotify = "off";
  await m.tick(settle);
  m.settings.newDealsNotify = "any";
  m.settings.steamIdOverride = "76561198000000002";
  await m.tick(interval);
  assert.equal(m.requests, 0);
  m.settings.steamIdOverride = "";
  session.publishSettings({ ...m.settings });
  await m.tick(settle);
  assert.equal(m.requests, 1);
  m.price = 1550;
  m.error = "ITAD unavailable";
  await m.tick(interval);
  assert.equal(m.journal.previous[100].amount, 1999);
  m.error = null;
  m.failWrite = true;
  await m.tick(interval);
  assert.equal(m.toasts.length, 0);
  m.failWrite = false;
  await m.tick(interval);
  assert.equal(m.toasts.length, 1);
  assert.equal(m.journal.events[0].priceCents, 1550);
});

test("background work is abandoned after a user switch, wake, settings change or plugin unload", async t => {
  const m = monitor(t);
  await m.tick(settle);
  const account = m.account;
  m.price = 999;
  for (const cancel of [
    () => { m.account = "76561198000000002"; },
    () => m.wake(),
    () => { session.publishSettings({ ...m.settings, newDealsNotify: "any" }); },
    () => m.stop(),
  ]) {
    const started = Promise.withResolvers();
    const pending = Promise.withResolvers();
    m.waitForResponse = () => { started.resolve(); return pending.promise; };
    m.wake();
    const check = m.tick(settle);
    await started.promise;
    cancel();
    pending.resolve();
    await check;
    m.account = account;
    assert.equal(ui.uiStateCache.games[0].priceCents, 1999);
    assert.equal(m.journal.events.length, 0);
    assert.equal(m.toasts.length, 0);
  }
  assert.equal(m.timers.size, 0);
});

test("concurrent page and timer observations share one alert and preserve a queued seen update", async t => {
  const m = monitor(t);
  await m.tick(settle);
  const games = [makeGame({ priceCents: 900 })];
  const change = old => changes.observe(old, games, old.region, old.prices, true, Date.now());
  const check = { mode: "any", games, nowSec: Date.now() / 1000 };
  await Promise.all([
    m.update(m.account, change, check),
    m.update(m.account, change, check),
    m.update(m.account, old => ({ ...old, seen: old.events[0].at })),
  ]);
  assert.equal(m.journal.events.length, 1);
  assert.equal(m.toasts.length, 1);
  assert.equal(m.journal.seen, m.journal.notifiedThrough);
});
