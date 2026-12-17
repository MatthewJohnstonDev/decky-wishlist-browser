import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyJournal,
  isDealStillActive,
  isNotableDeal,
  isPriceDropEvent,
  matchesDealThreshold,
  normalizeNewDealsFilter,
  normalizeNotifyMode,
  observe,
} from "../src/changes.ts";
import { DAY } from "../src/priceHistory.ts";
import { makeGame } from "./gameFixture.mjs";

test("unseen price drops survive repeat refreshes, ignore non-price changes, and mark historical lows once", () => {
  const now = 1800000000000;
  const itad = { lowest: { priceCents: 999, currency: "USD" }, bundles: [] };
  const initial = makeGame({ isComingSoon: true, deckCategory: 2, itad });
  const run = (old, g, at = now, complete = true) => observe(old, [g], "US", "scope", complete, at);
  const base = run(emptyJournal(), initial);
  assert.deepEqual(base.events, []);
  const sold = makeGame({ priceCents: 999, familyCopies: 1, deckCategory: 3, itad: { ...itad, bundles: [1, 2] } });
  const changes = run(base, sold, now + 10);
  assert.deepEqual(changes.events.map(e => e.kind), ["Price drops"]);
  assert.equal(changes.events[0].historicalLow, true);
  assert.equal(changes.events[0].notable, true);
  assert.match(changes.events[0].description, /19\.99 → .*9\.99/);
  assert.deepEqual(run(changes, sold, now + 20), changes);
  assert.equal(run({ ...changes, seen: now + 10 }, sold, now + 20).events.filter(e => e.at > now + 10).length, 0);
  assert.equal(run(changes, sold, now + 31 * DAY * 1000).events.length, 0);

  // Legacy non-price-drop events from older versions are cleaned out on observe
  const withLegacy = {
    ...changes,
    events: [
      ...changes.events,
      { at: now + 10, appId: 100, name: "G", kind: "Historical lows", description: "$9.99" },
      { at: now + 10, appId: 100, name: "G", kind: "Price increases", description: "$9.99 → $19.99" },
      { at: now + 10, appId: 100, name: "G", kind: "Deck compatibility", description: "Playable → Verified" },
    ],
  };
  assert.equal(isPriceDropEvent(withLegacy.events[1]), false);
  const cleaned = run(withLegacy, sold, now + 30);
  assert.equal(cleaned.events.length, 1);
  assert.equal(cleaned.events[0].kind, "Price drops");
});

test("journal avoids false price drops after failed lookups, currency or shop changes, and ignores price increases", () => {
  const now = 1800000000000;
  const base = observe(emptyJournal(), [makeGame()], "US", "a", true, now);
  const next = (g, region = "US", prices = "a", complete = true) =>
    observe(base, [makeGame({ priceCents: 49, ...g })], region, prices, complete, now + 1);
  assert.equal(next({ currency: "EUR" }).events.length, 0);
  assert.equal(next({}, "CA").events.length, 0);
  assert.equal(next({}, "US", "b").events.length, 0);
  assert.equal(next({}, "US", "a", false).previous[100].amount, 1999);
  assert.equal(next({ name: "App 100", deckCategory: 1 }).events.length, 0);

  // Price increases are not recorded as events, but advance the baseline for the next sale
  const increased = next({ priceCents: 3999 });
  assert.equal(increased.events.length, 0);
  assert.equal(increased.previous[100].amount, 3999);
  const nextSale = observe(increased, [makeGame({ priceCents: 1999 })], "US", "a", true, now + 2);
  assert.equal(nextSale.events.length, 1);
  assert.match(nextSale.events[0].description, /39\.99 → .*19\.99/);
});

test("price-drop tracking classifies any, near-low, and all-time-low tiers and prunes ended deals", () => {
  const now = 1_800_000_000_000;
  assert.equal(normalizeNewDealsFilter(undefined), "near_low");
  assert.equal(normalizeNewDealsFilter("any"), "any");
  assert.equal(normalizeNewDealsFilter("all"), "any");
  assert.equal(normalizeNewDealsFilter("near_low"), "near_low");
  assert.equal(normalizeNewDealsFilter("all_time_low"), "all_time_low");

  assert.equal(normalizeNotifyMode(undefined), "off");
  assert.equal(normalizeNotifyMode(false), "off");
  assert.equal(normalizeNotifyMode(true), "near_low");
  assert.equal(normalizeNotifyMode("deals"), "near_low");
  assert.equal(normalizeNotifyMode("near_low"), "near_low");
  assert.equal(normalizeNotifyMode("all"), "any");
  assert.equal(normalizeNotifyMode("any"), "any");
  assert.equal(normalizeNotifyMode("all_time_low"), "all_time_low");

  const base = observe(emptyJournal(), [makeGame({
    priceCents: 2000, originalPriceCents: 4000, discountPct: 50,
    itad: { lowest: { priceCents: 1800, currency: "USD" } },
  })], "US", "a", true, now);

  // Tiny 2.5% keyshop wiggle (already near low, not at historical low) is ignored and keeps the $20 anchor
  const wiggle = observe(base, [makeGame({
    priceCents: 1950, originalPriceCents: 4000, discountPct: 51,
    itad: { lowest: { priceCents: 1800, currency: "USD" } },
  })], "US", "a", true, now + 10);
  assert.equal(wiggle.events.length, 0);
  assert.equal(wiggle.previous[100].amount, 2000);

  // Cumulative step-down to $18.50 (7.5% below $20 anchor, near low) IS recorded and matches any + near_low
  const goodDrop = observe(wiggle, [makeGame({
    priceCents: 1850, originalPriceCents: 4000, discountPct: 54,
    itad: { lowest: { priceCents: 1800, currency: "USD" } },
  })], "US", "a", true, now + 20);
  assert.equal(goodDrop.events.length, 1);
  assert.match(goodDrop.events[0].description, /20\.00 → .*18\.50/);
  assert.equal(goodDrop.events[0].priceCents, 1850);
  assert.equal(goodDrop.events[0].nearLow, true);
  assert.equal(goodDrop.events[0].historicalLow, undefined);
  assert.equal(isNotableDeal(goodDrop.events[0]), true);
  assert.equal(matchesDealThreshold(goodDrop.events[0], "any"), true);
  assert.equal(matchesDealThreshold(goodDrop.events[0], "near_low"), true);
  assert.equal(matchesDealThreshold(goodDrop.events[0], "all_time_low"), false);

  // With ITAD low known ($10), regular 20% and 50% drops ($40, $25) are recorded for "any" only,
  // while dropping to near-low ($11.50) matches "near_low", and $10.00 matches "all_time_low"
  const lowKnownBase = observe(emptyJournal(), [makeGame({
    priceCents: 5000, originalPriceCents: 5000, discountPct: 0,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now);
  const weakSale = observe(lowKnownBase, [makeGame({
    priceCents: 4000, originalPriceCents: 5000, discountPct: 20,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now + 22);
  assert.equal(weakSale.events.length, 1);
  assert.equal(matchesDealThreshold(weakSale.events[0], "any"), true);
  assert.equal(matchesDealThreshold(weakSale.events[0], "near_low"), false);
  assert.equal(matchesDealThreshold(weakSale.events[0], "all_time_low"), false);
  assert.equal(weakSale.previous[100].amount, 4000);

  const halfOffStillAboveLow = observe(weakSale, [makeGame({
    priceCents: 2500, originalPriceCents: 5000, discountPct: 50,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now + 24);
  assert.equal(halfOffStillAboveLow.events.length, 2);
  assert.equal(matchesDealThreshold(halfOffStillAboveLow.events[0], "any"), true);
  assert.equal(matchesDealThreshold(halfOffStillAboveLow.events[0], "near_low"), false);

  const nearLowHit = observe(halfOffStillAboveLow, [makeGame({
    priceCents: 1150, originalPriceCents: 5000, discountPct: 77,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now + 26);
  assert.equal(nearLowHit.events[0].nearLow, true);
  assert.equal(matchesDealThreshold(nearLowHit.events[0], "near_low"), true);
  assert.equal(matchesDealThreshold(nearLowHit.events[0], "all_time_low"), false);

  // If the $11.50 flash deal expires back to $25, the $11.50 event is pruned while the still-active $25/$40 drops stay
  const backToHalfOff = observe(nearLowHit, [makeGame({
    priceCents: 2500, originalPriceCents: 5000, discountPct: 50,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now + 27);
  assert.equal(backToHalfOff.events.some(e => e.priceCents === 1150), false);
  assert.equal(backToHalfOff.events.some(e => e.priceCents === 2500), true);

  // If the sale ends completely ($50), all logged price drops for that game are removed
  const saleEnded = observe(backToHalfOff, [makeGame({
    priceCents: 5000, originalPriceCents: 5000, discountPct: 0,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now + 28);
  assert.equal(saleEnded.events.length, 0);

  // Expired Steam discountEndDate also marks the deal inactive and prunes it
  const timedBase = observe(emptyJournal(), [makeGame({ priceCents: 5000, originalPriceCents: 5000, discountPct: 0 })], "US", "a", true, now);
  const timedSale = observe(timedBase, [makeGame({
    priceCents: 2500, originalPriceCents: 5000, discountPct: 50,
    discountEndDate: Math.floor(now / 1000) + 3600,
  })], "US", "a", true, now + 10);
  assert.equal(timedSale.events.length, 1);
  assert.equal(isDealStillActive(timedSale.events[0], makeGame({
    priceCents: 2500, originalPriceCents: 5000, discountPct: 50,
    discountEndDate: Math.floor(now / 1000) + 3600,
  }), Math.floor(now / 1000) + 3601), false);
  const afterExpiry = observe(timedSale, [makeGame({
    priceCents: 2500, originalPriceCents: 5000, discountPct: 50,
    discountEndDate: Math.floor(now / 1000) + 3600,
  })], "US", "a", true, now + 3601_000);
  assert.equal(afterExpiry.events.length, 0);

  // Incomplete fetches do NOT prematurely prune existing events
  const incompleteCheck = observe(timedSale, [makeGame({ priceCents: 5000, discountPct: 0 })], "US", "a", false, now + 20);
  assert.equal(incompleteCheck.events.length, 1);

  // Crossing into near-low from just above ($12 -> $11.50, 4.17% drop on $10 low) triggers,
  // while a <2% penny wiggle across the threshold ($11.60 -> $11.50) does not
  const aboveNearBase = observe(emptyJournal(), [makeGame({
    priceCents: 1200, originalPriceCents: 4000, discountPct: 70,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now);
  const crossedNearLow = observe(aboveNearBase, [makeGame({
    priceCents: 1150, originalPriceCents: 4000, discountPct: 71,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now + 28);
  assert.equal(crossedNearLow.events.length, 1);
  assert.equal(crossedNearLow.events[0].nearLow, true);
  const pennyCrossBase = observe(emptyJournal(), [makeGame({
    priceCents: 1160, originalPriceCents: 4000, discountPct: 71,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now);
  const pennyCross = observe(pennyCrossBase, [makeGame({
    priceCents: 1150, originalPriceCents: 4000, discountPct: 71,
    itad: { lowest: { priceCents: 1000, currency: "USD" } },
  })], "US", "a", true, now + 29);
  assert.equal(pennyCross.events.length, 0);

  // Without ITAD low data, 10% drops match "any" only, while 50%+ deep discounts fall back to "near_low"
  const fullBase = observe(emptyJournal(), [makeGame({ priceCents: 5000, originalPriceCents: 5000, discountPct: 0 })], "US", "a", true, now);
  const smallSale = observe(fullBase, [makeGame({ priceCents: 4500, originalPriceCents: 5000, discountPct: 10 })], "US", "a", true, now + 30);
  assert.equal(smallSale.events.length, 1);
  assert.equal(matchesDealThreshold(smallSale.events[0], "any"), true);
  assert.equal(matchesDealThreshold(smallSale.events[0], "near_low"), false);
  const deepFallbackSale = observe(smallSale, [makeGame({ priceCents: 2500, originalPriceCents: 5000, discountPct: 50 })], "US", "a", true, now + 40);
  assert.equal(matchesDealThreshold(deepFallbackSale.events[0], "near_low"), true);
  assert.equal(matchesDealThreshold(deepFallbackSale.events[0], "all_time_low"), false);

  // Reaching an all-time low with a 2.5% drop is recorded as historicalLow; a 0.5% penny wiggle is still ignored
  const lowBase = observe(emptyJournal(), [makeGame({
    priceCents: 2000, originalPriceCents: 4000, discountPct: 50,
    itad: { lowest: { priceCents: 1950, currency: "USD" } },
  })], "US", "a", true, now);
  const pennyLow = observe(lowBase, [makeGame({
    priceCents: 1990, originalPriceCents: 4000, discountPct: 50,
    itad: { lowest: { priceCents: 1990, currency: "USD" } },
  })], "US", "a", true, now + 45);
  assert.equal(pennyLow.events.length, 0);
  const realLow = observe(lowBase, [makeGame({
    priceCents: 1950, originalPriceCents: 4000, discountPct: 51,
    itad: { lowest: { priceCents: 1950, currency: "USD" } },
  })], "US", "a", true, now + 46);
  assert.equal(realLow.events.length, 1);
  assert.equal(realLow.events[0].historicalLow, true);
  assert.equal(realLow.events[0].nearLow, undefined);
  assert.equal(matchesDealThreshold(realLow.events[0], "all_time_low"), true);

  // Drop to Free is always recorded as an all-time low
  const freeDrop = observe(fullBase, [makeGame({ priceCents: 0, originalPriceCents: 5000, discountPct: 100 })], "US", "a", true, now + 48);
  assert.equal(freeDrop.events.length, 1);
  assert.equal(matchesDealThreshold(freeDrop.events[0], "all_time_low"), true);

  // Price increase is never recorded and removes prior deal events
  const increase = observe(goodDrop, [makeGame({ priceCents: 4000, originalPriceCents: 4000, discountPct: 0 })], "US", "a", true, now + 50);
  assert.equal(increase.events.length, 0);
  assert.equal(increase.previous[100].amount, 4000);
});

test("a new record keeps the old all-time low distinct from the last price", () => {
  const now = 1_800_000_000_000;
  const observePrice = (old, price, low, at = now, scope = "a") =>
    observe(old, [makeGame({ priceCents: price, itad: { lowest: { priceCents: low, currency: "USD" } } })],
      "US", scope, true, at);
  const initial = observePrice(emptyJournal(), 4000, 1500);
  const first = observePrice(initial, 1200, 1200, now + 1);
  assert.equal(first.events[0].previousLowCents, 1500);
  assert.equal(first.events[0].previousPriceCents, 4000);
  const up = observePrice(first, 3900, 1500, now + 2);
  assert.equal(up.previous[100].lowCents, 1200);
  assert.equal(observePrice(up, 999, 999, now + 3).events[0].previousLowCents, 1200);
  assert.equal(observePrice(up, 1200, 1200, now + 4).events[0].previousLowCents, undefined);
  assert.equal(observePrice(up, 999, 999, now + 5, "other").events.length, 0);
  assert.equal(observePrice(up, 1299, 1500, now + 6).events[0].historicalLow, undefined);
  assert.equal(observePrice(up, 999, null, now + 7).events[0].previousLowCents, 1200);

  const unknown = observe(emptyJournal(), [makeGame()], "US", "a", true, now);
  assert.equal(observePrice(unknown, 999, 999, now + 1).events[0].previousLowCents, undefined);
  assert.equal(observePrice(unknown, 999, 1199, now + 1).events[0].previousLowCents, 1199);
});

test("only seen deals enter Expired and a later sale cannot reactivate them", () => {
  const now = 1_800_000_000_000;
  const update = (old, game, at, complete = true) => observe(old, [game], "US", "a", complete, now + at);
  const normal = makeGame();
  const base = update(emptyJournal(), normal, 0);
  const sale = makeGame({ priceCents: 999, discountPct: 50, discountEndDate: now / 1000 + 120 });
  const drop = update(base, sale, 1);
  const seen = { ...drop, seen: now + 1 };
  assert.equal(update(drop, normal, 2).events.length, 0);
  assert.equal(update(seen, normal, 2, false).events[0].expiredAt, undefined);
  assert.equal(update(seen, makeGame({ priceCents: null }), 2).events[0].expiredAt, undefined);
  assert.equal(update(seen, makeGame({ currency: "EUR" }), 2).events.length, 0);
  const expired = update(seen, normal, 2);
  assert.equal(expired.events[0].expiredAt, now + 2);
  assert.equal(expired.events[0].priceCents, 999);
  assert.equal(isDealStillActive(expired.events[0], sale, now / 1000), false);
  const repeat = update(expired, sale, 3);
  assert.equal(repeat.events.length, 2);
  assert.equal(repeat.events[0].expiredAt, undefined);
  assert.equal(repeat.events[1].expiredAt, now + 2);
  assert.equal(update(seen, sale, 120000).events[0].expiredAt, now + 120000);
  assert.equal(update(expired, normal, 31 * DAY * 1000).events.length, 0);
});
