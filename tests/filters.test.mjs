import assert from "node:assert/strict";
import test from "node:test";
import { createResetFilters } from "../src/uiStateCache.ts";
import {
  clearSingleFilter,
  countActiveModalFilters,
  countMatchingHotDeals,
  countMatchingWishlist,
  filterAndSortWishlist,
  filterHotDeals,
  formatShortPriceLimit,
  getActiveFilterTags,
  getMetacriticColor,
} from "../src/utils.ts";
import { makeGame } from "./gameFixture.mjs";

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
      { key: "historicalLowOnly", label: "★ All-time low" },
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

test("each tag and feature is its own active filter, and removing one keeps the others", () => {
  const filters = { ...createResetFilters(), includeTags: ["Action", "Indie"], excludeTags: ["Horror"], features: [9, 2] };
  const tags = getActiveFilterTags(filters, { mode: "wishlist" });
  assert.deepEqual(tags, [
    { key: "includeTags", label: "Action", value: "Action" },
    { key: "includeTags", label: "Indie", value: "Indie" },
    { key: "excludeTags", label: "Not Horror", value: "Horror", excluded: true },
    { key: "features", label: "Co-op", value: 9 },
    { key: "features", label: "Single-player", value: 2 },
  ]);
  assert.equal(countActiveModalFilters(filters, { mode: "wishlist" }), 5);
  const less = clearSingleFilter(clearSingleFilter(filters, "includeTags", "Action"), "features", 9);
  assert.deepEqual([less.includeTags, less.excludeTags, less.features], [["Indie"], ["Horror"], [2]]);
  const none = tags.reduce((next, tag) => clearSingleFilter(next, tag.key, tag.value), filters);
  assert.deepEqual([none.includeTags, none.excludeTags, none.features], [undefined, undefined, undefined]);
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
