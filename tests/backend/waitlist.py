import asyncio
import json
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
