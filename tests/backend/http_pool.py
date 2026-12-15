import threading
import urllib.error
from unittest import mock

from .support import PluginTestCase, main


class HttpPoolTest(PluginTestCase):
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
