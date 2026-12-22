import unittest

from .support import main
from py_modules.hltb import parse_hltb_entry, select_best_hltb_match
from py_modules.itad import parse_itad_overview_item, parse_itad_prices_response
from py_modules.steam import parse_metacritic_response, parse_store_browse_item, parse_wishlist_response


class PureHelpersTest(unittest.TestCase):
    def test_card_view_defaults_and_custom_fields(self):
        standard = main.validate_settings({})["cardView"]
        self.assertEqual(standard["layout"], "grid")
        self.assertEqual(standard["fields"], ["reviews", "playtime", "family", "low"])
        for invalid in (None, [], {"layout": "unknown", "fields": "reviews"}):
            self.assertEqual(main.validate_settings({"cardView": invalid})["cardView"], standard)
        for fields in ([], ["reviews", "reviews", "invalid"]):
            view = {"layout": "list", "fields": fields}
            self.assertEqual(main.validate_settings({"cardView": view})["cardView"],
                             {"layout": "list", "fields": ["reviews"] if fields else []})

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
        items = parse_wishlist_response(raw)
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
                "small_capsule": "example/capsule_231x87.jpg?t=456",
                "library_hero": "example/hero.jpg",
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
        parsed = parse_store_browse_item(raw_item, "US")
        self.assertEqual(parsed["appId"], 413150)
        self.assertEqual(parsed["name"], "Stardew Valley")
        self.assertEqual(
            parsed["shortDescription"],
            "You've inherited your grandfather's old farm plot.",
        )
        self.assertEqual(
            parsed["heroImage"],
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/example/hero.jpg",
        )
        self.assertEqual(
            parsed["headerImage"],
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/header.jpg?t=123",
        )
        self.assertEqual(
            parsed["capsuleImage"],
            "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/413150/example/capsule_231x87.jpg?t=456",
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
        self.assertEqual(parse_store_browse_item(full_item, "US")["controllerSupport"], "full")
        self.assertEqual(
            parse_store_browse_item(partial_item, "US")["controllerSupport"], "partial"
        )
        self.assertEqual(parse_store_browse_item(kb_item, "US")["controllerSupport"], "none")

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
        parsed = parse_store_browse_item(item, "US")
        self.assertEqual(parsed["reviewPercent"], 88)
        self.assertEqual(parsed["reviewCount"], 420)
        self.assertEqual(parsed["reviewLabel"], "Very Positive")

        mc = parse_metacritic_response(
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

        mc_empty = parse_metacritic_response(413150, {"413150": {"success": True, "data": []}})
        self.assertIsNone(mc_empty["score"])
        self.assertTrue(mc_empty["loaded"])

    def test_parse_itad_overview_and_prices(self):
        overview = parse_itad_overview_item(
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

        offers = parse_itad_prices_response(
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
        matched = select_best_hltb_match(results, 1145360, "Hades")
        self.assertIsNotNone(matched)
        self.assertEqual(matched["game_name"], "Hades")
        parsed = parse_hltb_entry(matched)
        self.assertEqual(parsed["status"], "ok")
        self.assertEqual(parsed["mainHours"], 22.5)
        self.assertEqual(parsed["mainExtraHours"], 47.0)
