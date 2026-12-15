import assert from "node:assert/strict";
import test from "node:test";
import {
  smartPresets,
  toggleMembership,
  collectionGames,
  randomGame,
  removeItem,
  storageKey,
} from "../src/collections.ts";
import { createResetFilters } from "../src/uiStateCache.ts";
import {
  chunkIntoRows,
  computeLoadMoreScrollTop,
  filterAndSortWishlist,
  formatFamilyBadgeLabel,
  formatHltbHours,
  formatHltbPill,
  formatRelativeReleaseAge,
  formatReleaseDateShort,
  getDeckCompatInfo,
  getRecentWishlistReleases,
  matchesReleaseDateFilter,
  steamId64ToAccountId,
  summarizeWishlist,
  withFamilyCopies,
} from "../src/utils.ts";
import { makeGame } from "./gameFixture.mjs";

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
