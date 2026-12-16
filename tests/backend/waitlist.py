import asyncio
import json
import threading
from concurrent.futures import ThreadPoolExecutor
import urllib.error
from unittest import mock

from .support import PluginTestCase


class WaitlistTest(PluginTestCase):
    def test_oauth_callback_accepts_only_the_pending_link(self):
        from py_modules import waitlist
        from urllib.parse import parse_qs, urlsplit
        from urllib.request import urlopen
        account = "76561198000000001"
        auth = asyncio.run(self.plugin.waitlist(account, "link", ["example", ""]))
        fields = parse_qs(urlsplit(auth["url"]).query)
        self.assertEqual(fields["code_challenge_method"], ["S256"])
        self.assertEqual(fields["scope"], ["wait_read wait_write"])
        with mock.patch.object(self.plugin._http_pool, "request", return_value=b'{"access_token":"local-mock"}') as send:
            with self.assertRaises(urllib.error.HTTPError) as rejected:
                urlopen(waitlist.REDIRECT + "?state=wrong&code=demo", timeout=3)
            rejected.exception.close()
            send.assert_not_called()
            with urlopen(waitlist.REDIRECT + "?code=demo&state=" + fields["state"][0], timeout=3) as resp:
                self.assertIn(b"connected", resp.read())
            self.assertEqual(send.call_args.args, ("POST", waitlist.AUTH + "token/"))
            self.assertEqual(send.call_args.kwargs["max_redirects"], 0)
            self.assertEqual(send.call_args.kwargs["headers"]["Content-Type"], "application/x-www-form-urlencoded")
            form = parse_qs(send.call_args.kwargs["body"].decode())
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
        with mock.patch.object(self.plugin._http_pool, "request", side_effect=[b'{"access_token":"new"}', b"[]", b"", b""]) as send:
            self.assertTrue(link.request(account, "auto", ["id"])["skipped"])
            send.assert_not_called()
            self.assertEqual(link.request(account, "list", []), {"items": []})
            self.assertEqual(send.call_args.kwargs["headers"]["Authorization"], "Bearer new")
            self.assertEqual(send.call_args.args, ("GET", waitlist.API))
            self.assertEqual(send.call_args.kwargs["max_redirects"], 0)
            link.request(account, "add", ["id"])
            self.assertEqual(send.call_args.args[0], "PUT")
            self.assertEqual(json.loads(send.call_args.kwargs["body"]), ["id"])
            link.request(account, "remove", ["id"])
            self.assertEqual(send.call_args.args[0], "DELETE")
        link.request(account, "unlink", [])
        self.assertFalse(link.request(account, "status", [])["linked"])

    def test_cancel_allows_immediate_relink_and_rejects_late_callback(self):
        from urllib.parse import parse_qs, urlsplit
        from urllib.request import urlopen
        from py_modules.waitlist import REDIRECT

        link = self.plugin._waitlist
        account = "76561198000000001"
        started = threading.Event()
        release = threading.Event()

        def exchange(*args, **kwargs):
            started.set()
            release.wait(5)
            return b'{"access_token":"cancelled"}'

        def callback(state):
            with urlopen(REDIRECT + "?code=test&state=" + state, timeout=5) as response:
                return response.read()

        for _ in range(3):
            link.request(account, "link", ["client", ""])
            link.request(account, "unlink", [])
        url = link.request(account, "link", ["client", ""])["url"]
        state = parse_qs(urlsplit(url).query)["state"][0]
        with mock.patch.object(self.plugin._http_pool, "request", side_effect=exchange), ThreadPoolExecutor() as pool:
            pending = pool.submit(callback, state)
            try:
                self.assertTrue(started.wait(2))
                link.request(account, "unlink", [])
                link.request(account, "link", ["second", ""])
            finally:
                release.set()
            self.assertIn(b"cancelled", pending.result())
            self.assertEqual(link.request(account, "status", []), {
                "pending": True, "linked": False, "failed": False, "auto": False,
            })

    def test_slow_refresh_allows_status_and_unlink_without_recreating_credentials(self):
        link = self.plugin._waitlist
        account = "76561198000000001"
        link.save(account, {"client": "client", "access": "old", "expires": 0, "refresh": "refresh"})
        started = threading.Event()
        release = threading.Event()

        def refresh(*args, **kwargs):
            started.set()
            release.wait(5)
            return b'{"access_token":"new"}'

        with mock.patch.object(self.plugin._http_pool, "request", side_effect=refresh) as send, ThreadPoolExecutor() as pool:
            pending = pool.submit(link.request, account, "list", [])
            try:
                self.assertTrue(started.wait(2))
                self.assertTrue(pool.submit(link.request, account, "status", []).result(2)["linked"])
                pool.submit(link.request, account, "unlink", []).result(2)
            finally:
                release.set()
            self.assertEqual(pending.result(), {"unlinked": True})
            send.assert_called_once()
            self.assertFalse(link.path(account).exists())

    def test_rpc_sends_only_complete_deduplicated_matches(self):
        account = "76561198000000001"
        with mock.patch.object(self.plugin, "_itad_ids") as lookup, mock.patch.object(
            self.plugin._waitlist, "request", return_value={"saved": True}
        ) as request:
            lookup.return_value = {1: "first", 2: None}
            result = asyncio.run(self.plugin.waitlist(account, "add", [1, 2]))
            self.assertIn("error", result)
            request.assert_not_called()
            lookup.return_value = {1: "first", 2: "first", 3: "second"}
            result = asyncio.run(self.plugin.waitlist(account, "add", [1, 2, 3]))
            self.assertTrue(result["saved"])
            request.assert_called_once_with(account, "add", ["first", "second"])

    def test_failed_token_write_preserves_previous_credentials_and_removes_temp_file(self):
        link = self.plugin._waitlist
        account = "76561198000000001"
        link.save(account, {"access": "old"})
        before = set(link.directory.iterdir())
        with mock.patch("py_modules.waitlist.os.replace", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                link.save(account, {"access": "new"})
        self.assertEqual(link.read(account), {"access": "old"})
        self.assertEqual(set(link.directory.iterdir()), before)

    def test_unlink_discards_inflight_list_response(self):
        link = self.plugin._waitlist
        account = "76561198000000001"
        link.save(account, {"access": "token", "expires": 9_999_999_999})

        def disconnect(*args, **kwargs):
            link.request(account, "unlink", [])
            return b'[{"id":"private"}]'

        with mock.patch.object(self.plugin._http_pool, "request", side_effect=disconnect):
            self.assertEqual(link.request(account, "list", []), {"unlinked": True})

    def test_expired_token_without_refresh_token_fails_without_request(self):
        link = self.plugin._waitlist
        account = "76561198000000001"
        link.save(account, {"client": "client", "access": "old", "expires": 0, "refresh": None})
        with mock.patch.object(self.plugin._http_pool, "request") as send:
            with self.assertRaises(ValueError):
                link.request(account, "list", [])
            result = asyncio.run(self.plugin.waitlist(account, "list", []))
            self.assertIn("error", result)
            send.assert_not_called()
