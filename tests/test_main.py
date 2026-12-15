import asyncio
import io
import json
import sys
import tempfile
import threading
import time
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


class HeroicTest(unittest.TestCase):
    def test_library_formats_and_isolation(self):
        with tempfile.TemporaryDirectory() as home:
            native = Path(home) / ".config/heroic/store_cache"
            flatpak = Path(home) / ".var/app/com.heroicgameslauncher.hgl/config/heroic/store_cache"
            native.mkdir(parents=True)
            flatpak.mkdir(parents=True)
            (native / "gog_library.json").write_text(json.dumps({"games": [
                {"title": "Game One", "is_installed": False}, {"title": "Game One"},
                {"title": "Extras", "install": {"is_dlc": True}}, {"title": "Game Demo"},
                {"title": "Unknown", "isOwned": False}, None,
            ]}))
            (flatpak / "legendary_library.json").write_text(json.dumps({"library": [
                {"title": "Two", "app_name": "secret"}, {"title": "Expansion", "is_dlc": True}
            ]}))
            amazon = flatpak / "nile_library.json"
            amazon.write_text("{")
            libraries = main.read_libraries(home)
            self.assertEqual(libraries["GOG"]["titles"], ["Game One"])
            self.assertEqual(libraries["Epic"]["titles"], ["Two"])
            self.assertNotIn("secret", str(libraries))
            self.assertEqual(libraries["Amazon"]["status"], "error")
            amazon.write_text(json.dumps({"library": [{"title": "Three"}]}))
            self.assertEqual(main.read_libraries(home)["Amazon"]["titles"], ["Three"])
            amazon.unlink()
            self.assertEqual(main.read_libraries(home)["Amazon"]["status"], "missing")

    def test_opt_in_and_account_scope(self):
        user = "76561198000000001"
        self.assertFalse(main.validate_settings({"heroicAccount": "invalid"})["heroicAccount"])
        plugin = main.Plugin()
        self.addCleanup(lambda: asyncio.run(plugin._unload()))
        with mock.patch.object(main.decky, "DECKY_USER_HOME", "/home/deck", create=True), \
                mock.patch.object(main, "read_libraries", return_value={"Epic": {}}) as read:
            self.assertEqual(asyncio.run(plugin.get_heroic_library(user)), {})
            plugin._settings["heroicAccount"] = user
            self.assertEqual(asyncio.run(plugin.get_heroic_library("76561198000000002")), {})
            read.assert_not_called()
            self.assertIn("Epic", asyncio.run(plugin.get_heroic_library(user)))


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
        parsed = main.parse_store_browse_item(raw_item, "US")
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

    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        _mock_decky.DECKY_PLUGIN_SETTINGS_DIR = str(Path(self.tmpdir.name) / "settings")
        _mock_decky.DECKY_PLUGIN_RUNTIME_DIR = str(Path(self.tmpdir.name) / "runtime")
        self.plugin = main.Plugin()

    def tearDown(self):
        asyncio.run(self.plugin._unload())
        self.tmpdir.cleanup()

    def test_backups_are_portable_account_bound_and_credential_free(self):
        account = "76561198000000001"
        def run(op, name="", digest=""):
            return main.backup(self.plugin, self.tmpdir.name, account, op, name, digest)
        self.plugin._settings.update(itadApiKey="private-key", cardsPerRow=4)
        self.plugin._waitlist.save(account, {"access": "private-token"})
        saved = {"groups": [{"name": "A", "id": "x", "appIds": [42]}], "presets": []}
        db = self.plugin.settings_path.parent
        main.document(db, account, "organizer", 0, saved)
        name = run("create")["created"]
        path = Path(run("list")["directory"]) / name
        self.assertNotIn("private", path.read_text())
        digest = run("preview", name)["digest"]
        with self.assertRaises(ValueError):
            run("replace", name, "stale")
        self.plugin._settings["cardsPerRow"] = 2
        main.document(db, account, "organizer", 1,
                      {"groups": [{"name": "A", "id": "x", "appIds": [45]}], "presets": []})
        run("merge", name, digest)
        self.assertEqual(main.document(db, account, "organizer")["data"]["groups"][0]["appIds"], [45, 42])
        self.assertEqual(self.plugin._settings["cardsPerRow"], 2)
        run("replace", name, digest)
        self.assertEqual(main.document(db, account, "organizer")["data"], saved)
        self.assertEqual(self.plugin._settings["cardsPerRow"], 4)
        self.assertEqual(self.plugin._settings["itadApiKey"], "private-key")
        path.write_text(path.read_text().replace(account, "76561198000000002"))
        with self.assertRaises(ValueError):
            run("preview", name)
        self.assertFalse(run("weekly"))
        self.assertTrue(run("toggle")["weekly"])
        self.assertTrue(run("weekly")["created"])
        self.assertFalse(run("weekly"))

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

    def test_bundles_match_itad_ids_and_preserve_tiers(self):
        self.plugin._settings["itadApiKey"] = "test"
        items = [{"id": 123, "tiers": [{"games": [{"id": "g"}]}, {"games": [{"id": "h"}]}]}]
        with mock.patch.object(self.plugin, "_itad_ids", return_value={42: "g"}), \
                mock.patch.object(self.plugin, "_lookup_steam_ids_from_itad_sync", return_value={"g": [42]}), \
                mock.patch.object(self.plugin, "_http_get_json", return_value=items) as get:
            bundle, = asyncio.run(self.plugin.get_bundles("GB", 42))
            self.assertIn("games/bundles/v2?id=g&country=GB", get.call_args.args[0])
            self.assertTrue(bundle["tiers"][0]["games"][0]["selected"])
            self.assertFalse(bundle["tiers"][1]["games"][0]["selected"])
        data = {"prices": [{"id": "g"}, {"id": "h"}], "bundles": items}
        with mock.patch.object(self.plugin, "_http_post_json", return_value=data):
            from py_modules.itad import fetch_itad_overview_sync
            result, error = fetch_itad_overview_sync({42: "g", 43: "h"}, "GB", "test", True,
                cache=self.plugin._cache, io_pool=self.plugin._itad_pool, http_post_json=self.plugin._http_post_json)
            self.assertIsNone(error)
            self.assertEqual(result[42]["bundles"], [123])

    def test_oauth_callback_accepts_only_the_pending_link(self):
        from py_modules import waitlist
        from urllib.parse import parse_qs, urlsplit
        from urllib.request import urlopen
        account = "76561198000000001"
        auth = asyncio.run(self.plugin.waitlist(account, "link", ["example", ""]))
        fields = parse_qs(urlsplit(auth["url"]).query)
        self.assertEqual(fields["code_challenge_method"], ["S256"])
        self.assertEqual(fields["scope"], ["wait_read wait_write"])
        with mock.patch.object(waitlist, "fetch", return_value={"access_token": "local-mock"}) as send:
            with self.assertRaises(urllib.error.HTTPError) as rejected:
                urlopen(waitlist.REDIRECT + "?state=wrong&code=demo", timeout=3)
            rejected.exception.close()
            send.assert_not_called()
            with urlopen(waitlist.REDIRECT + "?code=demo&state=" + fields["state"][0], timeout=3) as resp:
                self.assertIn(b"connected", resp.read())
            form = parse_qs(send.call_args.args[0].data.decode())
            self.assertEqual(form["redirect_uri"], fields["redirect_uri"])
            self.assertIn("code_verifier", form)
        status = asyncio.run(self.plugin.waitlist(account, "status", []))
        self.assertTrue(status["linked"])
        self.assertNotIn("local-mock", str(status))

    def test_waitlist_scopes_refresh_and_explicit_writes(self):
        from py_modules import waitlist
        link = self.plugin._waitlist
        account = "76561198000000001"
        link.save(account, {"client": "client", "access": "old", "expires": 0, "refresh": "refresh"})
        self.assertFalse(link.request("76561198000000002", "status", [])["linked"])
        with mock.patch.object(waitlist, "fetch", side_effect=[{"access_token": "new"}, [], None, None]) as send:
            self.assertTrue(link.request(account, "auto", ["id"])["skipped"])
            send.assert_not_called()
            self.assertEqual(link.request(account, "list", []), {"items": []})
            self.assertEqual(send.call_args.args[0].get_header("Authorization"), "Bearer new")
            link.request(account, "add", ["id"])
            self.assertEqual(send.call_args.args[0].get_method(), "PUT")
            self.assertEqual(json.loads(send.call_args.args[0].data), ["id"])
            link.request(account, "remove", ["id"])
            self.assertEqual(send.call_args.args[0].get_method(), "DELETE")
        link.request(account, "unlink", [])
        self.assertFalse(link.request(account, "status", [])["linked"])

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

    def test_account_documents_survive_cache_clear_restart_and_reject_stale_writes(self):
        account = "76561198000000001"
        read = lambda kind: asyncio.run(self.plugin.get_user_data(account, kind))
        save = lambda kind, rev, data: asyncio.run(self.plugin.save_user_data(account, kind, rev, data))
        self.assertEqual(read("alerts"), {"revision": 0})
        self.assertTrue(save("alerts", 0, [{"appId": 42}])["saved"])
        self.assertFalse(save("alerts", 0, [])["saved"])
        groups = {"groups": [{"name": "Co-op", "appIds": [42]}], "presets": []}
        self.assertTrue(save("organizer", 0, groups)["saved"])
        self.assertEqual(asyncio.run(self.plugin.get_user_data("76561198000000002", "alerts")), {"revision": 0})
        asyncio.run(self.plugin.clear_cache())
        asyncio.run(self.plugin.reset_settings())
        asyncio.run(self.plugin._unload())
        self.plugin = main.Plugin()
        self.assertEqual(read("organizer")["data"], groups)
        self.assertEqual(read("alerts")["data"], [{"appId": 42}])
        self.assertTrue(save("alerts", 1, [])["saved"])
        self.assertFalse(save("alerts", 1, [{"appId": 1}])["saved"])
        self.assertEqual(read("alerts"), {"revision": 2, "data": []})
        for bad in ("local", "", "../test", 42):
            with self.assertRaises(ValueError):
                asyncio.run(self.plugin.get_user_data(bad, "alerts"))
        with self.assertRaises(ValueError):
            save("unknown", 0, [])
        with self.assertRaises(ValueError):
            save("organizer", 1, {"groups": []})

    def test_invalid_profile_source_rejected_before_lookup(self):
        with mock.patch.object(self.plugin._store_pool, "run") as worker:
            for source in ("unexpected", None, []):
                with self.assertRaisesRegex(ValueError, "Unknown profile source"):
                    asyncio.run(self.plugin.get_game_profile(42, "GB", source))
            worker.assert_not_called()
        self.assertFalse(self.plugin._profile_cache)

    def test_settings_failed_writes_preserve_disk_and_memory(self):
        original = asyncio.run(self.plugin.save_settings({"country": "GB", "itadApiKey": "original"}))
        path = self.plugin.settings_path
        for failure in ("fsync", "replace"):
            with self.subTest(failure=failure), mock.patch.object(main.os, failure, side_effect=OSError("disk error")):
                with self.assertRaises(OSError):
                    asyncio.run(self.plugin.save_settings({"country": "US"}))
                with self.assertRaises(OSError):
                    asyncio.run(self.plugin.reset_settings())
                with self.assertRaises(OSError):
                    self.plugin._persist_key_from_lan_setup("replacement")
                self.assertEqual(asyncio.run(self.plugin.get_settings()), original)
                self.assertEqual(json.loads(path.read_text(encoding="utf-8")), original)
                self.assertFalse(list(path.parent.glob(".settings-*.tmp")))
        asyncio.run(self.plugin.save_settings({"country": "CA"}))
        self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["country"], "CA")

    def test_itad_key_verification_keeps_key_out_of_url_and_errors(self):
        key = "private-test-value"
        with mock.patch.object(self.plugin, "_http_post_json", return_value={"prices": []}) as post:
            self.assertTrue(asyncio.run(self.plugin.test_itad_key(key))["ok"])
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

    def test_game_profile_streams_features_and_cache(self):
        base = "https://video.akamai.steamstatic.com/"
        movie = {"name": "Demo", "highlight": True, "dash_av1": base + "a.mpd",
                 "dash_h264": base + "b.mpd", "thumbnail": base + "cover.jpg"}
        info = {"movies": [{"mp4": {"480": base + "clip.mp4"}}, movie,
                           {"dash_h264": "https://fake.steamstatic.com.example.org/clip.mpd"}],
                "screenshots": [{"path_full": base + "1.jpg", "path_thumbnail": base + "thumb.jpg"}, {"path_full": "file:///bad"}],
                "categories": [{"id": 22, "description": "Steam Achievements"},
                               {"id": 9, "description": "Co-op"}],
                "genres": [{"description": "RPG"}], "short_description": "A &amp; B"}
        with mock.patch.object(self.plugin, "_http_get_json", return_value={"42": {"data": info}}) as fetch:
            data = asyncio.run(self.plugin.get_game_profile(42, "GB", "media"))
            self.assertEqual(len(data["trailers"]), 2)
            self.assertEqual(data["trailers"][0]["sources"], [base + "b.mpd", base + "a.mpd"])
            self.assertEqual(data["screenshots"], [base + "1.jpg"])
            self.assertEqual(data["thumbnails"], [base + "thumb.jpg"])
            self.assertEqual(data["features"][0], "Co-op")
            self.assertEqual(data["description"], "A & B")
            self.assertEqual(data["genres"], ["RPG"])
            asyncio.run(self.plugin.get_game_profile(42, "GB", "media"))
            self.assertEqual(fetch.call_count, 1)
            asyncio.run(self.plugin.get_game_profile(42, "US", "media"))
            self.assertEqual(fetch.call_count, 2)
            asyncio.run(self.plugin.clear_cache())
            asyncio.run(self.plugin.get_game_profile(42, "GB", "media"))
            self.assertEqual(fetch.call_count, 3)

    def test_profile_sources_fail_independently(self):
        get = lambda source: asyncio.run(self.plugin.get_game_profile(42, "GB", source))
        deck = {"results": {"resolved_category": 2, "resolved_items": [
            {"loc_token": "#SteamDeckVerified_TestResult_LauncherInteractionIssues", "display_type": 2}]}}
        with mock.patch.object(self.plugin, "_http_get_json", side_effect=[
                OSError(), deck, {"tier": "gold", "total": 52}]):
            self.assertEqual(get("media"), {})
            self.assertIn("Launcher", get("deck")["checks"][0]["text"])
            self.assertEqual(get("proton"), {"tier": "Gold", "total": 52})
        with mock.patch.object(self.plugin, "_http_get_text", return_value='<a class="app_tag">Indie</a>'):
            self.assertEqual(get("tags"), {"tags": ["Indie"]})
        with self.assertRaises(ValueError):
            asyncio.run(self.plugin.get_game_profile(-1, "GB", "media"))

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
        stale = time.time() - main.HLTB_CACHE_TTL_SECONDS - 1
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
            main.extract_steam_app_ids_from_shop_ids(["sub/1", "app/217490", "app/49520", "app/217490"]),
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

    def test_http_pool_keepalive_gzip_and_error_handling(self):
        import gzip
        import http.server
        import threading

        seen_ports = []

        class _Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format, *args):
                return

            def do_GET(self):
                seen_ports.append(self.client_address[1])
                if self.path == "/gzip":
                    payload = gzip.compress(b'{"hello":"world","ok":true}')
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Encoding", "gzip")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                elif self.path == "/404":
                    body = b"not found"
                    self.send_response(404)
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    body = b'{"plain":1}'
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        t = threading.Thread(target=srv.serve_forever, daemon=True)
        t.start()
        try:
            base = f"http://127.0.0.1:{srv.server_address[1]}"
            r1 = self.plugin._http_get_json(f"{base}/gzip")
            r2 = self.plugin._http_get_json(f"{base}/plain")
            self.assertEqual(r1, {"hello": "world", "ok": True})
            self.assertEqual(r2, {"plain": 1})
            # Both requests should reuse the same keep-alive TCP socket
            self.assertEqual(len(seen_ports), 2)
            self.assertEqual(seen_ports[0], seen_ports[1])

            with self.assertRaises(urllib.error.HTTPError) as ctx:
                self.plugin._http_get_json(f"{base}/404")
            self.assertEqual(ctx.exception.code, 404)
            ctx.exception.close()
        finally:
            srv.shutdown()
            srv.server_close()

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
        self.plugin._write_itad_id_cache({aid: f"gid-{aid}" for aid in big_ids})
        with self.plugin._mem_lock:
            self.plugin._itad_id_mem.clear()
        reloaded = self.plugin._read_itad_id_cache(big_ids)
        self.assertEqual(len(reloaded), len(big_ids))
        self.assertEqual(reloaded[649], "gid-649")

    def test_preload_discards_hltb_config_when_cleared_during_decode(self):
        cache = self.plugin._cache
        self.plugin._ensure_initialized()
        self.plugin._write_store_cache([{"appId": 42, "controllerSupport": "full"}], "US")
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
        self.plugin._write_store_cache(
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
        self.plugin._write_itad_id_cache({413150: "gid-stardew"})
        self.plugin._write_metacritic_cache(413150, 89, "https://mc/stardew")
        asyncio.run(self.plugin.ignore_app(999, "not_interested"))

        # Fresh Plugin instance calling _main() should preload SQLite into L1 RAM
        plugin2 = main.Plugin()
        try:
            asyncio.run(plugin2._main())
            with plugin2._mem_lock:
                self.assertIn((413150, "US"), plugin2._store_mem)
                self.assertEqual(plugin2._itad_id_mem.get(413150)[0], "gid-stardew")
                self.assertEqual(plugin2._mc_mem.get(413150)[0]["score"], 89)
                self.assertIn(999, plugin2._ignored_mem or set())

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
        self.plugin._write_store_cache(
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

    def test_cache_rollback_l1_after_commit_and_preload_lru_order(self):
        import sqlite3 as _sqlite3
        import time as _time

        # Failing SQLite batch rolls back cleanly and never publishes failed rows to L1
        with self.plugin._db_lock:
            self.plugin._cache._db_conn.execute(
                "CREATE TRIGGER fail_second_store BEFORE INSERT ON store_items "
                "WHEN NEW.app_id = 2 BEGIN SELECT RAISE(ABORT, 'disk full'); END"
            )
            self.plugin._cache._db_conn.commit()
        try:
            with self.assertRaises(_sqlite3.IntegrityError):
                self.plugin._write_store_cache(
                    [
                        {"appId": 1, "name": "One", "controllerSupport": "full"},
                        {"appId": 2, "name": "Two", "controllerSupport": "full"},
                    ],
                    "US",
                )
            with self.plugin._db_lock:
                self.assertFalse(self.plugin._cache._db_conn.in_transaction)
            with self.plugin._mem_lock:
                self.assertNotIn((1, "US"), self.plugin._store_mem)
                self.assertNotIn((2, "US"), self.plugin._store_mem)
            # Subsequent write must not commit the failed row 1
            self.plugin._write_store_cache(
                [{"appId": 3, "name": "Three", "controllerSupport": "full"}], "US"
            )
            with self.plugin._db_lock:
                rows = [
                    r[0]
                    for r in self.plugin._cache._db_conn.execute(
                        "SELECT app_id FROM store_items ORDER BY app_id"
                    ).fetchall()
                ]
            self.assertEqual(rows, [3])
        finally:
            with self.plugin._db_lock:
                self.plugin._cache._db_conn.execute("DROP TRIGGER IF EXISTS fail_second_store")
                self.plugin._cache._db_conn.commit()

        # Startup preload preserves LRU order (older evicted before newer)
        now = _time.time()
        with self.plugin._db_lock:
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

    def test_http_pool_malformed_urls_raise_url_error_before_connecting(self):
        pool = self.plugin._http_pool
        for url in ("https://example.com:bad/", "https://example.com:70000/", "https://[invalid/"):
            with self.subTest(initial=url), mock.patch.object(pool, "_borrow") as borrow:
                with self.assertRaises(urllib.error.URLError):
                    pool.request("GET", url)
                borrow.assert_not_called()

            conn = mock.Mock()
            conn.getresponse.return_value = mock.Mock(status=302, headers={"Location": url}, will_close=True)
            with self.subTest(redirect=url), mock.patch.object(pool, "_borrow", return_value=(conn, False)) as borrow:
                with self.assertRaises(urllib.error.URLError):
                    pool.request("GET", "https://example.com/")
                borrow.assert_called_once()

    def test_http_pool_timeout_post_incomplete_read_and_redirect_headers(self):
        import http.client as _hc
        import email.message as _em

        pool = main.HttpConnectionPool(self.plugin._ssl_ctx)

        # 1. TimeoutError on reused POST does not retry and closes connection
        fake_conn = mock.MagicMock()
        fake_conn.sock = object()
        fake_conn.getresponse.side_effect = TimeoutError("timed out")
        pool._release(("https", "example.com", 443), fake_conn)
        with self.assertRaises(TimeoutError):
            pool.request("POST", "https://example.com/submit", body=b"{}")
        self.assertEqual(fake_conn.request.call_count, 1)
        self.assertEqual(fake_conn.close.call_count, 1)

        # 2. IncompleteRead closes connection cleanly
        fake_conn2 = mock.MagicMock()
        fake_conn2.sock = object()
        fake_resp2 = mock.MagicMock()
        fake_resp2.read.side_effect = _hc.IncompleteRead(b"part")
        fake_conn2.getresponse.return_value = fake_resp2
        with mock.patch.object(pool, "_borrow", return_value=(fake_conn2, False)):
            with self.assertRaises(_hc.IncompleteRead):
                pool.request("GET", "https://example.com/stream")
        self.assertEqual(fake_conn2.close.call_count, 1)

        # 3. Cross-origin 303 POST->GET redirect strips auth and body headers
        sent = []

        def make_conn(_key):
            c = mock.MagicMock()
            c.sock = object()

            def do_req(method, target, body=None, headers=None):
                sent.append((method, target, body, dict(headers or {})))

            c.request.side_effect = do_req
            r = mock.MagicMock()
            r.will_close = False
            hdrs = _em.Message()
            if len(sent) == 0:
                r.status = 303
                r.reason = "See Other"
                hdrs["Location"] = "https://other.example.net/final"
                r.headers = hdrs
                r.read.return_value = b""
            else:
                r.status = 200
                r.reason = "OK"
                r.headers = hdrs
                r.read.return_value = b"ok"
            c.getresponse.return_value = r
            return c, False

        with mock.patch.object(pool, "_borrow", side_effect=make_conn):
            out = pool.request(
                "POST",
                "https://origin.example.com/start",
                body=b'{"a":1}',
                headers={"Authorization": "Bearer secret", "Content-Type": "application/json"},
            )
        self.assertEqual(out, b"ok")
        self.assertEqual(sent[1][0], "GET")
        self.assertIsNone(sent[1][2])
        lowered = {k.lower() for k in sent[1][3]}
        self.assertNotIn("authorization", lowered)
        self.assertNotIn("content-type", lowered)

    def test_read_only_post_retries_only_a_stale_pooled_socket_once(self):
        import http.client as hc

        pool = self.plugin._http_pool
        url = "https://example.com/search"
        for error in (hc.RemoteDisconnected(), ConnectionResetError(), BrokenPipeError()):
            with self.subTest(error=type(error).__name__):
                stale, fresh = mock.MagicMock(), mock.MagicMock()
                stale.getresponse.side_effect = error
                fresh.getresponse.return_value = mock.Mock(
                    status=200, headers={}, will_close=True, read=lambda: b'{"data":[]}'
                )
                with mock.patch.object(pool, "_borrow", return_value=(stale, True)) as borrow, \
                        mock.patch.object(pool, "_connect", return_value=fresh) as connect:
                    self.assertEqual(self.plugin._http_post_json(url, {"id": 1}), {"data": []})
                borrow.assert_called_once()
                connect.assert_called_once()
                stale.close.assert_called_once()
                fresh.request.assert_called_once_with(*stale.request.call_args.args, **stale.request.call_args.kwargs)

        for reused, opt_in, error in (
            (True, False, hc.RemoteDisconnected()),
            (False, True, ConnectionResetError()),
            (True, True, TimeoutError()),
            (True, True, hc.IncompleteRead(b"part")),
        ):
            conn = mock.MagicMock()
            conn.getresponse.side_effect = error
            with mock.patch.object(pool, "_borrow", return_value=(conn, reused)), \
                    mock.patch.object(pool, "_connect") as connect:
                with self.assertRaises(type(error)):
                    pool.post_json(url, {}, retry_stale=opt_in)
                connect.assert_not_called()
                conn.close.assert_called_once()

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

    def test_cache_writer_holds_db_lock_for_l1_publish_nonblocking_clear_and_permanent_hltb_http_400(self):
        import threading as _threading
        import time as _time

        # 1. Cache writer publishes to L1 while still holding _db_lock so clear_caches cannot interleave
        observed_db_locked = []
        orig_store_mem = self.plugin._cache.store_mem

        class SpyLRU(main.BoundedLRUDict):
            def __setitem__(self_lru, key, value):
                observed_db_locked.append(self.plugin._db_lock.locked())
                super().__setitem__(key, value)

        self.plugin._cache.store_mem = SpyLRU(16)
        try:
            self.plugin._write_store_cache(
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

    def test_stale_hltb_fallback_preserves_transient_retry_metadata(self):
        cache = self.plugin._cache
        db = cache._db_conn
        cache.write_hltb_batch([
            (801, "Alpha", {"status": "ok", "mainHours": 10}),
            (802, "Beta", {"status": "ok", "mainHours": 20}),
            (803, "Gamma", {"status": "ok", "mainHours": 30}),
        ])
        stale_ts = time.time() - main.HLTB_CACHE_TTL_SECONDS - 10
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
                    raise urllib.error.HTTPError(url, 500, "Server Error", {}, None)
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

    def test_steam_and_metacritic_reviews_parsing_caching_and_validation(self):
        # BBCode cleaning and Metacritic URL slug validation
        cleaned = main.clean_steam_bbcode("[h1]Great[/h1][b]Fun[/b] [url=https://ex.com]link[/url][list][*]One[*]Two[/list][spoiler]Boss dies[/spoiler]")
        self.assertIn("Great", cleaned)
        self.assertIn("Fun link", cleaned)
        self.assertIn("• One", cleaned)
        self.assertIn("[Spoiler: Boss dies]", cleaned)
        self.assertEqual(
            main.extract_metacritic_slug("https://www.metacritic.com/game/pc/stardew-valley?ftag=MCD-06-10aaa1f"),
            "stardew-valley",
        )
        self.assertEqual(
            main.extract_metacritic_slug("https://www.metacritic.com/game/elden-ring/critic-reviews/?platform=pc"),
            "elden-ring",
        )
        self.assertIsNone(main.extract_metacritic_slug("https://evil.example/game/pc/hades"))
        self.assertIsNone(main.extract_metacritic_slug("http://www.metacritic.com/game/pc/hades"))

        with self.assertRaises(ValueError):
            asyncio.run(self.plugin.get_steam_reviews(0))
        with self.assertRaises(ValueError):
            asyncio.run(self.plugin.get_metacritic_reviews(-5))

        # Steam reviews fetch, Deck filter, cursor pagination, and cache reuse
        steam_calls = []

        def fake_steam_json(url):
            steam_calls.append(url)
            qs = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            if "IUserReviewsService/GetAppReviews" in url:
                cursor = (qs.get("cursor") or [""])[0]
                if cursor == "page2":
                    return {
                        "response": {
                            "query_summary": {"total_positive": 90, "total_negative": 10, "total_reviews": 100},
                            "reviews": [
                                {
                                    "recommendationid": "r2",
                                    "voted_up": False,
                                    "review": "Too short",
                                    "timestamp_created": 1700000100,
                                    "votes_up": 3,
                                    "votes_funny": 0,
                                    "author": {"playtime_forever": 120, "playtime_at_review": 60},
                                    "primarily_steam_deck": True,
                                }
                            ],
                            "cursor": "page2",
                        }
                    }
                return {
                    "response": {
                        "query_summary": {
                            "review_score_desc": "Very Positive",
                            "total_positive": 90,
                            "total_negative": 10,
                            "total_reviews": 100,
                        },
                        "reviews": [
                            {
                                "recommendationid": "r1",
                                "voted_up": True,
                                "review": "[b]Runs great on Deck![/b]",
                                "timestamp_created": 1700000000,
                                "votes_up": 42,
                                "votes_funny": 5,
                                "author": {"playtime_forever": 600, "playtime_at_review": 300},
                                "primarily_steam_deck": True,
                                "written_during_early_access": True,
                            }
                        ],
                        "cursor": "page2",
                    }
                }
            # Fallback Steam appdetails metacritic URL resolution
            return {
                "413150": {
                    "success": True,
                    "data": {"metacritic": {"score": 89, "url": "https://www.metacritic.com/game/pc/stardew-valley"}},
                }
            }

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_steam_json):
            p1 = asyncio.run(self.plugin.get_steam_reviews(413150, "top", "all", True, ""))
            p1_cached = asyncio.run(self.plugin.get_steam_reviews(413150, "top", "all", True, ""))
            p2 = asyncio.run(self.plugin.get_steam_reviews(413150, "top", "all", True, p1["cursor"]))

        self.assertEqual(p1["status"], "ok")
        self.assertEqual(p1, p1_cached)
        self.assertEqual(len(steam_calls), 2)
        self.assertIn("filter=3", steam_calls[0])
        self.assertIn("primarily_steam_deck=1", steam_calls[0])
        self.assertEqual(p1["summary"]["percentPositive"], 90)
        self.assertEqual(p1["reviews"][0]["text"], "Runs great on Deck!")
        self.assertEqual(p1["reviews"][0]["playtimeHours"], 10.0)
        self.assertTrue(p1["reviews"][0]["steamDeck"])
        self.assertTrue(p1["hasMore"])
        self.assertFalse(p2["hasMore"])
        self.assertEqual(p2["reviews"][0]["recommended"], False)

        # Metacritic critic & user __NUXT_DATA__ parsing + fallback URL lookup via appdetails
        critic_nuxt = [
            {"url": 1, "max": 2, "score": 3, "reviewCount": 4, "positiveCount": 5, "neutralCount": 6, "negativeCount": 7, "sentiment": 8},
            "/game/stardew-valley/critic-reviews/?platform=pc",
            100,
            89,
            32,
            29,
            1,
            0,
            "Generally favorable",
            {"quote": 10, "score": 11, "url": 12, "date": 13, "author": 14, "publicationName": 15, "platform": 16},
            "A timeless farming RPG.",
            95,
            "https://reviews.example/stardew",
            "2016-03-07",
            "Jane Critic",
            "PC Gamer",
            "PC",
        ]
        user_nuxt = [
            {"url": 1, "max": 2, "score": 3, "reviewCount": 4, "positiveCount": 5, "neutralCount": 6, "negativeCount": 7, "sentiment": 8},
            "/game/stardew-valley/user-reviews/?platform=pc",
            10,
            8.8,
            500,
            450,
            30,
            20,
            "Generally favorable",
            {"quote": 10, "score": 11, "date": 12, "author": 13, "spoiler": 14, "platform": 15},
            "Secret ending is amazing!",
            9,
            "2026-01-10",
            "DeckPlayer",
            True,
            "PC",
        ]
        mc_calls = []

        def fake_mc_text(url):
            mc_calls.append(url)
            payload = user_nuxt if "/user-reviews/" in url else critic_nuxt
            return f'<html><script id="__NUXT_DATA__" type="application/json">{json.dumps(payload)}</script></html>'

        with mock.patch.object(self.plugin, "_http_get_json", side_effect=fake_steam_json), \
                mock.patch.object(self.plugin, "_http_get_text", side_effect=fake_mc_text):
            mc_c = asyncio.run(self.plugin.get_metacritic_reviews(413150, "", "critic", "all"))
            mc_c_cached = asyncio.run(self.plugin.get_metacritic_reviews(413150, "", "critic", "all"))
            mc_u = asyncio.run(self.plugin.get_metacritic_reviews(413150, mc_c["pageUrl"], "user", "positive"))

        self.assertEqual(mc_c["status"], "ok")
        self.assertEqual(mc_c, mc_c_cached)
        self.assertEqual(mc_c["summary"]["score"], 89)
        self.assertEqual(mc_c["reviews"][0]["source"], "PC Gamer")
        self.assertEqual(mc_c["reviews"][0]["url"], "https://reviews.example/stardew")
        self.assertEqual(mc_u["status"], "ok")
        self.assertEqual(mc_u["summary"]["score"], 8.8)
        self.assertEqual(mc_u["reviews"][0]["source"], "DeckPlayer")
        self.assertTrue(mc_u["reviews"][0]["spoiler"])
        self.assertIn("filter=Positive+Reviews", mc_calls[-1])


if __name__ == "__main__":
    unittest.main()
