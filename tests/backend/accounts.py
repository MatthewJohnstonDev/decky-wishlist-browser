import asyncio
import json
from pathlib import Path
from unittest import mock

from .support import PluginTestCase, main


class AccountDataTest(PluginTestCase):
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
