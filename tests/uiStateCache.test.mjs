import assert from "node:assert/strict";
import test from "node:test";
import {
  applyWishlistResponseToCache,
  clearWishlistUiCache,
  getWishlistRequestKey,
  uiStateCache,
} from "../src/uiStateCache.ts";
import { makeGame } from "./gameFixture.mjs";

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

test("a failed refresh retains only matching prices until a successful retry", () => {
  clearWishlistUiCache();
  const snapshot = { status: "ok", country: "GB", items: [makeGame({ name: "Sale" })], itadConfigured: true };
  applyWishlistResponseToCache(snapshot, "same", "US");
  const fetched = uiStateCache.fetchedAt;
  applyWishlistResponseToCache({ status: "error" }, "same", "US");
  assert.equal(uiStateCache.games, snapshot.items);
  assert.equal(uiStateCache.fetchedAt, fetched);
  assert.equal(uiStateCache.refreshFailed, true);
  assert.equal(uiStateCache.country, "GB");
  assert.equal(uiStateCache.itadConfigured, true);
  applyWishlistResponseToCache(snapshot, "same", "US");
  assert.equal(uiStateCache.refreshFailed, false);
  applyWishlistResponseToCache({ status: "error" }, "other-account", "US");
  assert.equal(uiStateCache.refreshFailed, false);
  assert.deepEqual(uiStateCache.games, []);
  clearWishlistUiCache();
});
