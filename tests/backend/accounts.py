import asyncio
import json
from pathlib import Path
from unittest import mock

from .support import PluginTestCase, main


class AccountDataTest(PluginTestCase):
    def test_startup_removes_only_waitlist_credentials_left_by_the_removed_sync(self):
        directory = Path(self.tmpdir.name) / "legacy-settings"
        directory.mkdir()
        tokens = directory / "waitlist-76561198000000001.json"
        tokens.write_text('{"access": "private-token", "refresh": "private-refresh"}')
        keep = [directory / "settings.json", directory / "waitlist-notes.json", directory / "waitlist-1.json"]
        for path in keep:
            path.write_text("{}")
        self.assertEqual(main.remove_waitlist_credentials(directory), 1)
        self.assertFalse(tokens.exists())
        self.assertTrue(all(path.exists() for path in keep))
        self.assertEqual(main.remove_waitlist_credentials(directory), 0)

    def test_backups_are_portable_account_bound_and_credential_free(self):
        account = "76561198000000001"
        def run(op, name="", digest=""):
            return main.backup(self.plugin, self.tmpdir.name, account, op, name, digest)
        self.plugin._settings.update(itadApiKey="private-key", cardsPerRow=4)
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

    def test_saving_keeps_a_settings_file_that_could_not_be_loaded(self):
        path = self.plugin.settings_path
        kept = lambda: sorted(path.parent.glob("settings.damaged-*.json"))
        for damaged in (b'{"itadApiKey": "private-key", "cardsPerRow": 4', b"\xff\xfe", b"[]", b""):
            with self.subTest(damaged=damaged):
                path.write_bytes(damaged)
                self.plugin._load_settings_from_disk()
                self.assertEqual(asyncio.run(self.plugin.get_settings()), main.DEFAULT_SETTINGS)
                self.assertEqual(path.read_bytes(), damaged, "loading leaves the file for the next start")
                self.assertFalse(kept())

                # If the old file can't be kept, the save fails instead of replacing it.
                with mock.patch.object(main.os, "replace", side_effect=OSError("disk error")):
                    with self.assertRaises(OSError):
                        asyncio.run(self.plugin.save_settings({"cardsPerRow": 2}))
                self.assertEqual(path.read_bytes(), damaged)

                asyncio.run(self.plugin.save_settings({"cardsPerRow": 2}))
                asyncio.run(self.plugin.save_settings({"country": "GB"}))
                copy, = kept()
                self.assertEqual(copy.read_bytes(), damaged)
                saved = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual((saved["cardsPerRow"], saved["country"]), (2, "GB"))
                copy.unlink()

    def test_each_damaged_settings_file_is_kept_even_if_the_clock_repeats(self):
        path = self.plugin.settings_path
        damaged = [b"{first", b"{second", b"{third"]
        saves = [lambda: self.plugin.save_settings({"country": "GB"}), self.plugin.reset_settings,
                 lambda: self.plugin.save_settings({"country": "US"})]
        with mock.patch.object(main.time, "time", return_value=1_760_000_000.0):
            for content, save in zip(damaged, saves):
                path.write_bytes(content)
                self.plugin._load_settings_from_disk()
                asyncio.run(save())
        kept = path.parent.glob("settings.damaged-*.json")
        self.assertEqual(sorted(copy.read_bytes() for copy in kept), damaged)

    def test_replace_rolls_back_organizer_when_settings_write_fails(self):
        account = "76561198000000001"
        directory = self.plugin.settings_path.parent
        original = {"groups": [], "presets": []}
        edited = {"groups": [{"id": "1", "name": "New", "appIds": [42]}], "presets": []}
        main.document(directory, account, "organizer", 0, original)
        args = (self.plugin, self.tmpdir.name, account)
        name = main.backup(*args, "create")["created"]
        digest = main.backup(*args, "preview", name)["digest"]
        main.document(directory, account, "organizer", 1, edited)
        with mock.patch.object(self.plugin, "_save_settings_sync", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(OSError, "disk full"):
                main.backup(*args, "replace", name, digest)
        self.assertEqual(main.document(directory, account, "organizer")["data"], edited)

    def test_invalid_backup_rows_and_missing_files_fail_before_writing(self):
        account = "76561198000000001"
        args = (self.plugin, self.tmpdir.name, account)
        root = Path(main.backup(*args, "list")["directory"])
        with self.assertRaisesRegex(ValueError, "Backup not found"):
            main.backup(*args, "preview", "missing.json")
        for field, row in (("groups", None), ("presets", {"id": "1", "name": "x"}), ("feedback", 4)):
            with self.subTest(field=field):
                organizer = {"groups": [], "presets": [], field: [row]}
                (root / "invalid.json").write_text(json.dumps({
                    "account": account, "version": 2, "preferences": {}, "organizer": organizer,
                }))
                with self.assertRaises(ValueError):
                    main.backup(*args, "preview", "invalid.json")
        self.assertEqual(main.document(self.plugin.settings_path.parent, account, "organizer"), {"revision": 0})
