import asyncio
import json
import threading
import time
import urllib.error
from unittest import mock

from .support import PluginTestCase
from py_modules.cache import HLTB_CACHE_TTL_SECONDS


class HltbTest(PluginTestCase):
    def test_cold_hltb_batch_and_forced_rediscovery_do_not_wait_on_search_workers(self):
        client = self.plugin._hltb
        games = [{"appId": i, "name": f"Game {i}"} for i in range(1, 16)]
        scripts = []

        def get(url, **kwargs):
            if url.endswith(".js"):
                scripts.append(threading.current_thread().name)
                return 'fetch("/api/search/test/init")'
            if "/init?" in url:
                return '{"token":"sample"}'
            return '<script src="/_next/static/chunks/layout.js"></script>'

        attempts = []

        def post(url, body, **kwargs):
            attempts.append(url)
            if len(attempts) == 1:
                raise urllib.error.HTTPError(url, 403, "expired", {}, None)
            return {"data": []}

        # Reject nested submissions even if a spare worker happens to be free.
        submit = self.plugin._io_pool.submit
        nested = []

        def checked_submit(*args, **kwargs):
            if threading.current_thread().name.startswith("dwb-io"):
                nested.append(args[0])
                raise AssertionError("Search worker attempted a nested submission")
            return submit(*args, **kwargs)

        with mock.patch.object(client, "_http_get_text", side_effect=get), \
                mock.patch.object(client, "_http_post_json", side_effect=post), \
                mock.patch.object(self.plugin._io_pool, "submit", side_effect=checked_submit):
            batch = asyncio.run(self.plugin.fetch_hltb_batch(games))
        self.assertEqual(len(batch["results"]), 15)
        self.assertEqual(nested, [])
        self.assertEqual(len(attempts), 16)
        self.assertEqual(len(scripts), 2)
        self.assertTrue(all(url.endswith("/api/search/test") for url in attempts))

    def test_hltb_batch_get_deals_and_clear_cache(self):
        asyncio.run(self.plugin.save_settings({"itadApiKey": "good-key"}))

        with mock.patch.object(
            self.plugin,
            "_query_hltb_sync",
            return_value={
                "status": "ok",
                "gameName": "Celeste",
                "mainHours": 8.0,
                "mainExtraHours": 14.0,
                "completionistHours": 38.5,
                "allStylesHours": 11.5,
                "cached": False,
            },
        ) as hltb_mock, mock.patch.object(
            self.plugin,
            "_http_post_json",
            side_effect=lambda url, body, headers=None: (
                {"app/504230": "gid-celeste"}
                if "/lookup/id/shop/61/v1" in url
                else [
                    {
                        "id": "gid-celeste",
                        "deals": [
                            {
                                "shop": {"id": 61, "name": "Steam"},
                                "price": {"amountInt": 499, "currency": "USD"},
                                "regular": {"amountInt": 1999, "currency": "USD"},
                                "cut": 75,
                            }
                        ],
                    }
                ]
            ),
        ):
            batch = asyncio.run(
                self.plugin.fetch_hltb_batch([{"appId": 504230, "name": "Celeste"}])
            )
            self.assertEqual(batch["results"]["504230"]["mainHours"], 8.0)

            with mock.patch.object(self.plugin, "_http_get_json", return_value={}):
                deals = asyncio.run(self.plugin.get_game_deals(504230, "US", "Celeste"))
            self.assertEqual(deals["deals"][0]["priceCents"], 499)
            self.assertEqual(deals["hltb"]["mainHours"], 8.0)
            # Second HLTB read should hit cache
            self.assertEqual(hltb_mock.call_count, 1)

            cleared = asyncio.run(self.plugin.clear_cache())
            self.assertTrue(cleared["ok"])
            diag = asyncio.run(self.plugin.get_diagnostics())
            self.assertEqual(diag["hltbCachedCount"], 0)
            self.assertEqual(diag["itadIdCount"], 0)

    def test_hltb_interrupted_responses_are_transient_and_never_cached(self):
        import http.client as hc

        for error in (hc.IncompleteRead(b"part"), hc.BadStatusLine("bad")):
            with mock.patch.object(self.plugin, "_query_hltb_sync", side_effect=error):
                result = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 501, "name": "Game"}]))
            self.assertTrue(result["results"]["501"]["transient"])
            self.assertEqual(self.plugin._cache.read_hltb_batch([501]), {})

    def test_hltb_changed_init_endpoint_invalidates_unexpired_token(self):
        client = self.plugin._hltb
        old = "https://howlongtobeat.com/api/old"
        new = "https://howlongtobeat.com/api/new"
        client.set_preloaded_config((old, old + "/init", 0), expected_gen=client.config_generation)
        with mock.patch.object(client._cache, "read_kv", return_value=json.dumps(
            {"searchUrl": new, "initUrl": new + "/init"}
        )), mock.patch.object(client, "_http_get_text", side_effect=['{"token":"old"}', '{"token":"new"}']):
            self.assertEqual(client.get_auth_sync(old + "/init")[0], "old")
            _, init_url = client.discover_config_sync()
            self.assertEqual(client.get_auth_sync(init_url)[0], "new")

    def test_hltb_failed_auth_refresh_does_not_reuse_rejected_token(self):
        client = self.plugin._hltb
        url = "https://howlongtobeat.com/api/search/site"
        for code, path in [(403, "/api/search/site"), (404, "/api/new")]:
            with self.subTest(code=code):
                client.reset_cache()
                client.set_preloaded_config((url, url + "/init", time.time()), expected_gen=client.config_generation)
                auth = iter(['{"token":"old"}', '{}', '{"token":"new"}'])
                posted = []

                def get(url, headers=None):
                    if "/init?" in url:
                        return next(auth)
                    if url.endswith(".js"):
                        return f'fetch("{path}",{{method:"POST"}})'
                    return '<script src="/_next/static/chunks/_app.js"></script>'

                def post(url, payload, headers=None):
                    posted.append(headers.get("x-auth-token"))
                    if len(posted) == 1:
                        raise urllib.error.HTTPError(url, code, "Rejected", {}, None)
                    return {"data": []}

                with mock.patch.object(client, "_http_get_text", side_effect=get), \
                     mock.patch.object(client, "_http_post_json", side_effect=post):
                    client.query_sync(1, "First")
                    client.query_sync(2, "Second")
                self.assertEqual(posted, ["old", None, "new"])

    def test_hltb_429_transient_cooldown_and_403_coalesced_rediscovery(self):
        import concurrent.futures as _cf
        import time as _time

        # 1. HTTP 429 cooldown is transient and not persisted to SQLite
        err429 = urllib.error.HTTPError("https://howlongtobeat.com/api/search/site", 429, "Too Many", {}, None)
        self.addCleanup(err429.close)
        self.plugin._hltb._config = ("https://howlongtobeat.com/api/search/site", None, _time.time())
        with mock.patch.object(self.plugin._hltb, "_http_post_json", side_effect=err429):
            res = asyncio.run(
                self.plugin.fetch_hltb_batch(
                    [{"appId": 701, "name": "Alpha"}, {"appId": 702, "name": "Beta"}]
                )
            )
        self.assertTrue(res["results"]["701"].get("transient"))
        self.assertTrue(res["results"]["702"].get("transient"))
        self.assertEqual(self.plugin._cache.read_hltb_batch([701, 702]), {})

        # After cooldown elapses, retry succeeds
        self.plugin._hltb._rate_limit_until = 0.0
        with mock.patch.object(
            self.plugin._hltb,
            "_http_post_json",
            return_value={"data": [{"game_name": "Alpha", "comp_main": 36000}]},
        ):
            res2 = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 701, "name": "Alpha"}]))
        self.assertEqual(res2["results"]["701"]["status"], "ok")

        # 2. Four concurrent 403s trigger only ONE homepage rediscovery
        self.plugin._hltb.reset_cache()
        self.plugin._hltb._config = ("https://howlongtobeat.com/api/old", None, _time.time())
        self.plugin._hltb._config_gen = 1
        discovery_calls = {"count": 0}
        init_calls = []
        sync_barrier = threading.Barrier(4)

        def fake_get_text(url, headers=None):
            if url == "https://howlongtobeat.com/":
                discovery_calls["count"] += 1
                _time.sleep(0.05)
                return '<script src="/_next/static/chunks/_app-abc.js"></script>'
            if "/init?" in url:
                init_calls.append(url)
                return '{"token":"new"}'
            return 'fetch("/api/newsearch",{method:"POST"})'

        def fake_post(url, payload, headers=None):
            if url.endswith("/api/old"):
                sync_barrier.wait(timeout=5)
                raise urllib.error.HTTPError(url, 403, "Forbidden", {}, None)
            self.assertEqual(headers["x-auth-token"], "new")
            return {"data": [{"game_name": "Test", "comp_main": 7200}]}

        with mock.patch.object(self.plugin._hltb, "_http_get_text", side_effect=fake_get_text), mock.patch.object(
            self.plugin._hltb, "_http_post_json", side_effect=fake_post
        ):
            with _cf.ThreadPoolExecutor(max_workers=4) as ex:
                futs = [ex.submit(self.plugin._hltb.query_sync, 800 + i, "Test") for i in range(4)]
                results = [f.result() for f in futs]
        self.assertEqual(discovery_calls["count"], 1)
        self.assertEqual(len(init_calls), 1)
        self.assertTrue(all(r["status"] == "ok" for r in results))

    def test_stale_hltb_fallback_preserves_transient_retry_metadata(self):
        cache = self.plugin._cache
        db = cache._db_conn
        cache.write_hltb_batch([
            (801, "Alpha", {"status": "ok", "mainHours": 10}),
            (802, "Beta", {"status": "ok", "mainHours": 20}),
            (803, "Gamma", {"status": "ok", "mainHours": 30}),
        ])
        stale_ts = time.time() - HLTB_CACHE_TTL_SECONDS - 10
        with db:
            db.execute("UPDATE hltb_cache SET fetched_at = ?", (stale_ts,))
        cache.hltb_mem.clear()

        # 1. Transient HTTP 429 exception on stale cached game preserves transient + retryAfter
        err429 = urllib.error.HTTPError("https://howlongtobeat.com/api/search/site", 429, "Too Many", {}, None)
        self.addCleanup(err429.close)
        self.plugin._hltb._config = ("https://howlongtobeat.com/api/search/site", None, time.time())
        with mock.patch.object(self.plugin._hltb, "_http_post_json", side_effect=err429):
            res_429 = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 801, "name": "Alpha"}]))
        entry_801 = res_429["results"]["801"]
        self.assertEqual(entry_801["status"], "ok")
        self.assertEqual(entry_801["mainHours"], 10)
        self.assertTrue(entry_801.get("stale"))
        self.assertTrue(entry_801.get("transient"))
        self.assertGreaterEqual(entry_801.get("retryAfter", 0), 1)

        # 2. Cooldown error dict path on stale cached game also preserves transient + retryAfter
        res_cooldown = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 802, "name": "Beta"}]))
        entry_802 = res_cooldown["results"]["802"]
        self.assertEqual(entry_802["status"], "ok")
        self.assertEqual(entry_802["mainHours"], 20)
        self.assertTrue(entry_802.get("stale"))
        self.assertTrue(entry_802.get("transient"))
        self.assertGreaterEqual(entry_802.get("retryAfter", 0), 1)

        # 3. Permanent HTTP 400 on stale cached game returns stale result WITHOUT transient retry
        self.plugin._hltb._rate_limit_until = 0.0
        err400 = urllib.error.HTTPError("https://howlongtobeat.com/api/search/site", 400, "Bad Request", {}, None)
        self.addCleanup(err400.close)
        with mock.patch.object(self.plugin._hltb, "_http_post_json", side_effect=err400):
            res_400 = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 803, "name": "Gamma"}]))
        entry_803 = res_400["results"]["803"]
        self.assertEqual(entry_803["status"], "ok")
        self.assertEqual(entry_803["mainHours"], 30)
        self.assertTrue(entry_803.get("stale"))
        self.assertFalse(entry_803.get("transient"))
        self.assertNotIn("retryAfter", entry_803)
