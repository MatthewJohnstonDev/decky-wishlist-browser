import asyncio
import io
import json
import sys
import tempfile
import types
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

# Provide a lightweight mock `decky` module before importing main
_temp_root = tempfile.TemporaryDirectory()
_mock_decky = types.ModuleType("decky")
_mock_decky.DECKY_PLUGIN_SETTINGS_DIR = str(Path(_temp_root.name) / "settings")
_mock_decky.DECKY_PLUGIN_RUNTIME_DIR = str(Path(_temp_root.name) / "runtime")


class _Logger:
    def info(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        pass


_mock_decky.logger = _Logger()
sys.modules["decky"] = _mock_decky

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

import main  # noqa: E402


class PureHelpersTest(unittest.TestCase):
    def test_validate_settings_clamps_and_sanitizes(self):
        cleaned = main.validate_settings(
            {
                "itadApiKey": "  secret-key  ",
                "country": "gb",
                "steamIdOverride": "76561198000000001",
                "hltbDisplay": "completionist",
                "cardsPerRow": 9,
                "defaultSort": "unknown_sort",
            }
        )
        self.assertEqual(cleaned["itadApiKey"], "secret-key")
        self.assertEqual(cleaned["country"], "GB")
        self.assertEqual(cleaned["steamIdOverride"], "76561198000000001")
        self.assertEqual(cleaned["hltbDisplay"], "completionist")
        self.assertEqual(cleaned["cardsPerRow"], 4)
        self.assertEqual(cleaned["defaultSort"], "discount")

        custom_sort = main.validate_settings({"defaultSort": "savings"})
        self.assertEqual(custom_sort["defaultSort"], "savings")

        invalid_steam = main.validate_settings({"steamIdOverride": "not-an-id", "country": "USA"})
        self.assertEqual(invalid_steam["steamIdOverride"], "")
        self.assertEqual(invalid_steam["country"], "AUTO")

    def test_normalize_country(self):
        self.assertEqual(main.normalize_country("AUTO", "de"), "DE")
        self.assertEqual(main.normalize_country("ca", "us"), "CA")
        self.assertEqual(main.normalize_country("invalid", "uk"), "UK")
        self.assertEqual(main.normalize_country("", "invalid"), "US")

    def test_parse_wishlist_response(self):
        raw = {
            "response": {
                "items": [
                    {"appid": 413150, "priority": 2, "date_added": 1700000000},
                    {"appid": 413150, "priority": 3, "date_added": 1700000001},  # duplicate
                    {"appid": 1245620, "priority": 1, "date_added": 1700000100},
                    {"appid": "bad"},
                ]
            }
        }
        items = main.parse_wishlist_response(raw)
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0]["appId"], 413150)
        self.assertEqual(items[1]["appId"], 1245620)

    def test_parse_store_browse_item_full(self):
        raw_item = {
            "appid": 413150,
            "name": "Stardew Valley",
            "assets": {
                "asset_url_format": "steam/apps/413150/${FILENAME}",
                "header": "header.jpg?t=123",
            },
            "basic_info": {
                "short_description": "<p>You've inherited your <b>grandfather's</b> old farm plot.</p>",
                "developers": [{"name": "ConcernedApe"}],
                "publishers": [{"name": "ConcernedApe"}],
            },
            "tags": [{"name": "Farming Sim"}, {"name": "Pixel Graphics"}],
            "best_purchase_option": {
                "final_price_in_cents": "749",
                "original_price_in_cents": "1499",
                "formatted_final_price": "$7.49",
                "formatted_original_price": "$14.99",
                "discount_pct": 50,
                "active_discounts": [{"discount_end_date": 1799999999}],
            },
            "platforms": {"steam_deck_compat_category": 3},
            "release": {"steam_release_date": 1456444800, "is_coming_soon": False},
            "reviews": {
                "summary_filtered": {
                    "review_count": 700000,
                    "percent_positive": 98,
                    "review_score": 9,
                    "review_score_label": "Overwhelmingly Positive",
                }
            },
        }
        parsed = main.parse_store_browse_item(raw_item, "US")
        self.assertEqual(parsed["appId"], 413150)
        self.assertEqual(parsed["name"], "Stardew Valley")
        self.assertEqual(
            parsed["shortDescription"],
            "You've inherited your grandfather's old farm plot.",
        )
        self.assertEqual(
            parsed["headerImage"],
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/header.jpg?t=123",
        )
        self.assertEqual(parsed["priceCents"], 749)
        self.assertEqual(parsed["originalPriceCents"], 1499)
        self.assertEqual(parsed["discountPct"], 50)
        self.assertEqual(parsed["deckCategory"], 3)
        self.assertEqual(parsed["reviewPercent"], 98)
        self.assertEqual(parsed["reviewCount"], 700000)
        self.assertEqual(parsed["developers"], ["ConcernedApe"])
        self.assertEqual(parsed["controllerSupport"], "unknown")

    def test_parse_store_browse_controller_support(self):
        full_item = {
            "appid": 1,
            "name": "Full Pad",
            "categories": {"controller_categoryids": [28, 55]},
        }
        partial_item = {
            "appid": 2,
            "name": "Partial Pad",
            "categories": {"controller_categoryids": [18]},
        }
        kb_item = {
            "appid": 3,
            "name": "Mouse & Keyboard",
            "categories": {"supported_player_categoryids": [2]},
        }
        self.assertEqual(main.parse_store_browse_item(full_item, "US")["controllerSupport"], "full")
        self.assertEqual(
            main.parse_store_browse_item(partial_item, "US")["controllerSupport"], "partial"
        )
        self.assertEqual(main.parse_store_browse_item(kb_item, "US")["controllerSupport"], "none")

    def test_parse_store_browse_reviews_unfiltered_fallback_and_metacritic(self):
        item = {
            "appid": 999,
            "name": "Fallback Reviews Game",
            "reviews": {
                "summary_filtered": {"review_count": 0},
                "summary_unfiltered": {
                    "review_count": 420,
                    "percent_positive": 88,
                    "review_score_label": "Very Positive",
                },
            },
        }
        parsed = main.parse_store_browse_item(item, "US")
        self.assertEqual(parsed["reviewPercent"], 88)
        self.assertEqual(parsed["reviewCount"], 420)
        self.assertEqual(parsed["reviewLabel"], "Very Positive")

        mc = main.parse_metacritic_response(
            413150,
            {
                "413150": {
                    "success": True,
                    "data": {
                        "metacritic": {
                            "score": 89,
                            "url": "https://www.metacritic.com/game/pc/stardew-valley",
                        }
                    },
                }
            },
        )
        self.assertEqual(mc["score"], 89)
        self.assertIn("stardew-valley", mc["url"])
        self.assertTrue(mc["loaded"])

        mc_empty = main.parse_metacritic_response(413150, {"413150": {"success": True, "data": []}})
        self.assertIsNone(mc_empty["score"])
        self.assertTrue(mc_empty["loaded"])

    def test_parse_itad_overview_and_prices(self):
        overview = main.parse_itad_overview_item(
            {
                "id": "uuid-1",
                "bundled": 2,
                "urls": {"game": "https://isthereanydeal.com/game/hades/info/"},
                "current": {
                    "shop": {"id": 35, "name": "GOG"},
                    "price": {"amount": 8.74, "amountInt": 874, "currency": "USD"},
                    "regular": {"amount": 24.99, "amountInt": 2499, "currency": "USD"},
                    "cut": 65,
                    "drm": [{"name": "DRM-Free"}],
                    "url": "https://itad.example/gog",
                },
                "lowest": {
                    "shop": {"id": 61, "name": "Steam"},
                    "price": {"amount": 8.49, "amountInt": 849, "currency": "USD"},
                    "regular": {"amount": 24.99, "amountInt": 2499, "currency": "USD"},
                    "cut": 66,
                    "timestamp": "2025-11-20T00:00:00Z",
                },
            }
        )
        self.assertEqual(overview["itadId"], "uuid-1")
        self.assertEqual(overview["bundledCount"], 2)
        self.assertEqual(overview["current"]["shopName"], "GOG")
        self.assertEqual(overview["current"]["priceCents"], 874)
        self.assertEqual(overview["lowest"]["priceCents"], 849)

        offers = main.parse_itad_prices_response(
            [
                {
                    "id": "uuid-1",
                    "deals": [
                        {
                            "shop": {"id": 61, "name": "Steam"},
                            "price": {"amountInt": 1249, "currency": "USD"},
                            "regular": {"amountInt": 2499, "currency": "USD"},
                            "cut": 50,
                        },
                        {
                            "shop": {"id": 16, "name": "Fanatical"},
                            "price": {"amountInt": 999, "currency": "USD"},
                            "regular": {"amountInt": 2499, "currency": "USD"},
                            "cut": 60,
                            "voucher": "FANATICAL10",
                        },
                    ],
                }
            ]
        )
        self.assertEqual(len(offers), 2)
        self.assertEqual(offers[0]["shopName"], "Fanatical")
        self.assertEqual(offers[0]["voucher"], "FANATICAL10")

    def test_hltb_matching_and_parsing(self):
        results = [
            {"game_id": 1, "game_name": "Hades II", "profile_steam": 1145350, "comp_main": 72000},
            {"game_id": 2, "game_name": "Hades", "profile_steam": 1145360, "comp_main": 81000, "comp_plus": 169200},
        ]
        matched = main.select_best_hltb_match(results, 1145360, "Hades")
        self.assertIsNotNone(matched)
        self.assertEqual(matched["game_name"], "Hades")
        parsed = main.parse_hltb_entry(matched)
        self.assertEqual(parsed["status"], "ok")
        self.assertEqual(parsed["mainHours"], 22.5)
        self.assertEqual(parsed["mainExtraHours"], 47.0)


class PluginEndToEndTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        _mock_decky.DECKY_PLUGIN_SETTINGS_DIR = str(Path(self.tmpdir.name) / "settings")
        _mock_decky.DECKY_PLUGIN_RUNTIME_DIR = str(Path(self.tmpdir.name) / "runtime")
        self.plugin = main.Plugin()

    def tearDown(self):
        asyncio.run(self.plugin._unload())
        self.tmpdir.cleanup()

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

    def test_fetch_metacritic_batch_caching(self):
        with mock.patch.object(
            self.plugin,
            "_http_get_json",
            return_value={
                "504230": {
                    "success": True,
                    "data": {
                        "metacritic": {
                            "score": 94,
                            "url": "https://www.metacritic.com/game/pc/celeste",
                        }
                    },
                }
            },
        ) as http_mock:
            res1 = asyncio.run(self.plugin.fetch_metacritic_batch([504230]))
            self.assertEqual(res1["results"]["504230"]["score"], 94)
            self.assertTrue(res1["results"]["504230"]["loaded"])

            res2 = asyncio.run(self.plugin.fetch_metacritic_batch([504230]))
            self.assertEqual(res2["results"]["504230"]["score"], 94)
            self.assertEqual(http_mock.call_count, 1)

            diag = asyncio.run(self.plugin.get_diagnostics())
            self.assertEqual(diag["metacriticCachedCount"], 1)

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
            with urllib.request.urlopen(req, timeout=5) as resp:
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
            }
        )
        self.assertEqual(cleaned["itadShops"], [6, 36, 61])
        self.assertEqual(cleaned["itadDrmFilter"], "steam")

        invalid = main.validate_settings({"itadShops": "bad", "itadDrmFilter": "epic"})
        self.assertEqual(invalid["itadShops"], [])
        self.assertEqual(invalid["itadDrmFilter"], "all")

        steam_key_offer = {"shopId": 6, "shopName": "Fanatical", "drm": ["Steam"]}
        epic_key_offer = {"shopId": 6, "shopName": "Fanatical", "drm": ["Epic Games"]}
        gog_offer = {"shopId": 35, "shopName": "GOG", "drm": ["DRM-Free"]}
        self.assertTrue(main.matches_itad_drm_filter(steam_key_offer, "steam"))
        self.assertFalse(main.matches_itad_drm_filter(epic_key_offer, "steam"))
        self.assertFalse(main.matches_itad_drm_filter(gog_offer, "steam"))
        self.assertTrue(main.matches_itad_drm_filter(gog_offer, "steam_gog"))

        asyncio.run(
            self.plugin.save_settings(
                {"itadApiKey": "shop-key", "itadShops": [61, 6], "itadDrmFilter": "steam"}
            )
        )
        requested_urls = []

        def fake_post(url, _payload):
            requested_urls.append(url)
            if "/lookup/id/shop/61/v1" in url:
                return {"app/504230": "gid-celeste"}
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
            deals = asyncio.run(self.plugin.get_game_deals(504230, "US", ""))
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

    def test_hot_deals_helpers_and_exclusion_flow(self):
        self.assertEqual(
            main.extract_steam_app_id_from_shop_ids(["sub/123", "app/1145360", "bundle/5"]),
            1145360,
        )
        self.assertIsNone(main.extract_steam_app_id_from_shop_ids(["bundle/27508"]))

        hot_req = main.build_itad_hot_deals_request(
            country="gb", offset=0, limit=50, sort_mode="hot", shops=[61, 6], drm_filter="steam"
        )
        self.assertEqual(hot_req["country"], "GB")
        self.assertEqual(hot_req["sort"], "-hot")
        self.assertEqual(hot_req["shops"], [6, 61])
        self.assertEqual(hot_req["filter"], {"type": [1], "drm": [61]})

        pop_req = main.build_itad_hot_deals_request(sort_mode="popular")
        self.assertEqual(pop_req["sort"], "rank")

        wait_req = main.build_itad_hot_deals_request(sort_mode="waitlisted")
        self.assertEqual(wait_req["sort"], "-waitlisted")

        cut_req = main.build_itad_hot_deals_request(sort_mode="cut", drm_filter="steam_gog")
        self.assertEqual(cut_req["sort"], "-cut")
        self.assertEqual(cut_req["filter"], {"type": [1], "drm": [61, 1000]})

        no_key_res = asyncio.run(self.plugin.get_hot_deals("US", [100], "hot", 0, 50, False))
        self.assertEqual(no_key_res["status"], "no_itad_key")
        self.assertEqual(no_key_res["items"], [])

        asyncio.run(self.plugin.save_settings({"itadApiKey": "valid-key"}))
        deals_calls = {"count": 0}

        def fake_post(url, payload):
            if "/deals/v2" in url:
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
            main.extract_steam_app_ids_from_shop_ids(["sub/1", "app/217490", "app/49520", "app/217490"]),
            [217490, 49520],
        )

        def fake_post(url, _payload):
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

    def test_collections_helpers_and_rpcs(self):
        # 1. parse_steam_search_app_ids extracts single apps and skips bundles/packages
        html_snippet = """
        <a href="https://store.steampowered.com/app/2050650/Resident_Evil_4/" data-ds-appid="2050650">RE4</a>
        <a href="https://store.steampowered.com/bundle/1234/RE_Bundle/" data-ds-appid="883710,952060" data-ds-bundleid="1234">Bundle</a>
        <a href="https://store.steampowered.com/app/952060/Resident_Evil_3/" data-ds-appid="952060">RE3</a>
        <a href="https://store.steampowered.com/app/2050650/Resident_Evil_4/" data-ds-appid="2050650">Dup</a>
        """
        self.assertEqual(main.parse_steam_search_app_ids(html_snippet), [2050650, 952060])

        # 2. build_collections_from_owned_meta includes franchises with 1+ owned and developers with 2+ owned
        owned_meta = [
            {
                "appId": 883710,
                "name": "Resident Evil 2",
                "appType": 0,
                "isDlc": False,
                "headerImage": "https://img/re2.jpg",
                "franchises": ["Resident Evil"],
                "developers": ["CAPCOM Co., Ltd."],
            },
            {
                "appId": 601150,
                "name": "Devil May Cry 5",
                "appType": 0,
                "isDlc": False,
                "headerImage": "https://img/dmc5.jpg",
                "franchises": ["Devil May Cry"],
                "developers": ["CAPCOM Co., Ltd."],
            },
            {
                "appId": 413150,
                "name": "Stardew Valley",
                "appType": 0,
                "isDlc": False,
                "headerImage": "https://img/sv.jpg",
                "franchises": [],
                "developers": ["ConcernedApe"],
            },
        ]
        built = main.build_collections_from_owned_meta(owned_meta)
        by_id = {c["id"]: c for c in built}
        self.assertIn("franchise:resident evil", by_id)
        self.assertIn("franchise:devil may cry", by_id)
        self.assertIn("developer:capcom co., ltd.", by_id)
        self.assertEqual(by_id["developer:capcom co., ltd."]["ownedCount"], 2)
        self.assertNotIn("developer:concernedape", by_id)

        # 2.5 Publisher-as-franchise and low-signal game filters
        self.assertTrue(
            main.is_publisher_or_studio_franchise(
                "PlayStation Studios", ["PlayStation Publishing LLC"], ["Insomniac Games"]
            )
        )
        self.assertTrue(
            main.is_publisher_or_studio_franchise(
                "Devolver Digital", ["Devolver Digital"], ["Massive Monster"]
            )
        )
        self.assertTrue(
            main.is_publisher_or_studio_franchise(
                "Capcom", ["CAPCOM Co., Ltd."], ["CAPCOM Co., Ltd."]
            )
        )
        self.assertFalse(
            main.is_publisher_or_studio_franchise(
                "Resident Evil", ["CAPCOM Co., Ltd."], ["CAPCOM Co., Ltd."]
            )
        )
        self.assertFalse(
            main.is_publisher_or_studio_franchise(
                "Half-Life", ["Valve"], ["Valve"]
            )
        )

        # Low-signal items should be rejected while legitimate games pass
        now_ts = 1796900000.0
        old_release = int(now_ts - 400 * 86400)
        self.assertFalse(
            main.is_released_collection_game(
                {
                    "appId": 250820,
                    "name": "SteamVR",
                    "appType": 0,
                    "isDlc": False,
                    "isVisible": True,
                    "isFree": True,
                    "priceCents": 0,
                    "releaseDate": old_release,
                    "reviewCount": 88000,
                    "developers": ["Valve"],
                },
                250820,
                now_ts,
                "developer",
                "Valve",
            )
        )
        self.assertFalse(
            main.is_released_collection_game(
                {
                    "appId": 4192760,
                    "name": "G-MODE ARMORED CORE MOBILE 3",
                    "appType": 0,
                    "isDlc": False,
                    "isVisible": True,
                    "isFree": False,
                    "priceCents": 1099,
                    "releaseDate": old_release,
                    "reviewCount": 19,
                    "developers": ["FromSoftware, Inc."],
                },
                4192760,
                now_ts,
                "developer",
                "FromSoftware, Inc.",
            )
        )
        self.assertFalse(
            main.is_released_collection_game(
                {
                    "appId": 320,
                    "name": "Half-Life 2: Deathmatch",
                    "appType": 0,
                    "isDlc": False,
                    "isVisible": True,
                    "isFree": False,
                    "priceCents": None,
                    "releaseDate": old_release,
                    "reviewCount": 10326,
                    "developers": ["Valve"],
                },
                320,
                now_ts,
                "developer",
                "Valve",
            )
        )

        # 3. End-to-end RPCs: get_collections_overview -> enrich_collections_batch -> get_collection_games
        def fake_get(url, headers=None):
            if "IStoreBrowseService/GetItems" in url:
                return {
                    "response": {
                        "store_items": [
                            {
                                "appid": 883710,
                                "name": "Resident Evil 2",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "developers": [{"name": "CAPCOM Co., Ltd."}],
                                    "publishers": [{"name": "CAPCOM Co., Ltd."}],
                                    "franchises": [{"name": "Resident Evil"}, {"name": "Capcom"}],
                                },
                                "best_purchase_option": {
                                    "final_price_in_cents": 3999,
                                    "original_price_in_cents": 3999,
                                    "formatted_final_price": "$39.99",
                                    "discount_pct": 0,
                                },
                                "reviews": {"summary_filtered": {"review_count": 160000, "percent_positive": 97}},
                                "release": {"steam_release_date": 1548374400, "is_coming_soon": False},
                            },
                            {
                                "appid": 2050650,
                                "name": "Resident Evil 4",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "developers": [{"name": "CAPCOM Co., Ltd."}],
                                    "publishers": [{"name": "CAPCOM Co., Ltd."}],
                                    "franchises": [{"name": "Resident Evil"}],
                                },
                                "best_purchase_option": {
                                    "final_price_in_cents": 1999,
                                    "original_price_in_cents": 3999,
                                    "formatted_final_price": "$19.99",
                                    "formatted_original_price": "$39.99",
                                    "discount_pct": 50,
                                },
                                "reviews": {"summary_filtered": {"review_count": 190000, "percent_positive": 97}},
                                "release": {"steam_release_date": 1679616000, "is_coming_soon": False},
                            },
                            {
                                "appid": 952060,
                                "name": "Resident Evil 3",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "developers": [{"name": "CAPCOM Co., Ltd."}],
                                    "publishers": [{"name": "CAPCOM Co., Ltd."}],
                                    "franchises": [{"name": "Resident Evil"}],
                                },
                                "best_purchase_option": {
                                    "final_price_in_cents": 3999,
                                    "original_price_in_cents": 3999,
                                    "formatted_final_price": "$39.99",
                                    "discount_pct": 0,
                                },
                                "reviews": {"summary_filtered": {"review_count": 90000, "percent_positive": 82}},
                                "release": {"steam_release_date": 1585872000, "is_coming_soon": False},
                            },
                            {
                                "appid": 952061,
                                "name": "Resident Evil 3 Demo",
                                "type": 0,
                                "visible": True,
                                "is_free": True,
                                "basic_info": {
                                    "developers": [{"name": "CAPCOM Co., Ltd."}],
                                    "franchises": [{"name": "Resident Evil"}],
                                },
                                "reviews": {"summary_filtered": {"review_count": 5000, "percent_positive": 85}},
                                "release": {"steam_release_date": 1585872000, "is_coming_soon": False},
                            },
                            {
                                "appid": 9999999,
                                "name": "Resident Evil Future",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "franchises": [{"name": "Resident Evil"}],
                                },
                                "release": {"steam_release_date": 2500000000, "is_coming_soon": True},
                            },
                        ]
                    }
                }
            if "store.steampowered.com/search/results" in url:
                return {
                    "total_count": 5,
                    "results_html": (
                        '<a href="https://store.steampowered.com/app/883710/RE2/" data-ds-appid="883710"></a>'
                        '<a href="https://store.steampowered.com/app/2050650/RE4/" data-ds-appid="2050650"></a>'
                        '<a href="https://store.steampowered.com/app/952060/RE3/" data-ds-appid="952060"></a>'
                        '<a href="https://store.steampowered.com/app/952061/RE3_Demo/" data-ds-appid="952061"></a>'
                        '<a href="https://store.steampowered.com/app/9999999/REF/" data-ds-appid="9999999"></a>'
                    ),
                }
            raise AssertionError(f"Unexpected GET URL: {url}")

        with (
            mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get),
            mock.patch.object(self.plugin, "_http_post_json", return_value={}),
        ):
            overview = asyncio.run(
                self.plugin.get_collections_overview([883710], [2050650], [], "US", False)
            )
            self.assertEqual(overview["status"], "ok")
            # 'Capcom' publisher-as-franchise is filtered out, leaving only 'Resident Evil'
            self.assertEqual(len(overview["collections"]), 1)
            re_col = overview["collections"][0]
            self.assertEqual(re_col["id"], "franchise:resident evil")
            self.assertEqual(re_col["ownedCount"], 1)

            enriched = asyncio.run(
                self.plugin.enrich_collections_batch([re_col], [883710], [2050650], [], "US")
            )
            stats = enriched["results"]["franchise:resident evil"]
            # Excludes owned (883710), Demo (952061), and upcoming (9999999); keeps RE4 & RE3
            self.assertEqual(stats["missingCount"], 2)
            self.assertEqual(stats["wishlistedCount"], 1)
            self.assertEqual(stats["onSaleCount"], 1)
            self.assertEqual(stats["bestDiscountPct"], 50)

            detail = asyncio.run(
                self.plugin.get_collection_games(
                    "franchise", "Resident Evil", [883710], [2050650], [], "US", False, [883710]
                )
            )
            self.assertEqual(detail["status"], "ok")
            self.assertEqual([g["appId"] for g in detail["items"]], [2050650, 952060])
            self.assertEqual([g["appId"] for g in detail["ownedItems"]], [883710])
            self.assertEqual(detail["ownedItems"][0]["name"], "Resident Evil 2")

    def test_get_recommendations_multi_signal_engine(self):
        now_ts = 1796900000.0
        # Playtime & recency weighting
        self.assertGreater(
            main.compute_owned_game_weight(3000, int(now_ts - 5 * 86400), now_ts),
            main.compute_owned_game_weight(0, 0, now_ts),
        )

        def fake_get_json(url, headers=None):
            if "IStoreBrowseService/GetItems" in url:
                return {
                    "response": {
                        "store_items": [
                            {
                                "appid": 1145360,
                                "name": "Hades",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "developers": [{"name": "Supergiant Games"}],
                                    "publishers": [{"name": "Supergiant Games"}],
                                    "franchises": [{"name": "Hades"}, {"name": "Supergiant Games"}],
                                },
                                "tags": [{"tagid": 42804}, {"tagid": 3959}, {"tagid": 4182}],
                                "best_purchase_option": {"final_price_in_cents": 2499, "discount_pct": 0},
                                "reviews": {"summary_filtered": {"review_count": 250000, "percent_positive": 98}},
                                "release": {"steam_release_date": 1600300800, "is_coming_soon": False},
                                "platforms": {"steam_deck_compat_category": 3},
                            },
                            {
                                "appid": 1145350,
                                "name": "Hades II",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "developers": [{"name": "Supergiant Games"}],
                                    "publishers": [{"name": "Supergiant Games"}],
                                    "franchises": [{"name": "Hades"}],
                                },
                                "tags": [{"tagid": 42804}, {"tagid": 3959}],
                                "best_purchase_option": {"final_price_in_cents": 2999, "discount_pct": 0},
                                "reviews": {"summary_filtered": {"review_count": 60000, "percent_positive": 95}},
                                "release": {"steam_release_date": 1758000000, "is_coming_soon": False},
                                "platforms": {"steam_deck_compat_category": 3},
                            },
                            {
                                "appid": 588650,
                                "name": "Dead Cells",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "developers": [{"name": "Motion Twin"}],
                                    "publishers": [{"name": "Motion Twin"}],
                                },
                                "tags": [{"tagid": 42804}, {"tagid": 1628}],
                                "best_purchase_option": {
                                    "final_price_in_cents": 1249,
                                    "original_price_in_cents": 2499,
                                    "discount_pct": 50,
                                },
                                "reviews": {"summary_filtered": {"review_count": 130000, "percent_positive": 97}},
                                "release": {"steam_release_date": 1533600000, "is_coming_soon": False},
                                "platforms": {"steam_deck_compat_category": 3},
                            },
                            {
                                "appid": 632360,
                                "name": "Risk of Rain 2",
                                "type": 0,
                                "visible": True,
                                "basic_info": {
                                    "developers": [{"name": "Hopoo Games"}],
                                    "publishers": [{"name": "Gearbox Publishing"}],
                                },
                                "tags": [{"tagid": 42804}],
                                "best_purchase_option": {"final_price_in_cents": 2499, "discount_pct": 0},
                                "reviews": {"summary_filtered": {"review_count": 200000, "percent_positive": 96}},
                                "release": {"steam_release_date": 1597104000, "is_coming_soon": False},
                                "platforms": {"steam_deck_compat_category": 2},
                            },
                        ]
                    }
                }
            if "store.steampowered.com/search/results" in url:
                if "franchise=Hades" in url:
                    return {
                        "total_count": 2,
                        "results_html": (
                            '<a href="https://store.steampowered.com/app/1145360/Hades/" data-ds-appid="1145360"></a>'
                            '<a href="https://store.steampowered.com/app/1145350/Hades_II/" data-ds-appid="1145350"></a>'
                        ),
                    }
                return {
                    "total_count": 2,
                    "results_html": (
                        '<a href="https://store.steampowered.com/app/588650/Dead_Cells/" data-ds-appid="588650"></a>'
                        '<a href="https://store.steampowered.com/app/632360/Risk_of_Rain_2/" data-ds-appid="632360"></a>'
                    ),
                }
            raise AssertionError(f"Unexpected GET JSON URL: {url}")

        def fake_get_text(url, headers=None):
            if "/recommended/morelike/app/1145360/" in url:
                return (
                    '<a href="https://store.steampowered.com/app/1145350/Hades_II/" data-ds-appid="1145350"></a>'
                    '<a href="https://store.steampowered.com/app/588650/Dead_Cells/" data-ds-appid="588650"></a>'
                    '<a href="https://store.steampowered.com/app/632360/Risk_of_Rain_2/" data-ds-appid="632360"></a>'
                )
            return ""

        with (
            mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get_json),
            mock.patch.object(self.plugin, "_http_get_text", side_effect=fake_get_text),
            mock.patch.object(self.plugin, "_http_post_json", return_value={}),
        ):
            # Exclude 632360 (e.g. wishlisted or in Steam Family)
            res = asyncio.run(
                self.plugin.get_recommendations(
                    [{"appId": 1145360, "playtimeMinutes": 4200, "lastPlayed": int(now_ts - 86400)}],
                    [632360],
                    "US",
                    False,
                )
            )
            self.assertEqual(res["status"], "ok")
            ids = [g["appId"] for g in res["items"]]
            # Hades II matches franchise + developer + More Like This -> ranks #1; 632360 is excluded
            self.assertEqual(ids, [1145350, 588650])
            self.assertEqual(res["items"][0]["recommendationReason"], "Missing from Hades")
            self.assertEqual(res["items"][0]["recommendationSource"], "franchise")
            self.assertEqual(res["items"][1]["recommendationReason"], "Similar to Hades")
            self.assertGreater(res["items"][0]["recommendationScore"], res["items"][1]["recommendationScore"])


if __name__ == "__main__":
    unittest.main()
