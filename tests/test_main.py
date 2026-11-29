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
                "maxPriceFilter": 18,
                "defaultSort": "unknown_sort",
            }
        )
        self.assertEqual(cleaned["itadApiKey"], "secret-key")
        self.assertEqual(cleaned["country"], "GB")
        self.assertEqual(cleaned["steamIdOverride"], "76561198000000001")
        self.assertEqual(cleaned["hltbDisplay"], "completionist")
        self.assertEqual(cleaned["cardsPerRow"], 4)
        self.assertEqual(cleaned["maxPriceFilter"], 20)
        self.assertEqual(cleaned["defaultSort"], "priority")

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

    def test_discovery_queue_skip_and_add_to_wishlist(self):
        self.assertEqual(
            main.parse_discovery_queue_response(
                {"response": {"appids": [413150, 504230, 413150, "bad"]}}
            ),
            [413150, 504230],
        )

        auth_missing = asyncio.run(self.plugin.get_discovery_queue("", "US", False))
        self.assertEqual(auth_missing["status"], "auth_required")

        queue_resp = {"response": {"appids": [504230]}}
        store_items = [
            {
                "appid": 504230,
                "name": "Celeste",
                "short_description": "Mountain climber",
                "reviews": {"summary_filtered": {"percent_positive": 97, "review_count": 90000}},
            }
        ]

        def fake_get(url):
            if "GetDiscoveryQueue" in url:
                return queue_resp
            if "IStoreBrowseService/GetItems" in url:
                return {"response": {"store_items": store_items}}
            return {}

        with (
            mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get),
            mock.patch.object(self.plugin, "_http_post_json", return_value={}),
        ):
            res = asyncio.run(self.plugin.get_discovery_queue("valid-session-token-1234567890", "US", False))
        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["totalInQueue"], 1)
        self.assertEqual(res["items"][0]["name"], "Celeste")

        import urllib.error

        with mock.patch.object(
            self.plugin,
            "_http_get_json",
            side_effect=urllib.error.HTTPError("https://api.steampowered.com", 401, "Unauthorized", {}, None),
        ):
            unauth = asyncio.run(self.plugin.get_discovery_queue("expired-token", "US", False))
        self.assertEqual(unauth["status"], "auth_required")

        with mock.patch.object(self.plugin, "_http_post_form_json", return_value={}) as form_mock:
            skipped = asyncio.run(self.plugin.skip_discovery_queue_item("tok-12345678901234567890", 504230))
            added = asyncio.run(self.plugin.add_to_wishlist("tok-12345678901234567890", 504230))
        self.assertTrue(skipped["ok"])
        self.assertTrue(added["ok"])
        self.assertEqual(form_mock.call_count, 2)

    def test_parse_search_enrich_and_recommended_discovery_grid(self):
        search_ids = main.parse_store_search_app_ids(
            {
                "items": [
                    {"name": "A", "logo": "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/capsule.jpg"},
                    {"name": "B", "logo": "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/504230/capsule.jpg"},
                    {"name": "Dup", "logo": "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/capsule.jpg"},
                ]
            }
        )
        self.assertEqual(search_ids, [413150, 504230])

        feat_ids = main.parse_store_search_app_ids(
            {"specials": {"items": [{"id": 620}]}, "top_sellers": {"items": [{"id": 1091500}, {"id": 620}]}}
        )
        self.assertEqual(feat_ids, [620, 1091500])

        def fake_get(url):
            if "populartags" in url:
                return [{"tagid": 1716, "name": "Roguelike"}, {"tagid": 122, "name": "RPG"}]
            if "search/results" in url:
                return {
                    "items": [
                        {"logo": "https://cdn.example/steam/apps/413150/capsule.jpg"},
                        {"logo": "https://cdn.example/steam/apps/504230/capsule.jpg"},
                    ]
                }
            if "IStoreBrowseService/GetItems" in url:
                return {
                    "response": {
                        "store_items": [
                            {
                                "appid": 504230,
                                "name": "Celeste",
                                "reviews": {"summary_filtered": {"percent_positive": 97, "review_count": 90000}},
                            }
                        ]
                    }
                }
            return {}

        with (
            mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_get),
            mock.patch.object(self.plugin, "_http_post_json", return_value={}),
        ):
            recs = asyncio.run(
                self.plugin.get_recommended_discovery_grid(
                    ["Roguelike", "RPG"], [413150], "US", 0, 12
                )
            )
            enriched = asyncio.run(self.plugin.enrich_app_ids([504230], "US"))

        self.assertEqual(recs["status"], "ok")
        self.assertEqual(recs["source"], "wishlist_recs")
        self.assertEqual(recs["matchedTags"], ["Roguelike", "RPG"])
        self.assertEqual([g["appId"] for g in recs["items"]], [504230])
        self.assertEqual(enriched["items"][0]["name"], "Celeste")


if __name__ == "__main__":
    unittest.main()
