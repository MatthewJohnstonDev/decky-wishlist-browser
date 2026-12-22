import asyncio
import time
import urllib.error
from unittest import mock

from .support import PluginTestCase
from py_modules.itad import (
    build_itad_hot_deals_request,
    extract_steam_app_id_from_shop_ids,
    extract_steam_app_ids_from_shop_ids,
)


class DiscoveryTest(PluginTestCase):
    def test_discovery_sources_limit_and_projection(self):
        stores = {1: {"name": "Factory", "tags": ["Automation"], "price": 20},
                  2: {"name": "Missing tags", "tags": []}}
        with mock.patch.object(self.plugin, "_resolve_store_for_ids_sync", return_value=stores) as fetch:
            for bad in ([0], [True], list(range(1, 42))):
                with self.assertRaises(ValueError):
                    asyncio.run(self.plugin.get_discovery_sources(bad))
            result = asyncio.run(self.plugin.get_discovery_sources([1, 2, 1, 3], "gb"))
            fetch.assert_called_once_with([1, 2, 3], "GB", False)
            self.assertEqual(result, [{"appId": 1, "name": "Factory", "tags": ["Automation"]}])

    def test_discover_resolves_ranked_steam_tag_ids_once_across_batches(self):
        def fetch(url):
            if "GetTagList" in url:
                return {"response": {"tags": [{"tagid": 8, "name": "Base Building"},
                                                {"tagid": 9, "name": "Automation"}]}}
            return {"response": {"store_items": [{"appid": 42, "name": "Example",
                    "tags": [{"tagid": 9}, {"tagid": 8}, {"tagid": 7}]}]}}
        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fetch) as http:
            for force in (True, False, True):
                game = self.plugin._resolve_store_for_ids_sync([42], "GB", force)[42]
                self.assertEqual(game["tags"], ["Automation", "Base Building"])
            self.assertEqual(sum("GetTagList" in c.args[0] for c in http.call_args_list), 1)

    def test_steam_charts_without_key(self):
        ranks = [
            {"appid": 1, "rank": 1, "last_week_rank": 3, "concurrent_in_game": 1000},
            {"appid": 2, "rank": 2, "last_week_rank": 105, "concurrent_in_game": 800},
            {"appid": 3, "rank": 3, "last_week_rank": 0, "concurrent_in_game": 600},
            {"appid": 4, "rank": 4, "last_week_rank": 2, "concurrent_in_game": 400},
            {"appid": 5, "rank": 5, "last_week_rank": 7, "concurrent_in_game": 200},
            {"appid": 6, "rank": 6, "last_week_rank": 9, "concurrent_in_game": 100},
        ]
        stores = {i: {"appId": i, "name": f"Game {i}", "priceCents": 1599,
                      "discountPct": 0, "isDlc": i == 5} for i in range(1, 7)}
        def load(mode, excluded=None, force=False):
            return asyncio.run(self.plugin.get_hot_deals("GB", excluded or [], mode, 0, 100, force))
        with mock.patch.object(self.plugin, "_http_get_json", return_value={"response": {"ranks": ranks}}) as get, \
                mock.patch.object(self.plugin, "_resolve_store_for_ids_sync", return_value=stores), \
                mock.patch.object(self.plugin._cache, "read_ignored_app_ids", return_value=[6]):
            rising = load("trending")
            self.assertEqual(rising["status"], "ok")
            self.assertFalse(rising["itadConfigured"])
            self.assertEqual([g["appId"] for g in rising["items"]], [2, 1])
            self.assertEqual(rising["items"][0]["rankGain"], 103)
            self.assertIn("GetMostPlayedGames", get.call_args.args[0])
            popular = load("steam_popular", [4])
            self.assertIn("GetGamesByConcurrentPlayers", get.call_args.args[0])
            self.assertEqual([g["playersNow"] for g in popular["items"]], [1000, 800, 600])
            self.assertFalse(popular["hasMore"])
            self.assertEqual([g["appId"] for g in load("trending", [2])["items"]], [1])
            self.assertEqual(get.call_count, 2)
            get.return_value = {"response": {"ranks": [{"appid": 1, "rank": 1}]}}
            self.assertEqual(load("trending", force=True)["status"], "error")
            get.side_effect = TimeoutError()
            self.assertEqual(load("steam_popular", force=True)["status"], "error")

    def test_hot_deals_helpers_and_exclusion_flow(self):
        self.assertEqual(
            extract_steam_app_id_from_shop_ids(["sub/123", "app/1145360", "bundle/5"]),
            1145360,
        )
        self.assertIsNone(extract_steam_app_id_from_shop_ids(["bundle/27508"]))

        hot_req = build_itad_hot_deals_request(
            country="gb", offset=0, limit=50, sort_mode="hot", shops=[61, 6], drm_filter="steam"
        )
        self.assertEqual(hot_req["country"], "GB")
        self.assertEqual(hot_req["sort"], "-hot")
        self.assertEqual(hot_req["shops"], [6, 61])
        self.assertEqual(hot_req["filter"], {"type": [1], "drm": [61]})

        pop_req = build_itad_hot_deals_request(sort_mode="popular")
        self.assertEqual(pop_req["sort"], "rank")

        wait_req = build_itad_hot_deals_request(sort_mode="waitlisted")
        self.assertEqual(wait_req["sort"], "-waitlisted")

        cut_req = build_itad_hot_deals_request(sort_mode="cut", drm_filter="steam_gog")
        self.assertEqual(cut_req["sort"], "-cut")
        self.assertEqual(cut_req["filter"], {"type": [1], "drm": [61, 1000]})

        no_key_res = asyncio.run(self.plugin.get_hot_deals("US", [100], "hot", 0, 50, False))
        self.assertEqual(no_key_res["status"], "no_itad_key")
        self.assertEqual(no_key_res["items"], [])

        asyncio.run(self.plugin.save_settings({"itadApiKey": "valid-key"}))
        deals_calls = {"count": 0}

        def fake_post(url, payload, headers=None):
            if "/deals/v2" in url:
                self.assertEqual(headers, {"ITAD-API-Key": "valid-key"})
                self.assertEqual(url, "https://api.isthereanydeal.com/deals/v2")
                deals_calls["count"] += 1
                return {
                    "nextOffset": 3,
                    "hasMore": True,
                    "list": [
                        {
                            "id": "gid-owned",
                            "slug": "owned-game",
                            "title": "Owned Game",
                            "type": "game",
                            "deal": {
                                "shop": {"id": 6, "name": "Fanatical"},
                                "price": {"amount": 4.99, "amountInt": 499, "currency": "USD"},
                                "regular": {"amount": 19.99, "amountInt": 1999, "currency": "USD"},
                                "cut": 75,
                                "flag": "H",
                                "drm": [{"name": "Steam"}],
                                "url": "https://itad.example/owned",
                            },
                        },
                        {
                            "id": "gid-itad-dlc",
                            "slug": "some-dlc-pack",
                            "title": "Some DLC Pack",
                            "type": "dlc",
                            "deal": {
                                "shop": {"id": 61, "name": "Steam"},
                                "price": {"amount": 2.99, "amountInt": 299, "currency": "USD"},
                                "regular": {"amount": 9.99, "amountInt": 999, "currency": "USD"},
                                "cut": 70,
                                "drm": [{"name": "Steam"}],
                                "url": "https://itad.example/itad-dlc",
                            },
                        },
                        {
                            "id": "gid-steam-dlc",
                            "slug": "misclassified-dlc",
                            "title": "Misclassified DLC",
                            "type": "game",
                            "deal": {
                                "shop": {"id": 61, "name": "Steam"},
                                "price": {"amount": 3.99, "amountInt": 399, "currency": "USD"},
                                "regular": {"amount": 9.99, "amountInt": 999, "currency": "USD"},
                                "cut": 60,
                                "drm": [{"name": "Steam"}],
                                "url": "https://itad.example/steam-dlc",
                            },
                        },
                        {
                            "id": "gid-fresh",
                            "slug": "fresh-hit",
                            "title": "Fresh Hit",
                            "type": "game",
                            "assets": {"banner600": "https://assets.example/fresh.jpg"},
                            "deal": {
                                "shop": {"id": 6, "name": "Fanatical"},
                                "price": {"amount": 9.99, "amountInt": 999, "currency": "USD"},
                                "regular": {"amount": 29.99, "amountInt": 2999, "currency": "USD"},
                                "cut": 67,
                                "historyLow": {"amount": 9.99, "amountInt": 999, "currency": "USD"},
                                "flag": "H",
                                "drm": [{"name": "Steam"}],
                                "url": "https://itad.example/fresh",
                            },
                        },
                    ],
                }
            if "/lookup/shop/61/id/v1" in url:
                return {
                    "gid-owned": ["app/1001"],
                    "gid-itad-dlc": ["app/3003"],
                    "gid-steam-dlc": ["app/4004"],
                    "gid-fresh": ["sub/999", "app/2002"],
                }
            raise AssertionError(f"Unexpected POST URL: {url}")

        def fake_get(url, headers=None):
            if "IStoreBrowseService/GetItems" in url:
                return {
                    "response": {
                        "store_items": [
                            {
                                "appid": 4004,
                                "name": "Misclassified DLC",
                                "type": 4,
                            },
                            {
                                "appid": 2002,
                                "name": "Fresh Hit",
                                "type": 0,
                                "best_purchase_option": {
                                    "final_price_in_cents": 1499,
                                    "original_price_in_cents": 2999,
                                    "formatted_final_price": "$14.99",
                                    "formatted_original_price": "$29.99",
                                    "discount_pct": 50,
                                },
                                "platforms": {"steam_deck_compat_category": 3},
                                "reviews": {
                                    "summary_filtered": {
                                        "review_count": 4200,
                                        "percent_positive": 94,
                                    }
                                },
                            }
                        ]
                    }
                }
            raise AssertionError(f"Unexpected GET URL: {url}")

        with (
            mock.patch.object(self.plugin, "_http_post_json", side_effect=fake_post),
            mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get),
        ):
            res = asyncio.run(self.plugin.get_hot_deals("US", [1001], "hot", 0, 50, False))
            self.assertEqual(res["status"], "ok")
            self.assertEqual(res["excludedCount"], 1)
            self.assertEqual(res["nextOffset"], 3)
            self.assertTrue(res["hasMore"])
            self.assertEqual(len(res["items"]), 1)
            item = res["items"][0]
            self.assertEqual(item["appId"], 2002)
            self.assertEqual(item["deckCategory"], 3)
            self.assertEqual(item["itad"]["current"]["shopName"], "Fanatical")
            self.assertEqual(item["itad"]["current"]["priceCents"], 999)
            self.assertEqual(item["itad"]["lowest"]["priceCents"], 999)

            # Second call with same parameters uses in-memory cache
            res2 = asyncio.run(self.plugin.get_hot_deals("US", [1001], "hot", 0, 50, False))
            self.assertEqual(len(res2["items"]), 1)
            self.assertEqual(deals_calls["count"], 1)

            # Locally ignored app is persisted across clear_cache and excluded by get_hot_deals
            ign = asyncio.run(self.plugin.ignore_app(2002, "owned_elsewhere"))
            self.assertTrue(ign["ok"])
            self.assertEqual(ign["reason"], "owned_elsewhere")
            self.assertEqual(asyncio.run(self.plugin.get_ignored_apps()), [2002])
            asyncio.run(self.plugin.clear_cache())
            self.assertEqual(asyncio.run(self.plugin.get_ignored_apps()), [2002])

            res3 = asyncio.run(self.plugin.get_hot_deals("US", [1001], "hot", 0, 50, False))
            self.assertEqual(res3["items"], [])
            self.assertEqual(res3["excludedCount"], 2)

            unign = asyncio.run(self.plugin.unignore_app(2002))
            self.assertTrue(unign["ok"])
            self.assertEqual(asyncio.run(self.plugin.get_ignored_apps()), [])

    def test_discover_prefers_visible_regional_appid_and_never_shows_stub_app_name(self):
        asyncio.run(self.plugin.save_settings({"itadApiKey": "valid-key"}))
        self.assertEqual(
            extract_steam_app_ids_from_shop_ids(["sub/1", "app/217490", "app/49520", "app/217490"]),
            [217490, 49520],
        )

        def fake_post(url, _payload, headers=None):
            if "/deals/v2" in url:
                return {
                    "nextOffset": 3,
                    "hasMore": False,
                    "list": [
                        {
                            "id": "gid-bl2",
                            "slug": "borderlands-2",
                            "title": "Borderlands 2",
                            "type": "game",
                            "assets": {"banner600": "https://assets.example/bl2.jpg"},
                            "deal": {
                                "shop": {"id": 61, "name": "Steam"},
                                "price": {"amount": 4.99, "amountInt": 499, "currency": "USD"},
                                "regular": {"amount": 19.99, "amountInt": 1999, "currency": "USD"},
                                "cut": 75,
                                "drm": [{"name": "Steam"}],
                                "url": "https://itad.example/bl2",
                            },
                        },
                        {
                            "id": "gid-stub-only",
                            "slug": "delisted-gem",
                            "title": "Delisted Gem",
                            "type": "game",
                            "assets": {"banner600": "https://assets.example/gem.jpg"},
                            "deal": {
                                "shop": {"id": 6, "name": "Fanatical"},
                                "price": {"amount": 2.99, "amountInt": 299, "currency": "USD"},
                                "regular": {"amount": 14.99, "amountInt": 1499, "currency": "USD"},
                                "cut": 80,
                                "drm": [{"name": "Steam"}],
                                "url": "https://itad.example/gem",
                            },
                        },
                    ],
                }
            if "/lookup/shop/61/id/v1" in url:
                return {
                    "gid-bl2": ["app/217490", "app/49520"],
                    "gid-stub-only": ["app/99999"],
                }
            raise AssertionError(f"Unexpected POST URL: {url}")

        def fake_get(url, headers=None):
            if "IStoreBrowseService/GetItems" in url:
                return {
                    "response": {
                        "store_items": [
                            {"appid": 217490, "visible": False},
                            {
                                "appid": 49520,
                                "name": "Borderlands 2",
                                "type": 0,
                                "visible": True,
                                "best_purchase_option": {
                                    "final_price_in_cents": 499,
                                    "original_price_in_cents": 1999,
                                    "formatted_final_price": "$4.99",
                                    "formatted_original_price": "$19.99",
                                    "discount_pct": 75,
                                },
                                "reviews": {
                                    "summary_filtered": {
                                        "review_count": 200000,
                                        "percent_positive": 95,
                                    }
                                },
                            },
                            {"appid": 99999, "visible": False},
                        ]
                    }
                }
            raise AssertionError(f"Unexpected GET URL: {url}")

        with (
            mock.patch.object(self.plugin, "_http_post_json", side_effect=fake_post),
            mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get),
        ):
            res = asyncio.run(self.plugin.get_hot_deals("US", [], "hot", 0, 50, False))
            self.assertEqual(res["status"], "ok")
            by_id = {item["appId"]: item for item in res["items"]}
            self.assertIn(49520, by_id)
            self.assertNotIn(217490, by_id)
            self.assertEqual(by_id[49520]["name"], "Borderlands 2")
            self.assertEqual(by_id[49520]["reviewCount"], 200000)

            # Stub-only app falls back to ITAD title & banner instead of 'App 99999'
            self.assertIn(99999, by_id)
            self.assertEqual(by_id[99999]["name"], "Delisted Gem")
            self.assertEqual(by_id[99999]["headerImage"], "https://assets.example/gem.jpg")

            # Owning worldwide app 49520 also excludes the ITAD game (no regional 217490 leak)
            res_owned = asyncio.run(self.plugin.get_hot_deals("US", [49520], "hot", 0, 50, False))
            self.assertEqual([item["appId"] for item in res_owned["items"]], [99999])
            self.assertEqual(res_owned["excludedCount"], 1)

    def test_discover_fallback_preserves_source_currency_and_hltb_auth_429_is_transient(self):
        # 1. Discover fallback preserves source offer currency when Steam metadata is unavailable
        self.plugin._settings["itadApiKey"] = "test-key"
        self.plugin._settings["country"] = "NZ"

        def fake_get(url, headers=None):
            if "IStoreBrowseService/GetItems" in url:
                return {"response": {"store_items": []}}
            raise AssertionError(f"Unexpected GET URL: {url}")

        def fake_post(url, payload, headers=None):
            if "/deals/v2" in url:
                return {
                    "hasMore": False,
                    "nextOffset": 1,
                    "list": [
                        {
                            "id": "itad-nz-usd",
                            "slug": "usd-offer",
                            "title": "USD Fallback Game",
                            "type": "game",
                            "assets": {"banner400": "https://img.example/banner.jpg"},
                            "deal": {
                                "shop": {"id": 61, "name": "Steam"},
                                "price": {"amount": 9.99, "amountInt": 999, "currency": "USD"},
                                "regular": {"amount": 19.99, "amountInt": 1999, "currency": "USD"},
                                "cut": 50,
                                "drm": [{"name": "Steam"}],
                                "url": "https://store.steampowered.com/app/777001",
                            },
                        }
                    ],
                }
            if "/lookup/shop/61/id/v1" in url:
                return {"itad-nz-usd": ["app/777001"]}
            raise AssertionError(f"Unexpected POST URL: {url}")

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get), \
             mock.patch.object(self.plugin, "_http_post_json", side_effect=fake_post):
            res = asyncio.run(self.plugin.get_hot_deals("NZ", [], "hot", 0, 10, False))
        self.assertEqual(len(res["items"]), 1)
        self.assertEqual(res["items"][0]["priceCents"], 999)
        self.assertEqual(res["items"][0]["currency"], "USD")

        # 2. HLTB HTTP 429 during /init auth propagates as transient cooldown and is not cached
        client = self.plugin._hltb
        client.reset_cache()
        client._config = (
            "https://howlongtobeat.com/api/search/site",
            "https://howlongtobeat.com/api/search/site/init",
            time.time(),
        )
        err429 = urllib.error.HTTPError(
            "https://howlongtobeat.com/api/search/site/init", 429, "Too Many", {}, None
        )
        self.addCleanup(err429.close)
        post_called = {"n": 0}

        def fail_post(*_args, **_kwargs):
            post_called["n"] += 1
            raise urllib.error.HTTPError(
                "https://howlongtobeat.com/api/search/site", 403, "Forbidden", {}, None
            )

        with mock.patch.object(client, "_http_get_text", side_effect=err429), \
             mock.patch.object(client, "_http_post_json", side_effect=fail_post):
            batch = asyncio.run(self.plugin.fetch_hltb_batch([{"appId": 777002, "name": "Auth Limit"}]))
        self.assertEqual(post_called["n"], 0)
        entry = batch["results"]["777002"]
        self.assertEqual(entry["status"], "error")
        self.assertTrue(entry.get("transient"))
        self.assertGreaterEqual(entry.get("retryAfter", 0), 1)
        self.assertEqual(self.plugin._cache.read_hltb_batch([777002]), {})
