import * as types from "../src/types.ts";
import assert from "node:assert/strict";
import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import * as ui from "../src/uiStateCache.ts";
import * as utils from "../src/utils.ts";
import { defaults, load } from "./harness.mjs";
import * as session from "../src/browserSession.ts";

test("Decky 4 finds Steam's SleepManager wake notification and releases it on cleanup", t => {
  const original = globalThis.SteamClient;
  globalThis.SteamClient = { System: {} };
  t.after(() => { globalThis.SteamClient = original; });
  let notify, wakes = 0;
  const sleepManager = {
    RegisterForNotifyResumeFromSuspend(fn) {
      notify = fn;
      return { unregister() { notify = undefined; } };
    },
  };
  const { subscribeToSteamResume } = load("steamModules.ts", {
    "@decky/ui": { findModuleExport: () => undefined, findVar: match => [sleepManager].find(match) },
  });
  const unsubscribe = subscribeToSteamResume(() => wakes++);
  notify();
  assert.equal(wakes, 1);
  unsubscribe();
  assert.equal(notify, undefined);
});

test("boundary clock catches up after Details and wake, then reschedules for Discover", async (t) => {
  let clock = new Date(2026, 11, 13, 10).getTime();
  t.mock.method(Date, "now", () => clock);
  let wake;
  const original = globalThis.SteamClient;
  globalThis.SteamClient = { System: { RegisterForOnResumeFromSuspend(fn) {
    wake = fn;
    return { unregister() { wake = undefined; } };
  } } };
  t.after(() => { globalThis.SteamClient = original; });
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  let nextId = 1;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextId++;
    scheduled.push({ id, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduled.find((e) => e.id === id);
    if (entry) entry.cleared = true;
  };
  t.after(() => {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  });

  Object.assign(ui.uiStateCache, structuredClone(defaults));
  const { useWishlistData } = load("useWishlistData.ts", {
    react: React,
    "@decky/api": { call: async () => ({ status: "ok", items: [], country: "US" }) },
    "./steamClient": {
      clearSteamClientCaches: () => {},
      detectCountryCode: async () => "US",
      detectCurrentSteamId: () => "",
      fetchSteamFamilyLibrary: async () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientFamilyLibrary: () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientWishlistAppIds: () => [],
    },
    "./uiStateCache": ui,
    "./utils": utils,
  });

  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(async () => { await act(async () => root.unmount()); });
  let pageTime;
  const Probe = ({ paused }) => { pageTime = useWishlistData(paused).nowEpochSec; return null; };
  const render = paused => act(async () => root.render(React.createElement(Probe, { paused })));
  await render(false);
  await render(true);
  assert.equal(wake, undefined);
  clock += 7200000;
  await render(false);
  assert.equal(pageTime, clock / 1000);
  clock += 7200000;
  await act(async () => wake());
  assert.equal(pageTime, clock / 1000);

  const activeBefore = scheduled.filter((e) => !e.cleared);
  assert.ok(activeBefore.length >= 1);
  assert.ok(activeBefore.at(-1).ms > 10 * 60 * 1000);

  // Discover loads a deal expiring in 2 minutes -> timer reschedules immediately
  const soon = Math.floor(Date.now() / 1000) + 120;
  ui.uiStateCache.hotDealsItems = [{
    appId: 777, name: "Flash Deal", discountPct: 50, discountEndDate: soon,
  }];
  ui.notifyHotDealsItemsChanged();

  const activeAfter = scheduled.filter((e) => !e.cleared);
  assert.equal(activeAfter.length, 1);
  assert.ok(activeAfter[0].ms <= 125_000 && activeAfter[0].ms >= 100_000);

  // A newly discovered expiry may already be behind wall time without a pause.
  clock += 60000;
  ui.uiStateCache.hotDealsItems = [{ discountPct: 50, discountEndDate: pageTime + 30 }];
  await act(async () => ui.notifyHotDealsItemsChanged());
  assert.equal(pageTime, clock / 1000);
  assert.ok(scheduled.filter(e => !e.cleared).at(-1).ms > 1000);
});

test("boundary clock schedules 30-, 90-, and 365-day release-date filter thresholds", async (t) => {
  let clock = new Date(2026, 11, 13, 10, 0, 0).getTime();
  t.mock.method(Date, "now", () => clock);
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  let nextId = 1;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextId++;
    scheduled.push({ id, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const entry = scheduled.find((e) => e.id === id);
    if (entry) entry.cleared = true;
  };
  t.after(() => {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  });

  const nowSec = clock / 1000;
  const DAY = 86400;
  const leavingRecentGame = { appId: 1, name: "Leaving Recent", discountPct: 0, releaseDate: nowSec - (30 * DAY - 61) };

  Object.assign(ui.uiStateCache, structuredClone(defaults));
  const { computeNextClockBoundary, useWishlistData } = load("useWishlistData.ts", {
    react: React,
    "@decky/api": {
      call: async (method) =>
        method === "get_settings"
          ? types.DEFAULT_SETTINGS
          : { status: "ok", items: [leavingRecentGame], country: "US" },
    },
    "./steamClient": {
      clearSteamClientCaches: () => {},
      detectCountryCode: async () => "US",
      detectCurrentSteamId: () => "",
      fetchSteamFamilyLibrary: async () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientFamilyLibrary: () => ({ inFamily: false, familyGroupId: "", familyName: "", copiesByAppId: {} }),
      readClientWishlistAppIds: () => [],
    },
    "./uiStateCache": ui,
    "./utils": utils,
  });

  // Direct checks for 30-, 90-, and 365-day release-age boundaries
  assert.equal(computeNextClockBoundary([leavingRecentGame], [], nowSec), nowSec + 61);
  assert.equal(computeNextClockBoundary([{ appId: 2, releaseDate: nowSec - (90 * DAY - 120) }], [], nowSec), nowSec + 120);
  assert.equal(computeNextClockBoundary([{ appId: 3, releaseDate: nowSec - (365 * DAY - 180) }], [], nowSec), nowSec + 180);

  // Hook schedules ~61.25s instead of waiting an hour for a game leaving the 30-day Recent window
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(async () => { await act(async () => root.unmount()); });
  const Probe = () => { useWishlistData(false); return null; };
  await act(async () => root.render(React.createElement(Probe)));

  const active = scheduled.filter((e) => !e.cleared);
  assert.equal(active.length, 1);
  assert.ok(active[0].ms >= 61_000 && active[0].ms <= 62_000, `expected ~61.25s delay, got ${active[0].ms}ms`);
});

test("New Deals leads with deals found since the last visit, then earlier days, then seen deals that ended", async (t) => {
  session.resetSession();
  const changesMod = load("changes.ts", { "./utils.ts": utils });
  const typesMod = load("types.ts", {});
  function FakeGameCard(props) {
    return React.createElement(
      "div",
      { "data-testid": `card-${props.game.appId}`, onClick: () => props.onOpenDetails(props.game) },
      props.game.name
    );
  }

  const toasts = [];
  const { ChangeLog, useJournal } = load("ChangeLog.tsx", {
    react: React,
    "./GameCard": { GameCard: FakeGameCard },
    "./gamepadFocus": { focusGamepadElement() {} },
    "./types": typesMod,
    "./userData": { readDocument: async () => ({ revision: 1, data: changesMod.emptyJournal() }), writeDocument: async () => {} },
    "./changes": changesMod,
    "./utils": utils,
    "@decky/api": { toaster: { toast(msg) { toasts.push(msg); } } },
  });

  // Midday keeps the offsets below on the same local day.
  const now = new Date().setHours(12, 0, 0, 0);
  const daysAgo = n => new Date(now).setDate(new Date(now).getDate() - n);
  const games = [
    { appId: 10, name: "Hades", country: "US", priceCents: 999, discountPct: 60, releaseDate: 1600000000, isComingSoon: false },
    { appId: 20, name: "Celeste", country: "US", priceCents: 499, discountPct: 75, releaseDate: 1516838400, isComingSoon: false },
    { appId: 30, name: "Yesterday Deal", country: "US", priceCents: 1499, discountPct: 50, releaseDate: 1500000000, isComingSoon: false },
    { appId: 40, name: "Older Deal", country: "US", priceCents: 1999, discountPct: 50, releaseDate: 1500000000, isComingSoon: false },
    { appId: 60, name: "Missed Sale", country: "US", priceCents: 2999, discountPct: 0, releaseDate: 1500000000, isComingSoon: false },
    { appId: 50, name: "Ended Sale", country: "US", priceCents: 2999, discountPct: 0, releaseDate: 1500000000, isComingSoon: false },
  ];
  let logState = {
    seen: now - 3600_000,
    previous: {},
    events: [
      { appId: 10, name: "Hades", kind: "Price drops", at: now - 1000, description: "$19.99 → $9.99 · Steam", priceCents: 999, previousLowCents: 1199, currency: "USD", historicalLow: true, notable: true },
      { appId: 10, name: "Hades", kind: "Price drops", at: now - 2000, description: "Older duplicate event", priceCents: 1199, currency: "USD" },
      { appId: 999, name: "Removed Game", kind: "Price drops", at: now - 1500, description: "No longer wishlisted", priceCents: 999, currency: "USD", historicalLow: true, notable: true },
      { appId: 60, name: "Missed Sale", kind: "Price drops", at: now - 1800_000, description: "$29.99 → $14.99 · Steam", priceCents: 1499, currency: "USD", historicalLow: true, notable: true },
      { appId: 50, name: "Ended Sale", kind: "Price drops", at: now - 7200000, expiredAt: now - 1800, description: "$29.99 → $14.99 · Steam", priceCents: 1499, currency: "USD", historicalLow: true, notable: true },
      { appId: 20, name: "Celeste", kind: "Price drops", at: now - 500, description: "$19.99 → $4.99 · Steam", priceCents: 499, currency: "USD" },
      { appId: 30, name: "Yesterday Deal", kind: "Releases", at: now - 500, description: "Non-price event ignored" },
      { appId: 30, name: "Yesterday Deal", kind: "Price drops", at: daysAgo(1), description: "Yesterday", priceCents: 1499, currency: "USD", nearLow: true, notable: true },
      { appId: 40, name: "Older Deal", kind: "Price drops", at: daysAgo(15), description: "15 days ago", priceCents: 1999, currency: "USD", nearLow: true, notable: true },
    ],
  };

  const firstVisit = logState;
  let seenUpdates = 0;
  let rerender;
  const gamesRef = { current: [] };
  const opened = [];
  const root = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => root.unmount()));

  let captured;
  function Capture({ filterMode = "any" }) {
    const [, bump] = React.useState(0);
    rerender = () => bump(n => n + 1);
    const journal = {
      account: "acct",
      log: logState,
      error: false,
      update: (fn) => {
        seenUpdates += 1;
        logState = fn(logState);
        bump(n => n + 1);
      },
      unseen: 0,
    };
    captured = ChangeLog({
      journal,
      games,
      filterMode,
      country: "GB",
      hltbDisplay: "main",
      cardsPerRow: 2,
      nowEpochSec: Math.floor(now / 1000),
      open: (g) => opened.push(g.appId),
      gamesRef,
    });
    return null;
  }
  await act(async () => root.render(React.createElement(Capture, { filterMode: "any" })));

  const allNodes = (e) => React.isValidElement(e) ? [e, ...React.Children.toArray(e.props.children).flatMap(allNodes)] : [];
  const text = (e) => React.isValidElement(e) ? React.Children.toArray(e.props.children).map(text).join("") : String(e ?? "");
  const cardProps = () => allNodes(captured).filter((n) => n.type === FakeGameCard).map((n) => n.props);
  const sections = () => allNodes(captured).filter((n) => n.props?.["data-section"]).map(text);
  const caughtUp = () => allNodes(captured).filter((n) => n.type === "span" && text(n).startsWith("You’re caught up")).map(text);
  const NEW = "New since your last visit";
  const pills = () => allNodes(captured).filter((n) => n.type === "span" && n.props.style?.borderRadius === "999px").map(text);
  const cardIds = () => cardProps().map((c) => c.game.appId);
  const older = new Date(daysAgo(15)).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  // Opening New Deals marks everything as seen once, but the New section
  // holds for the visit after the seen time moves past it.
  assert.equal(seenUpdates, 1);
  assert.equal(logState.seen, now - 500);
  assert.deepEqual(session.getSession().newDealsSince, { account: "acct", at: now - 3600_000 });
  // Each game appears once, lows first. Removed app 999 and app 60, which
  // ended before it was seen, are left out.
  assert.deepEqual(sections(), [NEW, "Yesterday", older, "Ended"]);
  assert.deepEqual(pills(), ["2", "1", "1", "1"]);
  assert.deepEqual(caughtUp(), ["You’re caught up · Earlier deals"]);
  assert.deepEqual(cardIds(), [10, 20, 30, 40, 50]);
  assert.deepEqual(gamesRef.current.map((g) => g.appId), [10, 20, 30, 40, 50]);
  assert.equal(cardProps()[0].country, "GB");
  assert.equal(cardProps()[0].dealNote, "Previous low $11.99");
  assert.deepEqual(cardProps().map((c) => c.dealEnded), [false, false, false, false, true]);
  assert.equal(cardProps()[4].dealNote, "Expired · Was $14.99");
  assert.equal(cardProps()[4].game.priceCents, 2999);
  assert.ok(allNodes(captured).some((n) => n.props?.style?.gridTemplateColumns === "repeat(2, minmax(0, 1fr))"));

  // Clicking a card invokes open(game)
  cardProps()[0].onOpenDetails(cardProps()[0].game);
  assert.deepEqual(opened, [10]);

  await act(async () => root.render(React.createElement(Capture, { filterMode: "all_time_low" })));
  assert.deepEqual(cardIds(), [10, 50]);
  assert.deepEqual(sections(), [NEW, "Ended"]);
  await act(async () => root.render(React.createElement(Capture, { filterMode: "near_low" })));
  assert.deepEqual(cardIds(), [10, 30, 40, 50]);

  // The filters moved to the toolbar's section bar (LT / RT), which shows how many games each lists.
  assert.equal(allNodes(captured).filter((n) => n.props?.["aria-pressed"] !== undefined).length, 0);
  const nowSec = Math.floor(now / 1000);
  assert.deepEqual(changesMod.countNewDealsByFilter(logState, games, false, nowSec, now - 3600_000),
    { any: 5, near_low: 4, all_time_low: 2 });
  assert.deepEqual(changesMod.NEW_DEALS_FILTERS.map(f => f.label), ["Any price drop", "Great deals", "All-time low"]);
  assert.deepEqual(["any", "near_low", "all_time_low", undefined].map(mode => changesMod.stepNewDealsFilter(mode, 1)),
    ["near_low", "all_time_low", "any", "all_time_low"]);
  assert.deepEqual(["any", "near_low", "all_time_low"].map(mode => changesMod.stepNewDealsFilter(mode, -1)),
    ["all_time_low", "any", "near_low"]);

  // Quick Access previews the best deals found since the last visit, lows first.
  const top = (log, filter, limit = 3) => changesMod.topUnseenDeals(log, games, filter, false, nowSec, limit)
    .map(deal => deal.game.appId);
  assert.deepEqual(top(firstVisit, "any"), [10, 20]);
  assert.deepEqual(top(firstVisit, "any", 1), [10]);
  assert.deepEqual(top(firstVisit, "all_time_low"), [10]);
  assert.deepEqual(top(logState, "any"), [], "nothing is new once the seen time passes the deals");

  // A live offer wins over a later, lower price that has ended.
  const before = logState;
  logState = { ...logState, events: [
    { appId: 10, kind: "Price drops", at: now - 100, expiredAt: now, viewed: true, priceCents: 499, currency: "USD", historicalLow: true },
    { appId: 10, kind: "Price drops", at: daysAgo(1), viewed: true, priceCents: 999, currency: "USD", nearLow: true },
  ] };
  await act(async () => rerender());
  assert.deepEqual(sections(), ["Yesterday"]);
  assert.equal(cardProps()[0].dealEnded, false);

  logState = before;

  // Mark all seen moves the new deals under the day they were found.
  await act(async () => rerender());
  assert.deepEqual(sections(), [NEW, "Yesterday", older, "Ended"]);
  const markAll = allNodes(captured).find((n) => n.props.onClick && text(n).startsWith("Mark all seen"));
  await act(async () => markAll.props.onClick());
  assert.deepEqual(sections(), ["Today", "Yesterday", older, "Ended"]);
  assert.deepEqual(cardIds(), [10, 30, 40, 50]);
  // The next visit starts from the seen time, which already covers them.
  await act(async () => session.updateSession({ newDealsSince: null }));
  assert.deepEqual(sections(), ["Today", "Yesterday", older, "Ended"]);
  assert.deepEqual(caughtUp(), ["You’re caught up · No new great deals since your last visit"]);

  // A batch can have one timestamp for visible cards, filtered offers and
  // another page. Only cards actually shown should survive as expired.
  const batch = Array.from({ length: 32 }, (_, i) => ({ ...games[0], appId: 100 + i }));
  games.push(...batch);
  logState = {
    ...logState,
    events: batch.map(({ appId }) => ({
      appId, kind: "Price drops", at: now, priceCents: 999, currency: "USD", historicalLow: appId !== 131,
    })),
  };
  await act(async () => rerender());
  assert.equal(cardProps().length, 30);
  // App 131 is filtered out by Great deals.
  assert.deepEqual(pills(), ["30 of 31"]);
  assert.equal(logState.events[30].viewed, false);
  assert.equal(logState.events[31].viewed, false);
  const loadMore = allNodes(captured).find(n => n.props.onClick && text(n).startsWith("Load More"));
  await act(async () => loadMore.props.onClick());
  assert.equal(logState.events[30].viewed, true);
  logState = changesMod.observe({ ...logState, region: "US", prices: "scope" },
    batch.map(g => ({ ...g, priceCents: 1999 })), "US", "scope", true, now + 1);
  await act(async () => root.render(React.createElement(Capture, { filterMode: "any" })));
  assert.deepEqual(gamesRef.current.map(g => g.appId), batch.slice(0, 31).map(g => g.appId));

  // Verify useJournal counts unseen with filterMode independently of notifyMode
  let journalHook;
  const docs = {
    data: {
      seen: now - 3600_000,
      region: "US",
      prices: "scope",
      previous: { 20: { amount: 1999, currency: "USD" } },
      events: [
        { appId: 20, name: "Celeste", kind: "Price drops", at: now - 1000, description: "$19.99 → $9.99 · Steam", priceCents: 999, currency: "USD" },
      ],
    },
  };
  const { useJournal: useIsolatedJournal } = load("ChangeLog.tsx", {
    react: React,
    "./GameCard": { GameCard: FakeGameCard },
    "./gamepadFocus": { focusGamepadElement() {} },
    "./types": typesMod,
    "./userData": { readDocument: async () => ({ revision: 1, data: docs.data }), writeDocument: async (_a, _k, _r, next) => { docs.data = next; } },
    "./changes": changesMod,
    "./utils": utils,
    "@decky/api": { toaster: { toast(msg) { toasts.push(msg); } } },
  });
  function HookHarness({ filterMode, notifyMode }) {
    journalHook = useIsolatedJournal("76561198000000001", true, [
      { appId: 20, name: "Celeste", country: "US", priceCents: 999, discountPct: 50 },
    ], "US", "scope", true, filterMode, notifyMode, Math.floor(now / 1000));
    return null;
  }
  const hookRoot = createRoot({ nodeType: 1, tagName: "DIV", addEventListener() {}, ownerDocument: { addEventListener() {} } });
  t.after(() => act(async () => hookRoot.unmount()));
  await act(async () => hookRoot.render(React.createElement(HookHarness, { filterMode: "any", notifyMode: "all_time_low" })));
  await act(async () => new Promise(r => setTimeout(r, 20)));
  // Regular price drop appears in New Deals unseen count ("any"), while all_time_low notify does NOT toast
  assert.equal(journalHook.unseen, 1);
  assert.equal(toasts.length, 0);
});
