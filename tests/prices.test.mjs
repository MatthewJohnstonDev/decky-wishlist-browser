import assert from "node:assert/strict";
import test from "node:test";
import { DAY, historyBoundary, historyStats, rangeStart, rateDeal } from "../src/priceHistory.ts";
import { createResetFilters } from "../src/uiStateCache.ts";
import {
  clearSingleFilter,
  compareHistoricalLow,
  computeDealMetrics,
  bestBuyScore,
  countdown,
  detailPrices,
  detailOffers,
  rangePosition,
  countActiveModalFilters,
  countMatchingHotDeals,
  countMatchingWishlist,
  filterAndSortWishlist,
  formatPrice,
  formatPriceGap,
  formatPriceFilterLabel,
} from "../src/utils.ts";
import { makeGame } from "./gameFixture.mjs";

test("formatPrice formats currencies and fallback strings", () => {
  assert.equal(formatPrice(1499, "USD"), "$14.99");
  assert.equal(formatPrice(0, "USD"), "Free");
  assert.equal(formatPrice(null, "USD", "Coming Soon"), "Coming Soon");
  assert.equal(formatPrice(250000, "JPY"), "¥2500");
  assert.equal(formatPrice(1990000, "KR"), "₩19900");
  assert.equal(formatPrice(1990000, "VND"), "VND 19900");
  assert.equal(formatPrice(1990000, "CL"), "CLP 19900");
  assert.equal(formatPrice(1990000, "IDR"), "IDR 19900");
  assert.equal(formatPrice(1990000, "KRW", "₩19,900"), "₩19,900");
});

test("GBP price differences below a pound use pence without changing offer prices", () => {
  assert.equal(formatPriceGap(2, "GB"), "2p");
  assert.equal(formatPriceGap(99, "GBP"), "99p");
  assert.equal(formatPriceGap(100, "GBP"), "£1.00");
  assert.equal(formatPriceGap(50, "USD"), "$0.50");
  assert.equal(formatPrice(50, "GBP"), "£0.50");
});

test("formatPriceFilterLabel formats cycling price filter labels by country", () => {
  assert.equal(formatPriceFilterLabel(0, "US"), "Price: Any");
  assert.equal(formatPriceFilterLabel(5, "US"), "Price: ≤ $5");
  assert.equal(formatPriceFilterLabel(20, "DE"), "Price: ≤ €20");
  assert.equal(formatPriceFilterLabel(15, "GB"), "Price: ≤ £15");
  assert.equal(formatPriceFilterLabel(30, "CA"), "Price: ≤ CA$30");
  assert.equal(formatPriceFilterLabel(50, "EUR"), "Price: ≤ €50");
});

test("computeDealMetrics detects historical lows and cheaper third-party stores", () => {
  const cheaperAtGog = makeGame({
    priceCents: 1499,
    discountPct: 25,
    itad: {
      itadId: "gid-1",
      itadUrl: "https://itad.example/1",
      bundledCount: 0,
      current: {
        shopId: 35,
        shopName: "GOG",
        priceAmount: 9.99,
        priceCents: 999,
        regularAmount: 19.99,
        regularCents: 1999,
        currency: "USD",
        cut: 50,
        url: "https://gog.example",
        timestamp: null,
        expiry: null,
        voucher: null,
      },
      lowest: {
        shopId: 35,
        shopName: "GOG",
        priceAmount: 9.99,
        priceCents: 999,
        regularAmount: 19.99,
        regularCents: 1999,
        currency: "USD",
        cut: 50,
        timestamp: null,
      },
    },
  });

  const metrics = computeDealMetrics(cheaperAtGog);
  assert.equal(metrics.bestPriceCents, 999);
  assert.equal(metrics.bestShopName, "GOG");
  assert.equal(metrics.bestPriceSource, "itad");
  assert.equal(metrics.bestDiscountPct, 50);
  assert.equal(metrics.bestDiscountSource, "itad");
  assert.equal(metrics.bestDiscountShopName, "GOG");
  assert.equal(metrics.bestSavingsCents, 1000);
  assert.equal(metrics.hasDistinctItadDeal, true);
  assert.equal(metrics.isCheaperElsewhere, true);
  assert.equal(metrics.isHistoricalLow, true);

  const steamCheaperWithDistinctItad = makeGame({
    priceCents: 799,
    discountPct: 60,
    itad: {
      itadId: "gid-2",
      itadUrl: "https://itad.example/2",
      bundledCount: 0,
      current: {
        shopId: 6,
        shopName: "Fanatical",
        priceAmount: 9.99,
        priceCents: 999,
        regularAmount: 19.99,
        regularCents: 1999,
        currency: "USD",
        cut: 50,
        url: "https://fanatical.example",
        timestamp: null,
        expiry: null,
        voucher: null,
      },
      lowest: null,
    },
  });
  const m2 = computeDealMetrics(steamCheaperWithDistinctItad);
  assert.equal(m2.bestPriceCents, 799);
  assert.equal(m2.bestPriceSource, "steam");
  assert.equal(m2.bestDiscountPct, 60);
  assert.equal(m2.bestDiscountSource, "steam");
  assert.equal(m2.bestDiscountShopName, "Steam");
  assert.equal(m2.hasDistinctItadDeal, true);

  // The bigger discount is on a more expensive offer with a higher base price.
  const mismatch = makeGame({
    ...steamCheaperWithDistinctItad, originalPriceCents: 999, discountPct: 20,
  });
  const steam = computeDealMetrics(mismatch);
  assert.equal(steam.bestDiscountPct, 20);
  assert.equal(steam.bestSavingsCents, 200);
  assert.equal(steam.offer, null);
  const external = computeDealMetrics(makeGame({
    ...mismatch, priceCents: 1200, originalPriceCents: 6000, discountPct: 80,
  }));
  assert.equal(external.bestShopName, "Fanatical");
  assert.equal(external.bestDiscountPct, 50);
  assert.equal(external.bestSavingsCents, 1000);

  const steamOnly = makeGame({ priceCents: 1999, discountPct: 0, itad: null });
  const m3 = computeDealMetrics(steamOnly);
  assert.equal(m3.bestPriceSource, "steam");
  assert.equal(m3.bestDiscountPct, 0);
  assert.equal(m3.hasDistinctItadDeal, false);
});

test("history observes daily lows, currencies, store scopes and distinct sale starts", () => {
  const p = (day, price, cut, shopId = 61, currency = "GBP") =>
    ({ time: day * DAY, shopId, price, cut, currency });
  const changes = [
    p(1, 1000, 50), p(1.1, 800, 60, 6), p(1.3, 900, 55, 8),
    p(2, 2000, 0), p(3, 1, 99, 61, "USD"), p(15, 800, 60), p(18, 900, 55),
    p(30, 50, 95),
  ];
  const all = historyStats(changes, "GBP", "Both", 0, DAY * 20);
  assert.deepEqual(all.points.map(p => p.price), [1000, 800, 2000, 800, 900]);
  assert.equal(all.low.time, DAY * 15);
  assert.equal(all.typical, 60);
  assert.equal(all.interval, 14);
  assert.equal(all.average, 833);
  assert.equal(historyStats(changes, "GBP", "Steam", DAY * 2, DAY * 20).points.length, 3);
  assert.equal(historyStats(changes, "GBP", "Other stores", 0, DAY * 20).low.shopId, 6);
  assert.equal(historyStats([], "GBP", "Both", 0, 99).average, null);
  assert.equal(rangeStart(Date.UTC(2024, 4, 31) / 1000, 3), Date.UTC(2024, 1, 29) / 1000);
});

test("deal ratings have explicit boundaries and tolerate missing history", () => {
  assert.equal(rateDeal(null, 100), null);
  assert.equal(rateDeal(999, null), null);
  for (const [price, name] of [[999, "Outstanding"], [1050, "Excellent"], [1150, "Great"],
    [1200, "Good"], [1240, "Fair"], [1250, "Consider waiting"]]) {
    assert.equal(rateDeal(price, 1000, 1220).name, name);
  }
});

test("expiry follows the winning offer, falls back to Steam and invalidates cached filters", () => {
  const now = 1800000000;
  const offer = { shopName: "Shop", shopId: 6, currency: "USD", priceCents: 799, cut: 60,
    expiry: new Date((now + 3600) * 1000).toISOString() };
  const game = makeGame({ appId: 1, discountPct: 40, discountEndDate: now + DAY * 2,
    itad: { current: offer }, priceCents: 1199 });
  const later = makeGame({ appId: 2, discountPct: 50, discountEndDate: now + DAY });
  const unknown = makeGame({ appId: 3, discountPct: 60 });
  const games = [unknown, later, game];
  const filters = { ...createResetFilters(), endingSoon: true };
  assert.deepEqual(filterAndSortWishlist(games, filters, "ending_soon", now).map(g => g.appId), [1, 2]);
  assert.equal(countMatchingHotDeals(games, filters, now), 2);
  assert.equal(countdown(computeDealMetrics(game, now).expiry, now), "Ends in 1h 0m");
  assert.equal(computeDealMetrics(game, now + 3600).bestPriceCents, 1199);
  assert.equal(computeDealMetrics(game, now + 3600).expiry, now + DAY * 2);
  assert.equal(computeDealMetrics(game, now + DAY * 2).bestPriceCents, null);
  assert.equal(computeDealMetrics(game, now).bestPriceCents, 799);
  assert.equal(countMatchingWishlist(games, filters, now + 3600), 1);
  assert.equal(countMatchingWishlist(games, filters, now + DAY * 2), 0);
  assert.equal(countdown(null, now), "");
  assert.equal(countdown(now, now), "");
  assert.equal(countdown(now + 10, now), "Ends in 1m");
  const steam = { ...offer, shopId: 61, shopName: "Steam", priceCents: 599 };
  const fresh = detailPrices(game, { itadConfigured: true, deals: [steam, offer] }, now);
  assert.equal(computeDealMetrics(fresh, now).bestPriceCents, 599);
  assert.equal(computeDealMetrics(fresh, now).bestShopName, "Steam");
  const expiredSteam = { ...game, priceCents: 599, discountEndDate: null, itad: { current: steam } };
  assert.equal(computeDealMetrics(detailPrices(expiredSteam, null, now + 3601), now + 3601).bestPriceCents, null);
  assert.equal(computeDealMetrics({ ...game, country: "GB" }, now).bestShopName, "Steam");
  assert.equal(countActiveModalFilters(filters, { mode: "wishlist" }), 1);
  assert.equal(clearSingleFilter(filters, "endingSoon").endingSoon, false);
});

test("Best Buys considers priority, reviews, Deck, urgency, family access and price quality", () => {
  const now = 1800000000;
  const top = makeGame({ priority: 1, discountPct: 50, discountEndDate: now + DAY,
    itad: { lowest: { priceCents: 1999, currency: "USD" } } });
  for (const patch of [{ familyCopies: 1 }, { priority: 100 }, { reviewCount: 1 },
    { reviewPercent: 50 }, { deckCategory: 1 }, { discountEndDate: null },
    { priceCents: null }, { itad: null }, { discountPct: 10 }]) {
    const other = { ...top, ...patch };
    assert.ok(bestBuyScore(top, now) > bestBuyScore(other, now));
    assert.equal(filterAndSortWishlist([other, top], createResetFilters(), "best_buys", now)[0], top);
  }
});

test("details compares active regional offers and keeps Steam first on ties", () => {
  const game = makeGame({ country: "US", priceCents: 1500 });
  const steam = { shopName: "Steam", shopId: 61, currency: "USD", priceCents: 1000, regularCents: 2000, cut: 50 };
  const store = { ...steam, shopId: 2, shopName: "Retailer", voucher: "SAVE", drm: ["Steam"], url: "javascript:bad" };
  const { rows } = detailOffers(game, { itadConfigured: true, deals: [
    store, steam, steam, { ...store, priceCents: 10, currency: "GBP" },
    { ...store, priceCents: 20, expiry: new Date(100000).toISOString() },
  ] }, 100);
  assert.deepEqual(rows.map(r => [r.shop, r.price]), [["Steam", 1000], ["Retailer", 1000]]);
  assert.equal(rows[1].voucher, "SAVE");
  assert.equal(rows[1].platform, "Steam key");
  assert.equal(rows[1].url, null);
  assert.equal(detailOffers(game, null, 100).rows[0].price, 1500);
});

test("price marker handles new lows and missing or invalid ranges", () => {
  assert.equal(rangePosition(500, 750, 1500), 25);
  assert.equal(rangePosition(500, 450, 1500), 0);
  assert.equal(rangePosition(500, 500, 500), null);
  assert.equal(rangePosition(undefined, 500, 1000), null);
  assert.equal(rangePosition(100, 500, null), null);
});

test("free promotional giveaways qualify as historical lows while permanently free games do not", () => {
  assert.deepEqual(compareHistoricalLow(0, 500), { isHistoricalLow: true, isNearHistoricalLow: false, ratioToLow: 0 });
  assert.deepEqual(compareHistoricalLow(0, 0), { isHistoricalLow: true, isNearHistoricalLow: false, ratioToLow: 1 });
  assert.deepEqual(compareHistoricalLow(100, 0), { isHistoricalLow: false, isNearHistoricalLow: false, ratioToLow: null });

  const giveaway = makeGame({
    priceCents: 0, originalPriceCents: 1999, discountPct: 100, isFree: false,
    itad: { lowest: { priceCents: 500, currency: "USD" } },
  });
  assert.equal(computeDealMetrics(giveaway).isHistoricalLow, true);

  const freeToPlay = makeGame({
    priceCents: 0, originalPriceCents: 0, discountPct: 0, isFree: true,
    itad: { lowest: { priceCents: 0, currency: "USD" } },
  });
  assert.equal(computeDealMetrics(freeToPlay).isHistoricalLow, false);
});

test("historyBoundary locates lower and upper timestamp bounds", () => {
  const changes = [{ time: 10 }, { time: 20 }, { time: 20 }, { time: 30 }];
  assert.equal(historyBoundary(changes, 5), 0);
  assert.equal(historyBoundary(changes, 20), 1);
  assert.equal(historyBoundary(changes, 20, true), 3);
  assert.equal(historyBoundary(changes, 35, true), 4);
  assert.equal(historyBoundary(undefined, 10), 0);
});

test("regional Steam-only quotes resolve NZD currency consistently without false currency-change failures", () => {
  const nzSteamOnly = makeGame({
    country: "NZ",
    priceCents: 1999,
    originalPriceCents: 3999,
    discountPct: 50,
    itad: null,
  });
  const metrics = computeDealMetrics(nzSteamOnly, 1800000000);
  assert.equal(metrics.currency, "NZD");
  assert.equal(formatPrice(metrics.bestPriceCents, metrics.currency), "NZ$19.99");

  const explicit = makeGame({
    country: "XX",
    currency: "CHF",
    priceCents: 1490,
    itad: null,
  });
  assert.equal(computeDealMetrics(explicit, 1800000000).currency, "CHF");
});
