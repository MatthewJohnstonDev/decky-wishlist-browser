import asyncio
import json
import urllib.error
from unittest import mock

from .support import PluginTestCase, main


class ServiceHealthTest(PluginTestCase):
    def http_error(self, url, code):
        error = urllib.error.HTTPError(url, code, "Failed", {}, None)
        self.addCleanup(error.close)
        return error

    def service(self, key):
        services = asyncio.run(self.plugin.get_diagnostics())["services"]
        return next(entry for entry in services if entry["id"] == key)

    def test_requests_record_the_latest_result_and_keep_the_last_failure(self):
        url = "https://api.steampowered.com/IWishlistService/GetWishlist/v1/?steamid=76561198000000001"
        self.assertEqual(self.service("steam_api")["status"], "unused")
        with mock.patch.object(self.plugin._http_pool, "request", side_effect=[self.http_error(url, 500), b"{}", b"<html>"]):
            with self.assertRaises(urllib.error.HTTPError):
                self.plugin._http_get_json(url)
            failed = self.service("steam_api")
            self.assertEqual(failed["status"], "error")
            self.assertEqual(failed["lastError"], "HTTP 500 at /IWishlistService/GetWishlist/v1/")
            self.assertIsNone(failed["lastSuccessAt"])

            self.plugin._http_get_json(url)
            recovered = self.service("steam_api")
            self.assertEqual(recovered["status"], "ok")
            self.assertEqual(recovered["lastError"], failed["lastError"])

            with self.assertRaises(ValueError):
                self.plugin._http_get_json(url)
            self.assertIn("Unreadable response", self.service("steam_api")["lastError"])
        self.assertEqual(self.service("steam_store")["status"], "unused")

    def test_errors_are_readable_and_missing_protondb_reports_are_not_failures(self):
        itad = "https://api.isthereanydeal.com/games/prices/v3"
        proton = "https://www.protondb.com/api/v1/reports/summaries/1.json"
        for error, expected in (
            (self.http_error(itad, 403), "API key rejected (HTTP 403) at /games/prices/v3"),
            (self.http_error(itad, 429), "Rate limited (HTTP 429) at /games/prices/v3"),
            (TimeoutError(), "Timed out at /games/prices/v3"),
            (urllib.error.URLError("offline"), "Connection failed at /games/prices/v3"),
        ):
            with self.subTest(expected), mock.patch.object(self.plugin._http_pool, "request", side_effect=error):
                with self.assertRaises(OSError):
                    self.plugin._http_post_json(itad, [])
                self.assertEqual(self.service("itad")["lastError"], expected)
        with mock.patch.object(self.plugin._http_pool, "request", side_effect=self.http_error(proton, 404)):
            self.assertEqual(asyncio.run(self.plugin.get_game_profile(1, "US", "proton")), {})
        self.assertEqual(self.service("protondb")["status"], "ok")

    def test_changed_hltb_api_is_an_error_instead_of_a_missing_game(self):
        client = self.plugin._hltb
        client._set_config(("https://howlongtobeat.com/api/search", None, main.time.time()))
        games = [{"appId": 7, "name": "Celeste"}]
        fetch = lambda: asyncio.run(self.plugin.fetch_hltb_batch(games))["results"]["7"]["status"]
        with mock.patch.object(client, "_http_post_json", return_value={"games": []}):
            self.assertEqual(fetch(), "error")
        self.assertEqual(self.service("hltb")["status"], "error")
        self.assertIn("site may have changed", self.service("hltb")["lastError"])
        asyncio.run(self.plugin.clear_cache())
        client._set_config(("https://howlongtobeat.com/api/search", None, main.time.time()))
        with mock.patch.object(client, "_http_post_json", return_value={"data": []}):
            self.assertEqual(fetch(), "not_found")
        self.assertEqual(self.service("hltb")["status"], "ok")

    def test_changed_metacritic_page_is_an_error_and_is_not_cached(self):
        url = "https://www.metacritic.com/game/celeste/"
        fetch = lambda: asyncio.run(self.plugin.get_metacritic_reviews(504230, url))
        summary = [{"url": 1, "max": 2, "score": 3, "positiveCount": 3, "negativeCount": 4},
                   "/game/celeste/critic-reviews/", 100, 94, 0]
        page = f'<script id="__NUXT_DATA__">{json.dumps(summary)}</script>'
        with mock.patch.object(self.plugin, "_http_get_text", side_effect=["<html></html>", page]):
            changed = fetch()
            self.assertEqual(changed["status"], "error")
            self.assertNotIn("failure", changed)
            self.assertIn("site may have changed", self.service("metacritic")["lastError"])
            self.assertEqual(fetch()["summary"]["score"], 94)
        self.assertEqual(self.service("metacritic")["status"], "ok")
