import asyncio
import time
import urllib.error
from pathlib import Path
from unittest import mock

from .support import PluginTestCase, main
from py_modules.itad import matches_itad_drm_filter


class ItadTest(PluginTestCase):
    def test_itad_overview_keeps_bundle_count_without_bundle_listings(self):
        data = {"prices": [{"id": "g", "bundled": 3}], "bundles": [{"id": 123, "tiers": [{"games": [{"id": "g"}]}]}]}
        with mock.patch.object(self.plugin, "_http_post_json", return_value=data):
            from py_modules.itad import fetch_itad_overview_sync
            result, error = fetch_itad_overview_sync({42: "g"}, "GB", "test", True,
                cache=self.plugin._cache, io_pool=self.plugin._itad_pool, http_post_json=self.plugin._http_post_json)
            self.assertIsNone(error)
            self.assertEqual(result[42]["bundledCount"], 3)
            self.assertNotIn("bundles", result[42])
        self.assertFalse(hasattr(self.plugin, "get_bundles"))

    def test_itad_key_verification_keeps_key_out_of_url_and_errors(self):
        key = "private-test-value"
        with mock.patch.object(self.plugin, "_http_post_json", return_value={"prices": []}) as post:
            result = asyncio.run(self.plugin.test_itad_key(key))
            self.assertTrue(result["ok"])
            self.assertIn("All-time lows", result["message"])
            self.assertEqual(post.call_args.args[0], "https://api.isthereanydeal.com/games/overview/v2?country=US")
            self.assertEqual(post.call_args.kwargs["headers"], {"ITAD-API-Key": key})
            post.side_effect = ValueError("Invalid header " + key)
            error = asyncio.run(self.plugin.test_itad_key(key))
            self.assertFalse(error["ok"])
            self.assertNotIn(key, error["message"])

    def test_itad_redirect_guard_blocks_foreign_hosts_and_downgrades(self):
        pool = self.plugin._http_pool
        for url in ("https://example.org/", "http://api.isthereanydeal.com/"):
            conn = mock.Mock()
            conn.getresponse.return_value = mock.Mock(status=307, headers={"Location": url}, will_close=True)
            with mock.patch.object(pool, "_borrow", return_value=(conn, False)) as borrow:
                with self.assertRaisesRegex(urllib.error.URLError, "Unexpected ITAD redirect"):
                    pool.post_json("https://api.isthereanydeal.com/deals/v2", {}, {"itad-api-key": "test"})
                borrow.assert_called_once()

    def test_price_history_normalization_cache_and_scope(self):
        gid = "95f24493-7f9e-4398-a173-d15f7866dac5"
        def get(region="GB"):
            return asyncio.run(self.plugin.get_price_history(gid, region))

        def point(when, price):
            return {"shop": {"id": 61, "name": "Steam"}, "timestamp": when,
                    "deal": {"price": {"amountInt": price, "currency": "GBP"}, "cut": 50}}

        raw = [point("2025-03-03T02:00:00+02:00", 1299), {}, None,
               point("invalid", 1), point("2025-02-01T12:00:00Z", 999)]
        with mock.patch.object(self.plugin, "_http_get_json", return_value=raw) as request:
            self.assertIn("error", get())
            asyncio.run(self.plugin.save_settings({"itadApiKey": "test-only", "itadShops": [6]}))
            self.assertIn("error", asyncio.run(self.plugin.get_price_history("bad id")))
            request.assert_not_called()
            result = get()
            self.assertEqual([p["price"] for p in result["changes"]], [999, 1299])
            self.assertEqual(result["changes"][0]["shopId"], 61)
            self.assertEqual(get(), result)
            self.assertEqual(request.call_count, 1)
            url, headers = request.call_args.args
            self.assertIn("/games/history/v2?", url)
            self.assertIn("since=1970", url)
            self.assertIn("country=GB", url)
            self.assertIn("shops=6%2C61", url)
            self.assertNotIn("test-only", url)
            self.assertEqual(headers["ITAD-API-Key"], "test-only")
            get("US")
            asyncio.run(self.plugin.save_settings({"itadShops": [35]}))
            get()
            self.assertEqual(request.call_count, 3)
            asyncio.run(self.plugin.clear_cache())
            get()
            self.assertEqual(request.call_count, 4)

    def test_history_rate_limit_and_error_recovery(self):
        gid = "95f24493-7f9e-4398-a173-d15f7866dac5"
        asyncio.run(self.plugin.save_settings({"itadApiKey": "test-only"}))
        failure = urllib.error.HTTPError("url", 429, "limit", {"Retry-After": "120"}, None)
        self.addCleanup(failure.close)
        with mock.patch.object(self.plugin, "_http_get_json", side_effect=[failure, []]) as request:
            for _ in range(2):
                self.assertIn("limit", asyncio.run(self.plugin.get_price_history(gid))["error"])
            self.assertEqual(request.call_count, 1)
            self.assertGreater(self.plugin._cache.history_retry_at, time.time() + 100)
            self.plugin._cache.history_retry_at = 0
            self.assertEqual(asyncio.run(self.plugin.get_price_history(gid)), {"changes": []})

    def test_no_itad_key_skips_id_resolution_and_price_only_skips_metadata(self):
        with mock.patch.object(self.plugin, "_http_post_json") as post, \
                mock.patch.object(self.plugin, "_http_get_json", return_value={}) as get, \
                mock.patch.object(self.plugin, "_query_hltb_sync") as hltb:
            result = asyncio.run(self.plugin.get_wishlist("", "US", list(range(1, 1001))))
            self.assertEqual(result["totalCount"], 1000)
            self.assertTrue(all(game["itadId"] is None for game in result["items"]))
            get.reset_mock()
            details = asyncio.run(self.plugin.get_game_deals(1, "US", "Test", False))
            self.assertEqual(details["itadUrl"], "https://isthereanydeal.com/steam/app/1/")
            self.assertFalse(details["itadConfigured"])
            post.assert_not_called()
            get.assert_not_called()
            hltb.assert_not_called()

    def test_extract_and_import_itad_key_from_file(self):
        import os

        self.assertEqual(
            main.extract_api_key_from_text("# My key\nITAD_API_KEY=abc123-xyz_987\n"),
            "abc123-xyz_987",
        )
        self.assertEqual(
            main.extract_api_key_from_text('  "plain_key_token_123456"  '),
            "plain_key_token_123456",
        )
        self.assertIsNone(main.extract_api_key_from_text("# only comments\n\n"))

        key_file = os.path.join(self.tmpdir.name, "itad-key.txt")
        with open(key_file, "w", encoding="utf-8") as handle:
            handle.write("ITAD_API_KEY=test-file-key-999\n")

        with mock.patch.object(
            self.plugin,
            "test_itad_key",
            return_value={"ok": True, "message": "ITAD API key verified!"},
        ):
            res = asyncio.run(self.plugin.import_itad_key_from_file(key_file))
        self.assertTrue(res["ok"])
        self.assertTrue(res["keySaved"])
        settings = asyncio.run(self.plugin.get_settings())
        self.assertEqual(settings["itadApiKey"], "test-file-key-999")

    def test_rejected_imports_leave_the_previous_key_in_place(self):
        asyncio.run(self.plugin.save_settings({"itadApiKey": "previous-key"}))
        target = Path(self.tmpdir.name) / "invalid.txt"
        target.write_text("invalid-replacement", encoding="utf-8")
        with mock.patch.object(self.plugin, "_http_post_json", return_value={}):
            result = asyncio.run(self.plugin.import_itad_key_from_file(str(target)))
            self.assertFalse(result["ok"])
            self.assertFalse(result["keySaved"])
            self.assertNotIn("invalid-replacement", result["message"])
            self.assertEqual(asyncio.run(self.plugin.get_settings())["itadApiKey"], "previous-key")

    def test_lan_key_setup_server_lifecycle(self):
        import urllib.parse
        import urllib.request

        try:
            started = asyncio.run(self.plugin.start_key_setup_server(bind_host="127.0.0.1"))
            self.assertTrue(started["ok"])
            self.assertTrue(started["running"])
            self.assertIsNotNone(started["url"])

            body = urllib.parse.urlencode({"apiKey": "lan-qr-key-456"}).encode("utf-8")
            req = urllib.request.Request(started["url"], data=body, method="POST")
            asyncio.run(self.plugin.save_settings({"itadApiKey": "previous-key"}))
            with mock.patch.object(self.plugin, "_http_post_json", return_value={}):
                with self.assertRaises(urllib.error.HTTPError) as error:
                    urllib.request.urlopen(req, timeout=5)
                self.assertEqual(error.exception.code, 400)
                error.exception.close()
            self.assertFalse(asyncio.run(self.plugin.get_key_setup_status())["saved"])
            self.assertEqual(asyncio.run(self.plugin.get_settings())["itadApiKey"], "previous-key")
            with mock.patch.object(self.plugin, "_http_post_json", return_value={"prices": []}), \
                    urllib.request.urlopen(req, timeout=5) as resp:
                html = resp.read().decode("utf-8")
                self.assertIn("Saved!", html)

            status = asyncio.run(self.plugin.get_key_setup_status())
            self.assertTrue(status["saved"])
            settings = asyncio.run(self.plugin.get_settings())
            self.assertEqual(settings["itadApiKey"], "lan-qr-key-456")
        finally:
            asyncio.run(self.plugin.stop_key_setup_server())

    def test_itad_shops_and_drm_filter(self):
        cleaned = main.validate_settings(
            {
                "itadShops": [36, 61, "6", -1, 99999, 61],
                "itadDrmFilter": "steam",
                "newDealsFilter": "any",
                "newDealsNotify": "all_time_low",
            }
        )
        self.assertEqual(cleaned["itadShops"], [6, 36, 61])
        self.assertEqual(cleaned["itadDrmFilter"], "steam")
        self.assertEqual(cleaned["newDealsFilter"], "any")
        self.assertEqual(cleaned["newDealsNotify"], "all_time_low")

        invalid = main.validate_settings(
            {
                "itadShops": "bad",
                "itadDrmFilter": "epic",
                "newDealsFilter": "bogus",
                "newDealsNotify": "invalid",
            }
        )
        self.assertEqual(invalid["itadShops"], [])
        self.assertEqual(invalid["itadDrmFilter"], "all")
        self.assertEqual(invalid["newDealsFilter"], "near_low")
        self.assertEqual(invalid["newDealsNotify"], "off")

        steam_key_offer = {"shopId": 6, "shopName": "Fanatical", "drm": ["Steam"]}
        epic_key_offer = {"shopId": 6, "shopName": "Fanatical", "drm": ["Epic Games"]}
        gog_offer = {"shopId": 35, "shopName": "GOG", "drm": ["DRM-Free"]}
        self.assertTrue(matches_itad_drm_filter(steam_key_offer, "steam"))
        self.assertFalse(matches_itad_drm_filter(epic_key_offer, "steam"))
        self.assertFalse(matches_itad_drm_filter(gog_offer, "steam"))
        self.assertTrue(matches_itad_drm_filter(gog_offer, "steam_gog"))

        asyncio.run(
            self.plugin.save_settings(
                {"itadApiKey": "shop-key", "itadShops": [61, 6], "itadDrmFilter": "steam"}
            )
        )
        requested_urls = []

        def fake_post(url, _payload, headers=None):
            requested_urls.append(url)
            if "/lookup/id/shop/61/v1" in url:
                self.assertIsNone(headers)
                return {"app/504230": "gid-celeste"}
            self.assertEqual(headers, {"ITAD-API-Key": "shop-key"})
            self.assertNotIn("key=", url)
            return [
                {
                    "id": "gid-celeste",
                    "deals": [
                        {
                            "shop": {"id": 6, "name": "Fanatical"},
                            "price": {"amountInt": 399, "currency": "USD"},
                            "regular": {"amountInt": 1999, "currency": "USD"},
                            "cut": 80,
                            "drm": [{"name": "Epic Games"}],
                        },
                        {
                            "shop": {"id": 61, "name": "Steam"},
                            "price": {"amountInt": 499, "currency": "USD"},
                            "regular": {"amountInt": 1999, "currency": "USD"},
                            "cut": 75,
                            "drm": [{"name": "Steam"}],
                        },
                    ],
                }
            ]

        with mock.patch.object(self.plugin, "_http_post_json", side_effect=fake_post):
            deals = asyncio.run(self.plugin.get_game_deals(504230, "US", "", False))
        self.assertTrue(any("shops=6%2C61" in u for u in requested_urls))
        self.assertEqual(len(deals["deals"]), 1)
        self.assertEqual(deals["deals"][0]["shopName"], "Steam")

        with mock.patch.object(
            self.plugin,
            "_http_get_json",
            return_value=[{"id": 99, "title": "Alpha Shop"}, {"id": 61, "title": "Steam"}],
        ):
            shops = asyncio.run(self.plugin.get_itad_shops("US"))
        self.assertEqual([s["id"] for s in shops], [61, 99])

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=RuntimeError("offline")):
            fallback_shops = asyncio.run(self.plugin.get_itad_shops("DE"))
        self.assertGreaterEqual(len(fallback_shops), 6)
        self.assertEqual(fallback_shops[0]["id"], 61)

    def test_key_setup_server_strong_token_and_auto_shutdown_timer(self):
        import time as _time
        import urllib.parse
        import urllib.request

        try:
            started = asyncio.run(
                self.plugin.start_key_setup_server(bind_host="127.0.0.1", ttl_seconds=0.25)
            )
            self.assertTrue(started["ok"])
            self.assertTrue(started["running"])
            parsed = urllib.parse.urlparse(started["url"])
            token = parsed.path.lstrip("/")
            # secrets.token_urlsafe(16) produces 22 URL-safe base64 characters (~128 bits entropy)
            self.assertGreaterEqual(len(token), 20)

            # Wrong token path is rejected with 404
            bad_url = f"http://{parsed.netloc}/wrong-token"
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(bad_url, timeout=5)
            self.assertEqual(ctx.exception.code, 404)
            ctx.exception.close()

            # Wait past TTL without polling; threading.Timer must auto-shutdown the server
            _time.sleep(0.45)
            self.assertIsNone(self.plugin._key_server._server)
            status = asyncio.run(self.plugin.get_key_setup_status())
            self.assertFalse(status["running"])
        finally:
            asyncio.run(self.plugin.stop_key_setup_server())

    def test_bounded_key_file_read_and_nonblocking_settings_save(self):
        import threading as _threading

        big_file = str(Path(self.tmpdir.name) / "large-key.txt")
        with open(big_file, "wb") as fh:
            fh.write(b"ITAD_API_KEY=bounded-key-123\n" + b"X" * 10000)

        read_sizes = []
        orig_open = Path.open

        def tracked_open(p, *args, **kwargs):
            handle = orig_open(p, *args, **kwargs)
            if str(p) == big_file:
                orig_read = handle.read

                def bounded_read(n=-1):
                    read_sizes.append(n)
                    return orig_read(n)

                handle.read = bounded_read
            return handle

        with mock.patch.object(Path, "open", tracked_open), mock.patch.object(
            self.plugin, "test_itad_key", return_value={"ok": True, "message": "ok"}
        ):
            res = asyncio.run(self.plugin.import_itad_key_from_file(big_file))
        self.assertTrue(res["ok"])
        self.assertEqual(read_sizes, [4096])

        # Verify save_settings executes disk write off the event-loop thread
        caller_thread = _threading.current_thread()
        disk_threads = []
        orig_save = self.plugin._save_settings_to_disk

        def spy_save(settings_dict):
            disk_threads.append(_threading.current_thread())
            return orig_save(settings_dict)

        with mock.patch.object(self.plugin, "_save_settings_to_disk", side_effect=spy_save):
            saved = asyncio.run(self.plugin.save_settings({"country": "NZ"}))
        self.assertEqual(saved["country"], "NZ")
        self.assertEqual(len(disk_threads), 1)
        self.assertIsNot(disk_threads[0], caller_thread)
