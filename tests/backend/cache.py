import asyncio
import json
import threading
import time
import urllib.error
from unittest import mock

from .support import PluginTestCase, main
from py_modules.cache import HLTB_CACHE_TTL_SECONDS


class CacheTest(PluginTestCase):
    def test_service_limits_apply_across_concurrent_batches(self):
        ids = list(range(1, 1201))
        lock = threading.Lock()
        active = peak = 0

        def request(*args, **kwargs):
            nonlocal active, peak
            with lock:
                active += 1
                peak = max(peak, active)
            time.sleep(0.01)
            with lock:
                active -= 1
            return {}

        async def concurrent_browse():
            await asyncio.gather(*(
                asyncio.to_thread(self.plugin._resolve_store_for_ids_sync, ids, "US", True)
                for _ in range(2)
            ))

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=request):
            asyncio.run(concurrent_browse())
        self.assertGreater(peak, 1)
        self.assertLessEqual(peak, main.STORE_BROWSE_WORKERS)
        peak = 0
        with mock.patch.object(self.plugin, "_http_post_json", side_effect=request):
            self.plugin._resolve_itad_for_ids_sync(ids, "US", "key", False, [], "all")
        self.assertGreater(peak, 1)
        self.assertLessEqual(peak, main.ITAD_CHUNK_WORKERS)

    def test_cache_pruning_indexes_and_stale_hltb_refresh(self):
        cache = self.plugin._cache
        db = cache._db_conn
        cache.write_store([{"appId": i, "name": f"Game {i}"} for i in (1, 2)], "US")
        cache.ignore_app(2)
        cache.write_hltb_batch([(1, "Game 1", {"status": "ok", "mainHours": 10})])
        stale = time.time() - HLTB_CACHE_TTL_SECONDS - 1
        with db:
            db.execute("UPDATE store_items SET fetched_at = ?", (stale,))
            db.execute("UPDATE hltb_cache SET fetched_at = ?", (stale,))
        cache.hltb_mem.clear()
        cache.store_mem.clear()
        cache.prune_expired()
        self.assertEqual(cache.read_any_cached_store_names([1, 2]), {2: "Game 2"})
        self.assertEqual(cache.read_ignored_app_ids(), {2})
        self.assertIsNotNone(cache.read_kv("last_prune", 60))
        for table in ("store_items", "itad_ids", "itad_reverse_ids", "itad_overview",
                      "metacritic_cache", "hltb_cache"):
            indexes = db.execute(f"PRAGMA index_list({table})").fetchall()
            self.assertTrue(any(
                "fetched_at" in [col[2] for col in db.execute(f"PRAGMA index_info({row[1]})")]
                for row in indexes
            ), table)
        with mock.patch.object(self.plugin, "_http_get_json", return_value={}):
            result = asyncio.run(self.plugin.get_wishlist("", "US", [1]))
        self.assertTrue(result["items"][0]["hltb"]["stale"])
        self.assertNotIn("stale", cache.hltb_mem[1][0])
        with mock.patch.object(self.plugin, "_query_hltb_sync", return_value={"status": "error"}):
            result = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 1, "name": "Game 1"}]))
        self.assertEqual(result["results"]["1"]["mainHours"], 10)
        self.assertTrue(result["results"]["1"]["stale"])
        with mock.patch.object(self.plugin, "_query_hltb_sync", return_value={"status": "ok", "mainHours": 8}):
            asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 1, "name": "Game 1"}]))
        refreshed, fresh = cache.read_hltb_batch([1])[1]
        self.assertTrue(fresh)
        self.assertEqual(refreshed["mainHours"], 8)

    def test_reverse_itad_cache_game_prices_cache_and_large_sqlite_chunking(self):
        asyncio.run(self.plugin.save_settings({"itadApiKey": "valid-key"}))
        calls = {"reverse": 0, "prices": 0}

        def fake_post(url, payload, headers=None):
            if "/lookup/shop/61/id/v1" in url:
                calls["reverse"] += 1
                return {gid: [f"app/{2000 + i}"] for i, gid in enumerate(payload)}
            if "/lookup/id/shop/61/v1" in url:
                return {"app/2000": "gid-0"}
            if "/games/prices/v3" in url:
                calls["prices"] += 1
                return [
                    {
                        "id": "gid-0",
                        "deals": [
                            {
                                "shop": {"id": 6, "name": "Fanatical"},
                                "price": {"amountInt": 599, "currency": "USD"},
                                "regular": {"amountInt": 1999, "currency": "USD"},
                                "cut": 70,
                            }
                        ],
                    }
                ]
            raise AssertionError(f"Unexpected POST: {url}")

        with mock.patch.object(self.plugin, "_http_post_json", side_effect=fake_post):
            first = self.plugin._lookup_steam_ids_from_itad_sync(["gid-0", "gid-1"])
            second = self.plugin._lookup_steam_ids_from_itad_sync(["gid-0", "gid-1"])
            self.assertEqual(first, second)
            self.assertEqual(calls["reverse"], 1)

            d1 = asyncio.run(self.plugin.get_game_deals(2000, "US", "", False))
            d2 = asyncio.run(self.plugin.get_game_deals(2000, "US", "", False))
            self.assertEqual(d1["deals"][0]["priceCents"], 599)
            self.assertEqual(d2["deals"][0]["priceCents"], 599)
            self.assertEqual(calls["prices"], 1)

            asyncio.run(self.plugin.clear_cache())
            d3 = asyncio.run(self.plugin.get_game_deals(2000, "US", "", False))
            self.assertEqual(d3["deals"][0]["priceCents"], 599)
            self.assertEqual(calls["prices"], 2)

        # Verify SQLite chunked IN (...) handles > SQLITE_IN_CHUNK_SIZE (500) cleanly
        big_ids = list(range(1, 650))
        self.plugin._cache.write_itad_ids({aid: f"gid-{aid}" for aid in big_ids})
        with self.plugin._cache._mem_lock:
            self.plugin._cache.itad_id_mem.clear()
        reloaded = self.plugin._cache.read_itad_ids(big_ids)
        self.assertEqual(len(reloaded), len(big_ids))
        self.assertEqual(reloaded[649], "gid-649")

    def test_preload_discards_hltb_config_when_cleared_during_decode(self):
        cache = self.plugin._cache
        self.plugin._ensure_initialized()
        self.plugin._cache.write_store([{"appId": 42, "controllerSupport": "full"}], "US")
        cache.write_kv("hltb_config", json.dumps({"searchUrl": "https://example.com/search"}))
        loads = json.loads

        def decode(payload):
            # All SQLite rows have been read, but the L1 generation check is still pending.
            if "controllerSupport" in payload:
                cache.clear_caches()
            return loads(payload)

        with mock.patch.object(json, "loads", side_effect=decode):
            self.assertIsNone(cache.preload_l1_sync())
        self.assertFalse(cache.store_mem)

    def test_preload_cannot_restore_hltb_config_after_reset(self):
        self.plugin._ensure_initialized()
        cache = self.plugin._cache
        url = "https://example.com/search"
        cache.write_kv("hltb_config", json.dumps({"searchUrl": url}))
        preload = cache.preload_l1_sync

        def preload_then_clear():
            cfg = preload()
            self.assertEqual(cfg[0], url)
            self.assertTrue(asyncio.run(self.plugin.clear_cache())["ok"])
            return cfg

        with mock.patch.object(cache, "preload_l1_sync", side_effect=preload_then_clear):
            self.plugin._preload_l1_cache_sync()
        self.assertIsNone(self.plugin._hltb._config)

        # A new preload in the current generation still works.
        cache.write_kv("hltb_config", json.dumps({"searchUrl": url}))
        self.plugin._preload_l1_cache_sync()
        self.assertEqual(self.plugin._hltb._config[0], url)

    def test_startup_l1_preload_and_wishlist_request_coalescing(self):
        # Populate SQLite via first plugin instance
        self.plugin._cache.write_store(
            [
                {
                    "appId": 413150,
                    "country": "US",
                    "name": "Stardew Valley",
                    "controllerSupport": "full",
                }
            ],
            "US",
        )
        self.plugin._cache.write_itad_ids({413150: "gid-stardew"})
        self.plugin._cache.write_metacritic_batch([(413150, 89, "https://mc/stardew")])
        asyncio.run(self.plugin.ignore_app(999, "not_interested"))

        # Fresh Plugin instance calling _main() should preload SQLite into L1 RAM
        plugin2 = main.Plugin()
        try:
            asyncio.run(plugin2._main())
            with plugin2._cache._mem_lock:
                self.assertIn((413150, "US"), plugin2._cache.store_mem)
                self.assertEqual(plugin2._cache.itad_id_mem.get(413150)[0], "gid-stardew")
                self.assertEqual(plugin2._cache.mc_mem.get(413150)[0]["score"], 89)
                self.assertIn(999, plugin2._cache.ignored_mem or set())

            # Two concurrent identical get_wishlist calls coalesce into one backend fetch
            import time as _time

            wl_calls = {"count": 0}

            def fake_get(url, headers=None):
                if "IWishlistService/GetWishlist" in url:
                    wl_calls["count"] += 1
                    _time.sleep(0.05)
                    return {
                        "response": {
                            "items": [{"appid": 413150, "priority": 1, "date_added": 1700000000}]
                        }
                    }
                raise AssertionError(f"Unexpected GET: {url}")

            async def run_concurrent():
                return await asyncio.gather(
                    plugin2.get_wishlist("76561198000000001", "US", [413150], False),
                    plugin2.get_wishlist("76561198000000001", "US", [413150], False),
                )

            with mock.patch.object(plugin2, "_http_get_json", side_effect=fake_get):
                r1, r2 = asyncio.run(run_concurrent())
            self.assertEqual(wl_calls["count"], 1)
            self.assertEqual(r1["totalCount"], 1)
            self.assertEqual(r2["totalCount"], 1)
        finally:
            asyncio.run(plugin2._unload())

    def test_bounded_lru_l1_eviction_and_ignored_apps_details_and_vacuum(self):
        # BoundedLRUDict evicts least-recently-used key when maxsize is exceeded
        lru = main.BoundedLRUDict(3)
        lru["a"] = 1
        lru["b"] = 2
        lru["c"] = 3
        self.assertEqual(lru.get("a"), 1)  # refresh 'a', making 'b' LRU
        lru["d"] = 4
        self.assertEqual(list(lru.keys()), ["c", "a", "d"])

        # Cache one game locally, leave another uncached to test StoreBrowse fallback
        self.plugin._cache.write_store(
            [
                {
                    "appId": 413150,
                    "country": "US",
                    "name": "Stardew Valley",
                    "controllerSupport": "full",
                }
            ],
            "US",
        )
        asyncio.run(self.plugin.ignore_app(413150, "owned_elsewhere"))
        asyncio.run(self.plugin.ignore_app(1145360, "not_interested"))

        diag = asyncio.run(self.plugin.get_diagnostics())
        self.assertEqual(diag["ignoredAppsCount"], 2)

        def fake_get(url, headers=None):
            if "IStoreBrowseService/GetItems" in url:
                return {
                    "response": {
                        "store_items": [{"appid": 1145360, "name": "Hades"}]
                    }
                }
            raise AssertionError(f"Unexpected GET: {url}")

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get):
            details = asyncio.run(self.plugin.get_ignored_apps_details("US"))
        self.assertEqual(len(details), 2)
        by_id = {d["appId"]: d for d in details}
        self.assertEqual(by_id[413150]["name"], "Stardew Valley")
        self.assertEqual(by_id[413150]["reason"], "owned_elsewhere")
        self.assertEqual(by_id[1145360]["name"], "Hades")
        self.assertEqual(by_id[1145360]["reason"], "not_interested")

        # clear_cache runs VACUUM cleanly and preserves ignored_apps
        cleared = asyncio.run(self.plugin.clear_cache())
        self.assertTrue(cleared["ok"])
        self.assertEqual(asyncio.run(self.plugin.get_ignored_apps()), [413150, 1145360])

    def test_cache_rollback_l1_after_commit_and_preload_lru_order(self):
        import sqlite3 as _sqlite3
        import time as _time

        # Failing SQLite batch rolls back cleanly and never publishes failed rows to L1
        with self.plugin._cache._db_lock:
            self.plugin._cache._db_conn.execute(
                "CREATE TRIGGER fail_second_store BEFORE INSERT ON store_items "
                "WHEN NEW.app_id = 2 BEGIN SELECT RAISE(ABORT, 'disk full'); END"
            )
            self.plugin._cache._db_conn.commit()
        try:
            with self.assertRaises(_sqlite3.IntegrityError):
                self.plugin._cache.write_store(
                    [
                        {"appId": 1, "name": "One", "controllerSupport": "full"},
                        {"appId": 2, "name": "Two", "controllerSupport": "full"},
                    ],
                    "US",
                )
            with self.plugin._cache._db_lock:
                self.assertFalse(self.plugin._cache._db_conn.in_transaction)
            with self.plugin._cache._mem_lock:
                self.assertNotIn((1, "US"), self.plugin._cache.store_mem)
                self.assertNotIn((2, "US"), self.plugin._cache.store_mem)
            # Subsequent write must not commit the failed row 1
            self.plugin._cache.write_store(
                [{"appId": 3, "name": "Three", "controllerSupport": "full"}], "US"
            )
            with self.plugin._cache._db_lock:
                rows = [
                    r[0]
                    for r in self.plugin._cache._db_conn.execute(
                        "SELECT app_id FROM store_items ORDER BY app_id"
                    ).fetchall()
                ]
            self.assertEqual(rows, [3])
        finally:
            with self.plugin._cache._db_lock:
                self.plugin._cache._db_conn.execute("DROP TRIGGER IF EXISTS fail_second_store")
                self.plugin._cache._db_conn.commit()

        # Startup preload preserves LRU order (older evicted before newer)
        now = _time.time()
        with self.plugin._cache._db_lock:
            with self.plugin._cache._db_conn:
                self.plugin._cache._db_conn.execute("DELETE FROM store_items")
                self.plugin._cache._db_conn.executemany(
                    "INSERT INTO store_items(app_id, country, payload, fetched_at) VALUES (?, ?, ?, ?)",
                    [
                        (10, "US", '{"appId":10,"name":"Older","controllerSupport":"full"}', now - 100),
                        (20, "US", '{"appId":20,"name":"Newer","controllerSupport":"full"}', now - 10),
                    ],
                )
        cache2 = main.CacheStore(self.plugin.db_path)
        cache2.init_db()
        try:
            cache2.store_mem = main.BoundedLRUDict(2)
            cache2.preload_l1_sync()
            cache2.store_mem[(30, "US")] = ({"appId": 30, "name": "Newest", "controllerSupport": "full"}, now)
            self.assertNotIn((10, "US"), cache2.store_mem)
            self.assertIn((20, "US"), cache2.store_mem)
            self.assertIn((30, "US"), cache2.store_mem)

            # read_any_cached_store_names picks freshest fetched_at timestamp, not LRU access order
            cache2.store_mem = main.BoundedLRUDict(10)
            cache2.store_mem[(50, "US")] = ({"appId": 50, "name": "Old Name"}, now - 500)
            cache2.store_mem[(50, "GB")] = ({"appId": 50, "name": "Fresh Name"}, now - 10)
            # Touch older entry so it sits at LRU tail
            _ = cache2.store_mem.get((50, "US"))
            self.assertEqual(cache2.read_any_cached_store_names([50])[50], "Fresh Name")
        finally:
            cache2.close()

    def test_cache_writer_holds_db_lock_for_l1_publish_nonblocking_clear_and_permanent_hltb_http_400(self):
        import threading as _threading
        import time as _time

        # 1. Cache writer publishes to L1 while still holding _db_lock so clear_caches cannot interleave
        observed_db_locked = []
        orig_store_mem = self.plugin._cache.store_mem

        class SpyLRU(main.BoundedLRUDict):
            def __setitem__(self_lru, key, value):
                observed_db_locked.append(self.plugin._cache._db_lock.locked())
                super().__setitem__(key, value)

        self.plugin._cache.store_mem = SpyLRU(16)
        try:
            self.plugin._cache.write_store(
                [{"appId": 901, "name": "Atomic", "controllerSupport": "full"}], "US"
            )
            self.assertEqual(observed_db_locked, [True])
        finally:
            self.plugin._cache.store_mem = orig_store_mem

        # 2. clear_cache does not block the asyncio event loop when HLTB _init_lock is held
        lock_acquired = _threading.Event()
        release_lock = _threading.Event()

        def hold_hltb_lock():
            with self.plugin._hltb._init_lock:
                lock_acquired.set()
                release_lock.wait(timeout=2.0)

        holder = _threading.Thread(target=hold_hltb_lock, daemon=True)
        holder.start()
        self.assertTrue(lock_acquired.wait(timeout=2.0))
        try:
            async def run_check():
                timer_elapsed = []

                async def short_timer():
                    t0 = _time.monotonic()
                    await asyncio.sleep(0.03)
                    timer_elapsed.append(_time.monotonic() - t0)
                    release_lock.set()

                clear_task = asyncio.create_task(self.plugin.clear_cache())
                await asyncio.sleep(0.01)  # let clear_cache enter _hltb.reset_cache
                await short_timer()
                return await clear_task, timer_elapsed[0]

            cleared, elapsed = asyncio.run(run_check())
            self.assertTrue(cleared["ok"])
            self.assertLess(elapsed, 0.15)
        finally:
            release_lock.set()
            holder.join(timeout=2.0)

        # 3. Permanent HLTB HTTP 400 is NOT classified as transient and IS cached
        err400 = urllib.error.HTTPError("https://howlongtobeat.com/api/search/site", 400, "Bad Request", {}, None)
        self.addCleanup(err400.close)
        self.plugin._hltb._config = ("https://howlongtobeat.com/api/search/site", None, _time.time())
        with mock.patch.object(self.plugin._hltb, "_http_post_json", side_effect=err400):
            res400 = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 950, "name": "BadReq"}]))
        self.assertFalse(res400["results"]["950"].get("transient"))
        cached400 = self.plugin._cache.read_hltb_batch([950])
        self.assertIn(950, cached400)
        self.assertEqual(cached400[950][0]["status"], "error")

    def test_clear_caches_prevents_inflight_tag_lookup_repopulating_sqlite(self):
        import threading as _threading
        from py_modules import steam as _steam

        cache = self.plugin._cache
        entered = _threading.Event()
        proceed = _threading.Event()
        result_holder = {}

        def slow_stale_fetch(_url):
            entered.set()
            proceed.wait(timeout=2.0)
            return {"response": {"tags": [{"tagid": 19, "name": "StaleTag"}]}}

        def run_lookup():
            result_holder["names"] = _steam.resolve_tag_names(cache, slow_stale_fetch)

        worker = _threading.Thread(target=run_lookup, daemon=True)
        worker.start()
        self.assertTrue(entered.wait(timeout=2.0))

        # clear_caches() must not block on the in-flight HTTP lookup and must invalidate it.
        cache.clear_caches()
        proceed.set()
        worker.join(timeout=2.0)
        self.assertFalse(worker.is_alive())
        self.assertEqual(result_holder["names"], {19: "StaleTag"})

        # Neither SQLite kv_cache nor L1 memory should contain the stale pre-clear tags.
        self.assertIsNone(cache.read_kv("steam_tag_names", 86400))
        self.assertEqual(cache.tag_names, {})

        fresh_calls = {"n": 0}

        def fresh_fetch(_url):
            fresh_calls["n"] += 1
            return {"response": {"tags": [{"tagid": 19, "name": "FreshTag"}]}}

        fresh_names = _steam.resolve_tag_names(cache, fresh_fetch)
        self.assertEqual(fresh_calls["n"], 1)
        self.assertEqual(fresh_names, {19: "FreshTag"})
        self.assertIsNotNone(cache.read_kv("steam_tag_names", 86400))
