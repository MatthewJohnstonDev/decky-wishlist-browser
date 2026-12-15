import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from .support import main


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
