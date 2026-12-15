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
import { createRecommender, recommend } from "../src/discovery.ts";
import { decodeSteamIgnoreListProtobuf, decodeSteamInterestStateProtobuf, encodeSteamAppIdProtobuf } from "../src/steamProtobuf.ts";
import { smartPresets, toggleMembership, collectionGames, randomGame, removeItem, storageKey } from "../src/collections.ts";
import { DAY, historyBoundary, historyStats, rangeStart, rateDeal } from "../src/priceHistory.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  applyWishlistResponseToCache,
  clearWishlistUiCache,
  createResetFilters,
  getWishlistRequestKey,
  uiStateCache,
} from "../src/uiStateCache.ts";

import {
  chunkIntoRows,
  clearSingleFilter,
  compareHistoricalLow,
  computeDealMetrics,
  bestBuyScore,
  countdown,
  detailPrices, detailOffers, rangePosition,
  computeLoadMoreScrollTop,
  countActiveModalFilters,
  countMatchingHotDeals,
  countMatchingWishlist,
  filterAndSortWishlist,
  filterHotDeals,
  formatFamilyBadgeLabel,
  formatHltbHours,
  formatHltbPill,
  formatPrice,
  formatPriceFilterLabel,
  formatRelativeReleaseAge,
  formatReleaseDateShort,
  formatShortPriceLimit,
  getActiveFilterTags,
  getDeckCompatInfo,
  getMetacriticColor,
  getRecentWishlistReleases,
  matchesReleaseDateFilter,
  steamId64ToAccountId,
  summarizeWishlist,
  withFamilyCopies,
} from "../src/utils.ts";

function makeGame(overrides = {}) {
  return {
    appId: 100,
    country: "US",
    name: "Sample Game",
    shortDescription: "Great game",
    headerImage: "https://example.com/header.jpg",
    developers: ["Studio"],
    publishers: ["Pub"],
    tags: ["RPG"],
    isFree: false,
    priceCents: 1999,
    originalPriceCents: 1999,
    formattedPrice: "$19.99",
    formattedOriginalPrice: null,
    discountPct: 0,
    discountEndDate: null,
    deckCategory: 3,
    releaseDate: 1700000000,
    isComingSoon: false,
    isEarlyAccess: false,
    releaseText: null,
    reviewPercent: 92,
    reviewCount: 5400,
    reviewLabel: "Very Positive",
    reviewScore: 8,
    wishlistOrder: 0,
    priority: 1,
    dateAdded: 1710000000,
    itadId: "gid-1",
    itad: null,
    hltb: null,
    metacriticScore: null,
    metacriticUrl: null,
    ...overrides,
  };
}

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

test("formatPriceFilterLabel formats cycling price filter labels by country", () => {
  assert.equal(formatPriceFilterLabel(0, "US"), "Price: Any");
  assert.equal(formatPriceFilterLabel(5, "US"), "Price: ≤ $5");
  assert.equal(formatPriceFilterLabel(20, "DE"), "Price: ≤ €20");
  assert.equal(formatPriceFilterLabel(15, "GB"), "Price: ≤ £15");
  assert.equal(formatPriceFilterLabel(30, "CA"), "Price: ≤ CA$30");
  assert.equal(formatPriceFilterLabel(50, "EUR"), "Price: ≤ €50");
});

test("formatHltbHours and formatHltbPill handle modes cleanly", () => {
  assert.equal(formatHltbHours(0.5), "30m");
  assert.equal(formatHltbHours(14.25), "14.3h");
  assert.equal(formatHltbHours(124.6), "125h");

  const hltb = {
    status: "ok",
    gameName: "Hades",
    mainHours: 22.5,
    mainExtraHours: 47.0,
    completionistHours: 95.0,
    allStylesHours: 38.0,
  };
  assert.equal(formatHltbPill(hltb, "off"), null);
  assert.equal(formatHltbPill(hltb, "main"), "22.5h");
  assert.equal(formatHltbPill(hltb, "main_extra"), "+Ex 47h");
  assert.equal(formatHltbPill(hltb, "completionist"), "100% 95h");
  assert.equal(formatHltbPill(hltb, "all"), "Main 22.5h · +Ex 47h · 100% 95h");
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

test("filterAndSortWishlist applies filters and sorts accurately", () => {
  const games = [
    makeGame({
      appId: 1,
      name: "Short Sale Verified",
      priceCents: 799,
      discountPct: 60,
      deckCategory: 3,
      reviewPercent: 96,
      metacriticScore: 88,
      wishlistOrder: 2,
      priority: 5,
      hltb: { status: "ok", gameName: "A", mainHours: 6.5, mainExtraHours: 9, completionistHours: 14, allStylesHours: 7 },
    }),
    makeGame({
      appId: 2,
      name: "Long Full Price Unsupported",
      priceCents: 3999,
      discountPct: 0,
      deckCategory: 1,
      reviewPercent: 78,
      metacriticScore: 72,
      wishlistOrder: 0,
      priority: 1,
      hltb: { status: "ok", gameName: "B", mainHours: 52, mainExtraHours: 80, completionistHours: 120, allStylesHours: 60 },
    }),
    makeGame({
      appId: 3,
      name: "Medium Indie Gem",
      priceCents: 1499,
      discountPct: 25,
      deckCategory: 2,
      reviewPercent: 99,
      metacriticScore: 93,
      wishlistOrder: 1,
      priority: 2,
      hltb: { status: "ok", gameName: "C", mainHours: 15, mainExtraHours: 22, completionistHours: 35, allStylesHours: 18 },
    }),
  ];

  const baseFilters = {
    onSaleOnly: false,
    historicalLowOnly: false,
    deckVerifiedOnly: false,
    maxPrice: 0,
    minMetacritic: 0,
    minReviewPercent: 0,
    lengthFilter: "any",
    searchQuery: "",
  };

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, maxPrice: 10 }, "priority").map((g) => g.appId),
    [1]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, maxPrice: 20 }, "priority").map((g) => g.appId),
    [3, 1]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, maxPrice: 50 }, "priority").map((g) => g.appId),
    [2, 3, 1]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, onSaleOnly: true, deckVerifiedOnly: true, deckPlayableOnly: true }, "discount").map(
      (g) => g.appId
    ),
    [1, 3]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, minMetacritic: 85 }, "metacritic").map((g) => g.appId),
    [3, 1]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, minReviewPercent: 80 }, "priority").map((g) => g.appId),
    [3, 1]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, minReviewPercent: 98 }, "priority").map((g) => g.appId),
    [3]
  );

  assert.equal(getMetacriticColor(88), "#66cc33");
  assert.equal(getMetacriticColor(65), "#ffcc33");
  assert.equal(getMetacriticColor(42), "#ff4d4d");

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, lengthFilter: "short" }, "priority").map((g) => g.appId),
    [1]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, { ...baseFilters, searchQuery: "indie" }, "priority").map((g) => g.appId),
    [3]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, baseFilters, "reviews").map((g) => g.appId),
    [3, 1, 2]
  );

  assert.deepEqual(
    filterAndSortWishlist(games, baseFilters, "hltb_asc").map((g) => g.appId),
    [1, 3, 2]
  );

  // Biggest Savings (Amount Off): compares absolute money off across Steam & ITAD
  const savingsGames = [
    makeGame({
      appId: 10,
      name: "Indie 80% Off ($8 off)",
      priceCents: 200,
      originalPriceCents: 1000,
      discountPct: 80,
      wishlistOrder: 0,
    }),
    makeGame({
      appId: 11,
      name: "AAA 40% Off ($24 off)",
      priceCents: 3600,
      originalPriceCents: 6000,
      discountPct: 40,
      wishlistOrder: 1,
    }),
    makeGame({
      appId: 12,
      name: "ITAD Deal ($30 off)",
      priceCents: 5999,
      originalPriceCents: 5999,
      discountPct: 0,
      wishlistOrder: 2,
      itad: {
        itadId: "gid-12",
        itadUrl: "https://itad.example/12",
        bundledCount: 0,
        current: {
          shopId: 6,
          shopName: "Fanatical",
          priceAmount: 29.99,
          priceCents: 2999,
          regularAmount: 59.99,
          regularCents: 5999,
          currency: "USD",
          cut: 50,
          url: "https://fanatical.example",
          timestamp: null,
          expiry: null,
          voucher: null,
        },
        lowest: null,
      },
    }),
    makeGame({
      appId: 13,
      name: "Full Price ($0 off)",
      priceCents: 4999,
      originalPriceCents: 4999,
      discountPct: 0,
      wishlistOrder: 3,
    }),
  ];
  assert.deepEqual(
    filterAndSortWishlist(savingsGames, baseFilters, "savings").map((g) => g.appId),
    [12, 11, 10, 13]
  );
});

test("summarizeWishlist, chunkIntoRows, and getDeckCompatInfo", () => {
  const summary = summarizeWishlist([
    makeGame({ discountPct: 50, deckCategory: 3, familyCopies: 2 }),
    makeGame({ discountPct: 0, deckCategory: 1 }),
    makeGame({ discountPct: 0, deckCategory: 2 }),
  ]);
  assert.deepEqual(summary, {
    total: 3,
    onSaleCount: 1,
    historicalLowCount: 0,
    verifiedCount: 1,
    inFamilyCount: 1,
  });

  assert.deepEqual(chunkIntoRows([1, 2, 3, 4, 5], 3), [
    [1, 2, 3],
    [4, 5],
  ]);
  assert.equal(getDeckCompatInfo(3).shortLabel, "Verified");
  assert.equal(getDeckCompatInfo(2).shortLabel, "Playable");
});

test("unreleased games are excluded from Wishlist and computePriceRangeMetrics", async () => {
  const { computePriceRangeMetrics, isUnreleasedGame } = await import("../src/utils.ts");

  const now = 1800000000;
  const withComingSoon = [
    makeGame({ appId: 10, name: "Released", priceCents: 1999, isComingSoon: false }),
    makeGame({ appId: 11, name: "TBA Game", priceCents: 0, isComingSoon: true }),
    makeGame({ appId: 12, name: "Missing Metadata", priceCents: null, releaseDate: null }),
    makeGame({ appId: 13, name: "Released Free Game", priceCents: 0, isFree: true, isComingSoon: false }),
    makeGame({ appId: 14, name: "Priced Preorder", releaseDate: now + 86400 }),
    makeGame({ appId: 15, name: "Released Without a Price", priceCents: null, releaseDate: now }),
  ];

  assert.deepEqual(withComingSoon.map((game) => isUnreleasedGame(game, now)), [
    false, true, false, false, true, false,
  ]);

  const baseFilters = {
    onSaleOnly: false,
    historicalLowOnly: false,
    deckVerifiedOnly: false,
    maxPrice: 0,
    minMetacritic: 0,
    minReviewPercent: 0,
    lengthFilter: "any",
    searchQuery: "",
  };

  assert.deepEqual(
    filterAndSortWishlist(withComingSoon, baseFilters, "priority", now).map((g) => g.appId),
    [10, 12, 13, 15]
  );

  // A price cap includes free games and requires a known price.
  assert.deepEqual(
    filterAndSortWishlist(
      withComingSoon,
      { ...baseFilters, maxPrice: 20 },
      "priority",
      now
    ).map((g) => g.appId),
    [10, 13]
  );

  assert.deepEqual(computePriceRangeMetrics(1200, 800, 2400), {
    lowCents: 800,
    currentCents: 1200,
    regularCents: 2400,
    currentPct: 25,
  });
  assert.equal(computePriceRangeMetrics(1000, 1000, 1000), null);
  assert.equal(computePriceRangeMetrics(null, 800, 2400), null);
});

test("groupWishlistCalendar and formatCalendarDate group releases chronologically", async () => {
  const { formatCalendarDate, groupWishlistCalendar } = await import("../src/utils.ts");

  const now = Date.UTC(2026, 10, 15, 0, 0, 0) / 1000; // Nov 15, 2026
  const recentRelease = Date.UTC(2026, 10, 5, 0, 0, 0) / 1000; // Nov 5, 2026
  const oldRelease = Date.UTC(2025, 0, 10, 0, 0, 0) / 1000; // Jan 10, 2025
  const decRelease = Date.UTC(2026, 11, 12, 0, 0, 0) / 1000; // Dec 12, 2026
  const janRelease = Date.UTC(2027, 0, 20, 0, 0, 0) / 1000; // Jan 20, 2027

  assert.equal(formatCalendarDate(decRelease), "Dec 12, 2026");
  assert.equal(formatCalendarDate(null, "Q2 2027"), "Q2 2027");
  assert.equal(formatCalendarDate(null, null), "TBA");

  const calendar = groupWishlistCalendar(
    [
      makeGame({ appId: 1, name: "Recent Drop", releaseDate: recentRelease, priceCents: null }),
      makeGame({ appId: 2, name: "Old Game", releaseDate: oldRelease, isComingSoon: false }),
      makeGame({ appId: 3, name: "Jan Launch", releaseDate: janRelease, isComingSoon: true }),
      makeGame({ appId: 4, name: "Dec Preorder", releaseDate: decRelease, isComingSoon: false }),
      makeGame({ appId: 5, name: "Unannounced Date", releaseDate: null, isComingSoon: true, priority: 1 }),
      makeGame({ appId: 6, name: "Missing Metadata", releaseDate: null, priceCents: null }),
    ],
    now
  );

  assert.deepEqual(
    calendar.map((s) => ({ key: s.key, ids: s.items.map((g) => g.appId) })),
    [
      { key: "2026-12", ids: [4] },
      { key: "2027-01", ids: [3] },
      { key: "tba", ids: [5] },
    ]
  );
});

test("wishlist cache key tracks request inputs and ignores display settings", () => {
  const settings = {
    country: "AUTO",
    steamIdOverride: "",
    itadApiKey: "test-key",
    itadShops: [6, 61],
    itadDrmFilter: "all",
    cardsPerRow: 3,
  };
  const key = getWishlistRequestKey(settings, "account", "US", [1, 2]);

  for (const change of [
    { country: "GB" },
    { steamIdOverride: "other-account" },
    { itadApiKey: "" },
    { itadShops: [61] },
    { itadDrmFilter: "steam" },
  ]) {
    assert.notEqual(getWishlistRequestKey({ ...settings, ...change }, "account", "US", [1, 2]), key);
  }
  assert.notEqual(getWishlistRequestKey(settings, "other-account", "US", [1, 2]), key);
  assert.notEqual(getWishlistRequestKey(settings, "account", "GB", [1, 2]), key);
  assert.notEqual(getWishlistRequestKey(settings, "account", "US", [1, 3]), key);
  assert.equal(
    getWishlistRequestKey({ ...settings, cardsPerRow: 4, itadShops: [61, 6] }, "account", "US", [1, 2]),
    key
  );
});

test("computeLoadMoreScrollTop keeps viewport near the first newly revealed card", () => {
  // Already fully visible (e.g. 4-column partial row filled in place): stay put.
  assert.equal(computeLoadMoreScrollTop(2400, 752, 2760, 3055), 2400);

  // First new row sits below the bottom edge: nudge just enough to show it, not jump to page bottom.
  assert.equal(computeLoadMoreScrollTop(2400, 752, 3071, 3366), 2638);

  // Card taller than viewport: never scroll past the top of the first newly revealed card.
  assert.equal(computeLoadMoreScrollTop(500, 200, 650, 950), 626);

  // Invalid geometry falls back safely to the saved scroll position.
  assert.equal(computeLoadMoreScrollTop(1200, 0, 1400, 1700), 1200);
});

test("filterHotDeals applies search, historical low, deck, price, MC, reviews, and length preserving order", () => {
  const deals = [
    makeGame({
      appId: 10,
      name: "Hot RPG",
      priceCents: 1499,
      discountPct: 50,
      deckCategory: 3,
      reviewPercent: 95,
      reviewCount: 3000,
      metacriticScore: 88,
      hltb: { status: "ok", gameName: "Hot RPG", mainHours: 8, mainExtraHours: 12, completionistHours: 20, allStylesHours: 10 },
      itad: {
        itadId: "g-10",
        itadUrl: "https://itad.example/10",
        bundledCount: 0,
        current: { shopId: 6, shopName: "Fanatical", priceAmount: 9.99, priceCents: 999, regularAmount: 29.99, regularCents: 2999, currency: "USD", cut: 67, url: "https://fanatical.example", timestamp: null, expiry: null, voucher: null },
        lowest: { shopId: 6, shopName: "Fanatical", priceAmount: 9.99, priceCents: 999, regularAmount: 29.99, regularCents: 2999, currency: "USD", cut: 67, url: null, timestamp: null, expiry: null, voucher: null },
      },
    }),
    makeGame({
      appId: 20,
      name: "Mid Action",
      tags: ["Action"],
      priceCents: 2499,
      discountPct: 20,
      deckCategory: 1,
      reviewPercent: 72,
      reviewCount: 500,
      metacriticScore: 68,
      hltb: { status: "ok", gameName: "Mid Action", mainHours: 32, mainExtraHours: 45, completionistHours: 70, allStylesHours: 38 },
      itad: null,
    }),
  ];

  const base = {
    onSaleOnly: false,
    historicalLowOnly: false,
    deckVerifiedOnly: false,
    maxPrice: 0,
    minMetacritic: 0,
    minReviewPercent: 0,
    lengthFilter: "any",
    searchQuery: "",
  };

  assert.deepEqual(filterHotDeals(deals, base).map((g) => g.appId), [10, 20]);
  assert.deepEqual(filterHotDeals(deals, { ...base, searchQuery: "rpg" }).map((g) => g.appId), [10]);
  assert.deepEqual(filterHotDeals(deals, { ...base, historicalLowOnly: true }).map((g) => g.appId), [10]);
  assert.deepEqual(filterHotDeals(deals, { ...base, deckVerifiedOnly: true }).map((g) => g.appId), [10]);
  assert.deepEqual(filterHotDeals(deals, { ...base, maxPrice: 15 }).map((g) => g.appId), [10]);
  assert.deepEqual(filterHotDeals(deals, { ...base, minMetacritic: 80 }).map((g) => g.appId), [10]);
  assert.deepEqual(filterHotDeals(deals, { ...base, minReviewPercent: 90 }).map((g) => g.appId), [10]);
  assert.deepEqual(filterHotDeals(deals, { ...base, lengthFilter: "long" }).map((g) => g.appId), [20]);
});

test("encodeSteamAppIdProtobuf and decodeSteamInterestStateProtobuf handle Steam wire format", () => {
  // 1145360 -> tag 0x08 + varint [0x90, 0xf4, 0x45]
  assert.deepEqual(Array.from(encodeSteamAppIdProtobuf(1145360)), [0x08, 0x90, 0xf4, 0x45]);
  assert.deepEqual(Array.from(encodeSteamAppIdProtobuf(10)), [0x08, 0x0a]);

  // field 1 (owned=0), field 2 (wishlist=1), field 3 (ignored=1), field 10 (length-delimited skip), field 9 (temporarily_owned=1)
  const payload = new Uint8Array([
    0x08, 0x00, // field 1: owned = false
    0x10, 0x01, // field 2: wishlist = true
    0x18, 0x01, // field 3: ignored = true
    0x52, 0x03, 0xaa, 0xbb, 0xcc, // field 10: length-delimited (3 bytes)
    0x48, 0x01, // field 9: temporarily_owned = true
  ]);
  assert.deepEqual(decodeSteamInterestStateProtobuf(payload), {
    owned: false,
    wishlist: true,
    ignored: true,
    temporarilyOwned: true,
  });

  assert.deepEqual(decodeSteamInterestStateProtobuf(new Uint8Array(0)), {
    owned: false,
    wishlist: false,
    ignored: false,
    temporarilyOwned: false,
  });

  // CStorePreferences_GetIgnoreList_Response:
  // entry 1: appid=1145360 (0x08 0x90 0xf4 0x45), reason=0 (0x18 0x00) -> 6 bytes
  // entry 2: packageid=999 (0x10 0xe7 0x07), reason=2 (0x18 0x02) -> ignored (no appid)
  // entry 3: appid=413150 (0x08 0xde 0x9b 0x19), reason=2 (0x18 0x02) -> 6 bytes
  const ignoreListPayload = new Uint8Array([
    0x0a, 0x06, 0x08, 0x90, 0xf4, 0x45, 0x18, 0x00,
    0x0a, 0x05, 0x10, 0xe7, 0x07, 0x18, 0x02,
    0x0a, 0x06, 0x08, 0xde, 0x9b, 0x19, 0x18, 0x02,
  ]);
  assert.deepEqual(decodeSteamIgnoreListProtobuf(ignoreListPayload), [1145360, 413150]);
  assert.deepEqual(decodeSteamIgnoreListProtobuf(new Uint8Array(0)), []);
});

test("Steam Family helpers and Wishlist familyFilter work cleanly", () => {
  assert.equal(steamId64ToAccountId("76561197960265729"), 1);
  assert.equal(steamId64ToAccountId("76561198000000001"), 39734273);
  assert.equal(steamId64ToAccountId("not-a-steam-id"), 0);

  assert.equal(formatFamilyBadgeLabel(0), "");
  assert.equal(formatFamilyBadgeLabel(1), "In Family");
  assert.equal(formatFamilyBadgeLabel(3), "In Family (3)");

  const games = [
    makeGame({ appId: 1, name: "Family Game", familyCopies: 1, wishlistOrder: 0 }),
    makeGame({ appId: 2, name: "Not In Family", familyCopies: 0, wishlistOrder: 1 }),
    makeGame({ appId: 3, name: "Multi Copy Family", familyCopies: 2, wishlistOrder: 2 }),
  ];

  const base = {
    onSaleOnly: false,
    historicalLowOnly: false,
    deckVerifiedOnly: false,
    maxPrice: 0,
    minMetacritic: 0,
    minReviewPercent: 0,
    lengthFilter: "any",
    familyFilter: "all",
    searchQuery: "",
  };

  assert.deepEqual(filterAndSortWishlist(games, base, "priority").map((g) => g.appId), [1, 2, 3]);
  assert.deepEqual(
    filterAndSortWishlist(games, { ...base, familyFilter: "hide_family" }, "priority").map(
      (g) => g.appId
    ),
    [2]
  );
  assert.deepEqual(
    filterAndSortWishlist(games, { ...base, familyFilter: "only_family" }, "priority").map(
      (g) => g.appId
    ),
    [1, 3]
  );
});

test("formatShortPriceLimit, getActiveFilterTags, countActiveModalFilters, and clearSingleFilter work for Wishlist and Discover", () => {
  assert.equal(formatShortPriceLimit(0, "US"), "Any");
  assert.equal(formatShortPriceLimit(15, "US"), "≤ $15");
  assert.equal(formatShortPriceLimit(20, "DE"), "≤ €20");
  assert.equal(formatShortPriceLimit(10, "GB"), "≤ £10");
  for (const [country, currency] of [["MY", "MYR"], ["TH", "THB"], ["ID", "IDR"],
    ["PH", "PHP"], ["SA", "SAR"], ["AE", "AED"]]) {
    assert.equal(formatShortPriceLimit(15, country), `≤ ${currency} 15`);
    assert.equal(formatShortPriceLimit(15, currency), `≤ ${currency} 15`);
  }

  const empty = {
    onSaleOnly: false,
    historicalLowOnly: false,
    deckVerifiedOnly: false,
    maxPrice: 0,
    minMetacritic: 0,
    minReviewPercent: 0,
    lengthFilter: "any",
    familyFilter: "all",
    searchQuery: "hades",
  };

  // Search query is tracked separately from modal filter counts
  assert.equal(countActiveModalFilters(empty, { mode: "wishlist" }), 0);
  assert.deepEqual(getActiveFilterTags(empty, { mode: "wishlist", country: "US" }), []);

  const wishlistActive = {
    ...empty,
    onSaleOnly: true,
    historicalLowOnly: true,
    deckVerifiedOnly: true,
    familyFilter: "hide_family",
    maxPrice: 20,
    minMetacritic: 80,
    minReviewPercent: 90,
    lengthFilter: "short",
  };

  assert.equal(countActiveModalFilters(wishlistActive, { mode: "wishlist" }), 8);
  assert.deepEqual(
    getActiveFilterTags(wishlistActive, { mode: "wishlist", country: "DE" }),
    [
      { key: "onSaleOnly", label: "On Sale" },
      { key: "historicalLowOnly", label: "★ Historical Low" },
      { key: "deckVerifiedOnly", label: "Deck Verified" },
      { key: "familyFilter", label: "Hide In Family" },
      { key: "maxPrice", label: "≤ €20" },
      { key: "minMetacritic", label: "MC 80+" },
      { key: "minReviewPercent", label: "Reviews 90%+" },
      { key: "lengthFilter", label: "Length <10h" },
    ]
  );

  // Discover ignores wishlist-only onSaleOnly and uses includeFamilyGames instead of familyFilter
  assert.deepEqual(
    getActiveFilterTags(
      { ...empty, onSaleOnly: true, deckVerifiedOnly: true, maxPrice: 15, lengthFilter: "long" },
      { mode: "hot_deals", country: "US", includeFamilyGames: true }
    ),
    [
      { key: "deckVerifiedOnly", label: "Deck Verified" },
      { key: "includeFamilyGames", label: "Show Family Games" },
      { key: "maxPrice", label: "≤ $15" },
      { key: "lengthFilter", label: "Length 25h+" },
    ]
  );
  assert.equal(
    countActiveModalFilters(
      { ...empty, onSaleOnly: true, deckVerifiedOnly: true },
      { mode: "hot_deals", includeFamilyGames: true }
    ),
    2
  );

  // clearSingleFilter resets only the targeted filter and preserves searchQuery & other filters
  const afterClearPrice = clearSingleFilter(wishlistActive, "maxPrice");
  assert.equal(afterClearPrice.maxPrice, 0);
  assert.equal(afterClearPrice.onSaleOnly, true);
  assert.equal(afterClearPrice.searchQuery, "hades");

  const afterClearFamily = clearSingleFilter(wishlistActive, "familyFilter");
  assert.equal(afterClearFamily.familyFilter, "all");
  assert.equal(afterClearFamily.minMetacritic, 80);

  const afterClearLength = clearSingleFilter(wishlistActive, "lengthFilter");
  assert.equal(afterClearLength.lengthFilter, "any");

  const withRelease = { ...empty, releaseDateFilter: "30d" };
  assert.equal(countActiveModalFilters(withRelease, { mode: "wishlist" }), 1);
  assert.deepEqual(getActiveFilterTags(withRelease, { mode: "wishlist", country: "US" }), [
    { key: "releaseDateFilter", label: "Released: Last 30d" },
  ]);
  assert.equal(clearSingleFilter(withRelease, "releaseDateFilter").releaseDateFilter, "any");
});

test("formatReleaseDateShort, releaseDateFilter, and release_date / release_date_asc sorts work", () => {
  const now = Date.UTC(2026, 10, 15, 0, 0, 0) / 1000; // Nov 15, 2026
  const daysAgo = (d) => now - d * 86400;

  assert.equal(formatReleaseDateShort(Date.UTC(2024, 10, 14) / 1000), "Nov 2024");
  assert.equal(formatReleaseDateShort(null, "Q2 2027"), "Q2 2027");
  assert.equal(formatReleaseDateShort(null, null), null);

  const games = [
    makeGame({ appId: 1, name: "Brand New", releaseDate: daysAgo(10), wishlistOrder: 0 }),
    makeGame({ appId: 2, name: "Two Months Ago", releaseDate: daysAgo(60), wishlistOrder: 1 }),
    makeGame({ appId: 3, name: "Six Months Ago", releaseDate: daysAgo(200), wishlistOrder: 2 }),
    makeGame({ appId: 4, name: "Classic", releaseDate: daysAgo(600), wishlistOrder: 3 }),
    makeGame({ appId: 5, name: "No Date", releaseDate: null, wishlistOrder: 4 }),
  ];

  const base = {
    onSaleOnly: false,
    historicalLowOnly: false,
    deckVerifiedOnly: false,
    maxPrice: 0,
    minMetacritic: 0,
    minReviewPercent: 0,
    lengthFilter: "any",
    releaseDateFilter: "any",
    familyFilter: "all",
    searchQuery: "",
  };

  assert.equal(matchesReleaseDateFilter(games[0], "30d", now), true);
  assert.equal(matchesReleaseDateFilter(games[1], "30d", now), false);

  assert.deepEqual(
    filterAndSortWishlist(games, { ...base, releaseDateFilter: "30d" }, "priority", now).map(
      (g) => g.appId
    ),
    [1]
  );
  assert.deepEqual(
    filterAndSortWishlist(games, { ...base, releaseDateFilter: "90d" }, "priority", now).map(
      (g) => g.appId
    ),
    [1, 2]
  );
  assert.deepEqual(
    filterAndSortWishlist(games, { ...base, releaseDateFilter: "1y" }, "priority", now).map(
      (g) => g.appId
    ),
    [1, 2, 3]
  );
  assert.deepEqual(
    filterAndSortWishlist(games, { ...base, releaseDateFilter: "older" }, "priority", now).map(
      (g) => g.appId
    ),
    [4]
  );

  // Newest first puts known dates newest->oldest, undated last
  assert.deepEqual(
    filterAndSortWishlist(games, base, "release_date", now).map((g) => g.appId),
    [1, 2, 3, 4, 5]
  );
  // Oldest first puts known dates oldest->newest, undated last
  assert.deepEqual(
    filterAndSortWishlist(games, base, "release_date_asc", now).map((g) => g.appId),
    [4, 3, 2, 1, 5]
  );
});

test("getRecentWishlistReleases and formatRelativeReleaseAge handle 30-day window accurately", () => {
  const now = Date.UTC(2026, 11, 11, 12, 0, 0) / 1000;
  const daysAgo = (d) => now - d * 86400;

  assert.equal(formatRelativeReleaseAge(now - 3600, now), "Released today");
  assert.equal(formatRelativeReleaseAge(daysAgo(1), now), "1 day ago");
  assert.equal(formatRelativeReleaseAge(daysAgo(12), now), "12 days ago");
  assert.equal(formatRelativeReleaseAge(now + 86400, now), null);

  const games = [
    makeGame({ appId: 1, name: "Yesterday", releaseDate: daysAgo(1) }),
    makeGame({ appId: 2, name: "Two Weeks Ago", releaseDate: daysAgo(14) }),
    makeGame({ appId: 3, name: "Edge 30d", releaseDate: daysAgo(30) }),
    makeGame({ appId: 4, name: "Too Old", releaseDate: daysAgo(31) }),
    makeGame({ appId: 5, name: "Upcoming", releaseDate: now + 5 * 86400, isComingSoon: true }),
    makeGame({ appId: 6, name: "No Date", releaseDate: null }),
  ];

  const recent = getRecentWishlistReleases(games, now, 30);
  assert.deepEqual(
    recent.map((g) => g.appId),
    [1, 2, 3]
  );
});

test("countMatchingWishlist and countMatchingHotDeals match full filter outputs", () => {
  const now = 1720000000;
  const games = [
    makeGame({ appId: 1, name: "Hades", priceCents: 999, discountPct: 60, deckCategory: 3, reviewPercent: 98, metacriticScore: 93 }),
    makeGame({ appId: 2, name: "Hollow Knight", priceCents: 1499, discountPct: 0, deckCategory: 3, reviewPercent: 97, metacriticScore: 90 }),
    makeGame({ appId: 3, name: "Upcoming RPG", isComingSoon: true, releaseDate: now + 86400, priceCents: null, discountPct: 0 }),
    makeGame({ appId: 4, name: "Budget Indie", priceCents: 499, discountPct: 50, deckCategory: 1, reviewPercent: 82, metacriticScore: 76 }),
  ];

  const base = {
    onSaleOnly: false,
    historicalLowOnly: false,
    deckVerifiedOnly: false,
    maxPrice: 0,
    minMetacritic: 0,
    minReviewPercent: 0,
    lengthFilter: "any",
    releaseDateFilter: "any",
    familyFilter: "all",
    searchQuery: "",
  };

  for (const f of [
    base,
    { ...base, onSaleOnly: true },
    { ...base, deckVerifiedOnly: true, maxPrice: 12 },
    { ...base, minMetacritic: 85, searchQuery: "h" },
  ]) {
    assert.equal(
      countMatchingWishlist(games, f, now),
      filterAndSortWishlist(games, f, "priority", now).length
    );
    assert.equal(
      countMatchingHotDeals(games, f, now),
      filterHotDeals(games, f, now).length
    );
  }
});

test("applyWishlistResponseToCache and clearWishlistUiCache manage pre-warm cache cleanly", () => {
  clearWishlistUiCache();
  assert.equal(uiStateCache.games.length, 0);
  assert.equal(uiStateCache.requestKey, null);

  applyWishlistResponseToCache(
    {
      status: "ok",
      items: [makeGame({ appId: 413150, name: "Stardew Valley" })],
      totalCount: 1,
      steamId: "76561198000000001",
      country: "GB",
      source: "steam_api",
      itadConfigured: true,
      itadError: null,
      hltbCachedCount: 0,
      fetchedAt: Date.now() / 1000,
      message: null,
    },
    "req-key-1",
    "US"
  );

  assert.equal(uiStateCache.games.length, 1);
  assert.equal(uiStateCache.country, "GB");
  assert.equal(uiStateCache.itadConfigured, true);
  assert.equal(uiStateCache.requestKey, "req-key-1");
  assert.ok(uiStateCache.fetchedAt > 0);

  clearWishlistUiCache();
  assert.equal(uiStateCache.games.length, 0);
  assert.equal(uiStateCache.fetchedAt, 0);
  assert.equal(uiStateCache.requestKey, null);
});

test("exact and near lows, Deck ratings and review volume work in both tabs and live counts", () => {
  const games = [1000, 1001, 1150, 1151, 999].map((priceCents, i) => makeGame({
    appId: i, priceCents, deckCategory: [3, 2, 0, 1, 3][i],
    reviewCount: [0, 499, 500, 999, 1000][i],
    controllerSupport: i === 4 ? "full" : "partial",
    itad: { lowest: { priceCents: 1000 } },
  }));
  for (const [changes, expected] of [
    [{ historicalLowOnly: true }, [0, 4]],
    [{ nearLowOnly: true }, [1, 2]],
    [{ historicalLowOnly: true, nearLowOnly: true }, [0, 1, 2, 4]],
    [{ deckVerifiedOnly: true }, [0, 4]],
    [{ deckPlayableOnly: true }, [1]],
    [{ deckVerifiedOnly: true, deckPlayableOnly: true }, [0, 1, 4]],
    [{ reviewCountFilter: "under500" }, [1]],
    [{ reviewCountFilter: "under1000" }, [1, 2, 3]],
    [{ reviewCountFilter: "1000" }, [4]],
    [{ fullControllerOnly: true }, [4]],
  ]) {
    const filters = { ...createResetFilters(), ...changes };
    assert.deepEqual(filterHotDeals(games, filters).map(g => g.appId), expected);
    assert.deepEqual(filterAndSortWishlist(games, filters, "priority").map(g => g.appId).sort(), expected);
    assert.equal(countMatchingWishlist(games, filters), expected.length);
    assert.equal(countMatchingHotDeals(games, filters), expected.length);
    const tags = getActiveFilterTags(filters, { mode: "wishlist" });
    assert.equal(tags.length, Object.keys(changes).length);
    const reset = tags.reduce((f, tag) => clearSingleFilter(f, tag.key), filters);
    assert.equal(countActiveModalFilters(reset, { mode: "wishlist" }), 0);
  }
});

test("smart presets start fresh, respect tab-specific settings and re-evaluate games", () => {
  const defaults = createResetFilters();
  const current = { mode: "wishlist", sort: "reviews", filters: { ...defaults, searchQuery: "old" } };
  const smart = smartPresets(current, defaults, true);
  assert.equal(smart.length, 7);
  assert.ok(smart.every(p => p.filters.searchQuery === ""));
  assert.ok(!smartPresets(current, defaults, false).some(p => p.name === "Must Buy"));
  const gems = smart.find(p => p.name === "Hidden Gems");
  const game = makeGame({ reviewCount: 300, reviewPercent: 90 });
  assert.equal(filterAndSortWishlist([game], gems.filters, gems.sort).length, 1);
  assert.equal(filterAndSortWishlist([{ ...game, reviewCount: 1000 }], gems.filters, gems.sort).length, 0);
  const discover = smartPresets({ ...current, mode: "hot_deals", sort: "popular", includeFamily: true }, defaults, true);
  assert.equal(discover.length, 6);
  assert.ok(discover.every(p => p.sort === "popular" && p.includeFamily && !p.filters.onSaleOnly));
});

test("collections intersect the wishlist and random picks respect the filtered pool", () => {
  assert.notEqual(storageKey("1"), storageKey("2"));
  const group = { id: "a", name: "Next", appIds: [1, 3] };
  const edited = toggleMembership(toggleMembership(group, 1), 2);
  assert.deepEqual(group.appIds, [1, 3]);
  const games = [1, 2, 3, 4].map(appId => makeGame({ appId, name: "Game " + appId }));
  const filtered = { ...createResetFilters(), collectionId: "a", searchQuery: "Game 2" };
  const pool = filterAndSortWishlist(collectionGames(games, edited), filtered, "priority");
  assert.equal(randomGame(pool).appId, 2);
  assert.equal(randomGame([]), undefined);
  const preset = { id: "b", mode: "wishlist", name: "Shortlist", sort: "priority", filters: filtered };
  const data = removeItem({ groups: [edited], presets: [preset] }, "a");
  assert.equal(data.groups.length, 0);
  assert.equal(data.presets[0].filters.collectionId, undefined);
  assert.equal(data.presets[0].filters.searchQuery, "Game 2");
  assert.equal(removeItem(data, "b").presets.length, 0);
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

test("formatHltbPill labels fallback playtimes by their actual category", () => {
  const mainOnly = { status: "ok", mainHours: 8, mainExtraHours: null, completionistHours: null, allStylesHours: null };
  assert.equal(formatHltbPill(mainOnly, "main"), "8h");
  assert.equal(formatHltbPill(mainOnly, "main_extra"), "Main 8h");
  assert.equal(formatHltbPill(mainOnly, "completionist"), "Main 8h");
  const extraOnly = { status: "ok", mainHours: null, mainExtraHours: 14, completionistHours: null, allStylesHours: null };
  assert.equal(formatHltbPill(extraOnly, "completionist"), "+Ex 14h");
  const allOnly = { status: "ok", mainHours: null, mainExtraHours: null, completionistHours: null, allStylesHours: 10 };
  assert.equal(formatHltbPill(allOnly, "completionist"), "All styles 10h");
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

test("advanced filters and counts agree for tags, player modes, release scope and custom prices", () => {
  const game = makeGame({ categories: [2, 39], tags: ["RPG", "Co-op"], hasDemo: true,
    priceCents: 999, discountPct: 50, originalPriceCents: 1998 });
  const filters = { ...createResetFilters(), includeTags: ["RPG", "Strategy"], features: [39],
    minDiscount: 45, minPrice: 9.99, maxPrice: 9.99, hasDemo: true };
  const check = (f, n) => {
    assert.equal(countMatchingWishlist([game], f), n);
    assert.equal(filterAndSortWishlist([game], f, "discount").length, n);
    assert.equal(countMatchingHotDeals([game], f), n);
  };
  check(filters, 1);
  for (const opts of [{ matchAll: true }, { excludeTags: ["Co-op"] }, { features: [38] },
    { minDiscount: 60 }, { minPrice: 10 }, { maxPrice: 9.98 }, { freeOnly: true }]) check({ ...filters, ...opts }, 0);
  const upcoming = makeGame({ isComingSoon: true });
  assert.equal(countMatchingWishlist([game, upcoming], { ...createResetFilters(), releaseScope: "all" }), 2);
  assert.deepEqual(filterAndSortWishlist([game, upcoming], { ...createResetFilters(), releaseScope: "upcoming" }, "priority"), [upcoming]);
  for (const { key } of getActiveFilterTags(filters, { mode: "wishlist" }))
    assert.ok(!getActiveFilterTags(clearSingleFilter(filters, key), { mode: "wishlist" }).some(t => t.key === key));
});

test("applyWishlistResponseToCache does not pin all-fallback App ID responses for 5 minutes", () => {
  clearWishlistUiCache();
  applyWishlistResponseToCache(
    {
      status: "ok",
      items: [makeGame({ appId: 101, name: "App 101" }), makeGame({ appId: 202, name: "App 202" })],
      country: "US",
      itadConfigured: false,
      itadError: null,
    },
    "req-fallback",
    "US"
  );
  assert.equal(uiStateCache.games.length, 2);
  assert.equal(uiStateCache.fetchedAt, 0);
  assert.equal(uiStateCache.requestKey, null);
  clearWishlistUiCache();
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

test("withFamilyCopies preserves object references via WeakMap and updates when copy count changes", () => {
  const base = makeGame({ appId: 77, name: "Shared Game" });
  assert.equal(withFamilyCopies(base, 0), base);

  const wrapped1 = withFamilyCopies(base, 1);
  assert.notEqual(wrapped1, base);
  assert.equal(wrapped1.familyCopies, 1);
  assert.equal(withFamilyCopies(base, 1), wrapped1);

  const wrapped2 = withFamilyCopies(base, 2);
  assert.notEqual(wrapped2, wrapped1);
  assert.equal(wrapped2.familyCopies, 2);
  assert.equal(withFamilyCopies(base, 2), wrapped2);
  assert.equal(withFamilyCopies(wrapped2, 2), wrapped2);
});

test("createRecommender matches recommend(), caches across metadata updates, and invalidates on tag changes", () => {
  const manyTags = [
    "Roguelike", "Deckbuilding", "Turn-Based", "Tactical",
    "Card Battler", "Dungeon Crawler", "Isometric", "Stealth",
  ];
  const sourceA = makeGame({ appId: 1, name: "Source A", tags: manyTags, priority: 1 });
  const sourceB = makeGame({ appId: 2, name: "Source B", tags: ["Farming Sim", "Life Sim", "Automation"] });
  const cand1 = makeGame({ appId: 101, name: "Cand 1", tags: [...manyTags] });
  const cand2 = makeGame({ appId: 102, name: "Cand 2", tags: ["Farming Sim", "Life Sim", "Management"] });
  const candSandbox = makeGame({ appId: 103, name: "Sandbox Only", tags: ["Sandbox", "Crafting", "Building", "Survival"] });
  const feedback = [{ appId: 3, name: "Liked", tags: ["Farming Sim", "Life Sim"], direction: 1 }];

  const direct = recommend([cand1, cand2, candSandbox], [sourceA, sourceB], feedback);
  const recommender = createRecommender([sourceA, sourceB], feedback);
  const first = recommender.rank([cand1, cand2, candSandbox]);
  assert.deepEqual(first.map(m => [m.game.appId, m.source.appId, m.shared]),
    direct.map(m => [m.game.appId, m.source.appId, m.shared]));
  assert.equal(first.length, 2);

  // Metadata-only update (new game object, same tags reference) reuses match and surfaces new game object
  const cand1Updated = { ...cand1, hltb: { status: "ok", gameName: "Cand 1", mainHours: 14, mainExtraHours: null, completionistHours: null, allStylesHours: null, cached: true } };
  const second = recommender.rank([cand1Updated, cand2]);
  const updatedMatch = second.find(m => m.game.appId === 101);
  assert.equal(updatedMatch?.game, cand1Updated);
  assert.equal(updatedMatch?.score, first.find(m => m.game.appId === 101)?.score);

  // Changing tags invalidates the cached match for that appId
  const cand1Changed = { ...cand1, tags: ["Unrelated Niche Tag"] };
  assert.equal(recommender.match(cand1Changed), null);
});
