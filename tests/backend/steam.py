import asyncio
import io
import json
import urllib.error
from pathlib import Path
from unittest import mock

from .support import PluginTestCase, main


class SteamTest(PluginTestCase):
    def test_store_search_and_steam_options(self):
        def get(url):
            if "storesearch" in url:
                self.assertIn("term=A+%26+B", url)
                return {"items": [{"type": "app", "id": 42, "name": "Game"}, {"type": "bundle", "id": 45}]}
            return {"response": {"store_items": [{"appid": 42, "name": "Game",
                "categories": {"supported_player_categoryids": [9, 38]},
                "related_items": {"demo_appid": [123]}, "purchase_options": [
                    {"bundleid": 12, "purchase_option_name": "Complete", "formatted_final_price": "$4.99"}]}]}}
        with mock.patch.object(self.plugin, "_http_get_json", side_effect=get):
            self.assertEqual(asyncio.run(self.plugin.search_store("A & B", "GB", True)), ["Game"])
            game, = asyncio.run(self.plugin.search_store("A & B", "GB"))
            self.assertTrue(game["hasDemo"])
            self.assertEqual(game["categories"], [9, 38])
            self.assertFalse(game["steamOptions"][0]["set"])
            self.assertEqual(game["steamOptions"][0]["id"], 12)

    def test_invalid_profile_source_rejected_before_lookup(self):
        with mock.patch.object(self.plugin._store_pool, "run") as worker:
            for source in ("unexpected", None, []):
                with self.assertRaisesRegex(ValueError, "Unknown profile source"):
                    asyncio.run(self.plugin.get_game_profile(42, "GB", source))
            worker.assert_not_called()
        self.assertFalse(self.plugin._profile_cache)

    def test_wishlist_fetch_caching_and_itad_integration(self):
        asyncio.run(self.plugin.save_settings({"itadApiKey": "valid-key"}))
        calls = {"store": 0, "itad_lookup": 0, "itad_overview": 0}

        def fake_get_json(url, headers=None):
            if "IWishlistService/GetWishlist" in url:
                return {
                    "response": {
                        "items": [
                            {"appid": 1145360, "priority": 1, "date_added": 1700000000},
                        ]
                    }
                }
            if "IStoreBrowseService/GetItems" in url:
                calls["store"] += 1
                return {
                    "response": {
                        "store_items": [
                            {
                                "appid": 1145360,
                                "name": "Hades",
                                "best_purchase_option": {
                                    "final_price_in_cents": 999,
                                    "original_price_in_cents": 2499,
                                    "formatted_final_price": "$9.99",
                                    "formatted_original_price": "$24.99",
                                    "discount_pct": 60,
                                },
                                "platforms": {"steam_deck_compat_category": 3},
                                "reviews": {
                                    "summary_filtered": {
                                        "review_count": 250000,
                                        "percent_positive": 98,
                                    }
                                },
                            }
                        ]
                    }
                }
            raise AssertionError(f"Unexpected GET URL: {url}")

        def fake_post_json(url, body, headers=None):
            if "/lookup/id/shop/61/v1" in url:
                calls["itad_lookup"] += 1
                return {"app/1145360": "gid-hades"}
            if "/games/overview/v2" in url:
                self.assertEqual(headers, {"ITAD-API-Key": "valid-key"})
                self.assertNotIn("key=", url)
                calls["itad_overview"] += 1
                return {
                    "prices": [
                        {
                            "id": "gid-hades",
                            "bundled": 0,
                            "urls": {"game": "https://isthereanydeal.com/game/hades/"},
                            "current": {
                                "shop": {"id": 61, "name": "Steam"},
                                "price": {"amountInt": 999, "currency": "USD"},
                                "regular": {"amountInt": 2499, "currency": "USD"},
                                "cut": 60,
                            },
                            "lowest": {
                                "shop": {"id": 61, "name": "Steam"},
                                "price": {"amountInt": 999, "currency": "USD"},
                                "regular": {"amountInt": 2499, "currency": "USD"},
                                "cut": 60,
                            },
                        }
                    ]
                }
            raise AssertionError(f"Unexpected POST URL: {url}")

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get_json), \
             mock.patch.object(self.plugin, "_http_post_json", side_effect=fake_post_json):
            res1 = asyncio.run(
                self.plugin.get_wishlist("76561198000000001", "US", [], False)
            )
            self.assertEqual(res1["status"], "ok")
            self.assertEqual(res1["totalCount"], 1)
            self.assertEqual(res1["items"][0]["name"], "Hades")
            self.assertEqual(res1["items"][0]["itad"]["lowest"]["priceCents"], 999)
            self.assertEqual(calls, {"store": 1, "itad_lookup": 1, "itad_overview": 1})

            # Second call uses SQLite caches for store, itad_id, and itad_overview
            res2 = asyncio.run(
                self.plugin.get_wishlist("76561198000000001", "US", [], False)
            )
            self.assertEqual(res2["totalCount"], 1)
            self.assertEqual(calls, {"store": 1, "itad_lookup": 1, "itad_overview": 1})

    def test_private_wishlist_fallback_from_client_ids_and_invalid_itad_key(self):
        asyncio.run(self.plugin.save_settings({"itadApiKey": "bad-key"}))

        def fake_get_json(url, headers=None):
            if "IWishlistService/GetWishlist" in url:
                return {"response": {}}  # Private profile returns empty
            if "IStoreBrowseService/GetItems" in url:
                return {
                    "response": {
                        "store_items": [
                            {"appid": 413150, "name": "Stardew Valley"}
                        ]
                    }
                }
            return {}

        def fake_post_json(url, body, headers=None):
            if "/lookup/id/shop/61/v1" in url:
                return {"app/413150": "gid-stardew"}
            if "/games/overview/v2" in url:
                raise urllib.error.HTTPError(url, 401, "Unauthorized", {}, io.BytesIO(b""))
            return {}

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get_json), \
             mock.patch.object(self.plugin, "_http_post_json", side_effect=fake_post_json):
            res = asyncio.run(
                self.plugin.get_wishlist("76561198000000001", "US", [413150], False)
            )
            self.assertEqual(res["status"], "ok")
            self.assertEqual(res["source"], "client_store")
            self.assertEqual(res["items"][0]["name"], "Stardew Valley")
            self.assertIn("Invalid IsThereAnyDeal API key", res["itadError"])

    def test_persisted_steam_tags_regional_currency_and_heroic_mtime_cache(self):
        from py_modules import heroic as _heroic
        from py_modules import steam as _steam

        # 1. Steam currency resolves NZ -> NZD in store items and alert prices
        item = _steam.parse_store_browse_item(
            {"appid": 123, "name": "Kiwi Game", "best_purchase_option": {"final_price_in_cents": "2999"}},
            "NZ",
        )
        self.assertEqual(item["currency"], "NZD")

        # 2. Tag dictionary persists in kv_cache across CacheStore restarts
        tag_calls = {"n": 0}

        def fake_tag_get(url):
            tag_calls["n"] += 1
            return {"response": {"tags": [{"tagid": 19, "name": "Action"}]}}

        names1 = _steam.resolve_tag_names(self.plugin._cache, fake_tag_get)
        self.assertEqual(names1, {19: "Action"})
        self.assertEqual(tag_calls["n"], 1)

        cache2 = main.CacheStore(self.plugin.db_path)
        cache2.init_db()
        try:
            names2 = _steam.resolve_tag_names(cache2, fake_tag_get)
            self.assertEqual(names2, {19: "Action"})
            self.assertEqual(tag_calls["n"], 1)  # restored from SQLite kv_cache, 0 HTTP calls
        finally:
            cache2.close()

        # 3. Heroic library mtime cache skips redundant JSON parses until file changes
        _heroic.clear_library_cache()
        store_dir = Path(self.tmpdir.name) / ".config/heroic/store_cache"
        store_dir.mkdir(parents=True, exist_ok=True)
        epic_file = store_dir / "legendary_library.json"
        epic_file.write_text('{"library":[{"title":"Hades"}]}', encoding="utf-8")

        orig_loads = _heroic.json.loads
        load_count = {"n": 0}

        def spy_loads(raw):
            load_count["n"] += 1
            return orig_loads(raw)

        with mock.patch.object(_heroic.json, "loads", side_effect=spy_loads):
            first = _heroic.read_libraries(self.tmpdir.name)
            second = _heroic.read_libraries(self.tmpdir.name)
            self.assertEqual(first["Epic"]["titles"], ["Hades"])
            self.assertEqual(second["Epic"]["titles"], ["Hades"])
            self.assertEqual(load_count["n"], 1)

            epic_file.write_text('{"library":[{"title":"Hades"},{"title":"Celeste"}]}', encoding="utf-8")
            third = _heroic.read_libraries(self.tmpdir.name)
            self.assertEqual(third["Epic"]["titles"], ["Celeste", "Hades"])
            self.assertEqual(load_count["n"], 2)

    def test_store_browse_omits_invalid_flags_splits_errors_and_keeps_cached_names(self):
        seen_urls = []

        def fake_split_get(url):
            seen_urls.append(url)
            if "IStoreBrowseService/GetItems" in url:
                payload = json.loads(urllib.parse.unquote(url.split("input_json=", 1)[1]))
                dr = payload["data_request"]
                self.assertNotIn("include_categories", dr)
                self.assertNotIn("include_related_items", dr)
                self.assertNotIn("include_all_purchase_options", dr)
                ids = [entry["appid"] for entry in payload["ids"]]
                if len(ids) > 1:
                    error = urllib.error.HTTPError(url, 500, "Server Error", {}, None)
                    self.addCleanup(error.close)
                    raise error
                return {
                    "response": {
                        "store_items": [
                            {"appid": ids[0], "name": f"Game {ids[0]}", "visible": True}
                        ]
                    }
                }
            return {"response": {"tags": []}}

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_split_get):
            resolved = self.plugin._resolve_store_for_ids_sync([101, 102], "US", True)
        self.assertEqual(resolved[101]["name"], "Game 101")
        self.assertEqual(resolved[102]["name"], "Game 102")

        # On a subsequent failed force_refresh, preserve cached store entries instead of App <id>
        with mock.patch.object(self.plugin, "_http_get_json", side_effect=OSError("offline")):
            fallback = self.plugin._resolve_store_for_ids_sync([101, 102], "US", True)
        self.assertEqual(fallback[101]["name"], "Game 101")
        self.assertEqual(fallback[102]["name"], "Game 102")

        # Single-app profile "options" requests include_all_purchase_options
        options_urls = []

        def fake_options_get(url):
            options_urls.append(url)
            payload = json.loads(urllib.parse.unquote(url.split("input_json=", 1)[1]))
            self.assertTrue(payload["data_request"].get("include_all_purchase_options"))
            return {
                "response": {
                    "store_items": [
                        {
                            "appid": 101,
                            "name": "Game 101",
                            "purchase_options": [
                                {
                                    "bundleid": 99,
                                    "purchase_option_name": "Complete Pack",
                                    "formatted_final_price": "$19.99",
                                }
                            ],
                        }
                    ]
                }
            }

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_options_get):
            opts = asyncio.run(self.plugin.get_game_profile(101, "US", "options"))
        self.assertEqual(len(options_urls), 1)
        self.assertEqual(opts["steamOptions"][0]["id"], 99)
