import asyncio
import json
import urllib.error
from unittest import mock

from .support import PluginTestCase, main
from py_modules.reviews import clean_steam_bbcode


class GameDetailsTest(PluginTestCase):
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

    def test_steam_and_metacritic_reviews_parsing_caching_and_validation(self):
        # BBCode cleaning and Metacritic URL slug validation
        cleaned = clean_steam_bbcode("[h1]Great[/h1][b]Fun[/b] [url=https://ex.com]link[/url][list][*]One[*]Two[/list][spoiler]Boss dies[/spoiler]")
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
