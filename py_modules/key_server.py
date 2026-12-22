from __future__ import annotations

import http.server
import json
import re
import secrets
import socket
import threading
import time
import urllib.parse
from typing import Any, Callable, Dict, Optional

KEY_SETUP_TTL_SECONDS = 300  # 5 minutes auto-shutdown


def extract_api_key_from_text(text: str) -> Optional[str]:
    """Extract a single-line printable API key from plain text or KEY=value file contents."""
    if not isinstance(text, str):
        return None
    for raw_line in text.splitlines():
        candidate = raw_line.strip()
        if not candidate or candidate.startswith("#"):
            continue
        if "=" in candidate:
            prefix, rhs = candidate.split("=", 1)
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", prefix.strip()):
                candidate = rhs.strip()
        if len(candidate) >= 2 and (
            (candidate.startswith('"') and candidate.endswith('"'))
            or (candidate.startswith("'") and candidate.endswith("'"))
        ):
            candidate = candidate[1:-1].strip()
        if len(candidate) < 8 or len(candidate) > 200:
            return None
        if any(ch.isspace() for ch in candidate):
            return None
        if not (candidate.isascii() and candidate.isprintable()):
            return None
        return candidate
    return None


def detect_lan_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = str(sock.getsockname()[0] or "").strip()
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    finally:
        try:
            sock.close()
        except Exception:
            pass
    try:
        hostname_ip = socket.gethostbyname(socket.gethostname())
        if hostname_ip and not hostname_ip.startswith("127."):
            return hostname_ip
    except Exception:
        pass
    return "127.0.0.1"


class KeySetupServer:
    """Ephemeral LAN HTTP server for QR-code ITAD API key entry with auto-shutdown timer."""

    def __init__(self, verify_key: Callable[[str], Dict[str, Any]], on_key_saved: Callable[[str], None]) -> None:
        self._verify_key = verify_key
        self._on_key_saved = on_key_saved
        self._lock = threading.Lock()
        self._server: Optional[http.server.ThreadingHTTPServer] = None
        self._url: Optional[str] = None
        self._token: Optional[str] = None
        self._expires_at: float = 0.0
        self._saved = False
        self._error: Optional[str] = None
        self._shutdown_timer: Optional[threading.Timer] = None
        self._post_save_timer: Optional[threading.Timer] = None

    def _stop_instance_sync(
        self, expected_server: Optional[http.server.ThreadingHTTPServer] = None
    ) -> None:
        with self._lock:
            srv = self._server
            if expected_server is not None and srv is not expected_server:
                return
            self._server = None
            self._url = None
            self._token = None
            self._expires_at = 0.0
            timer = self._shutdown_timer
            self._shutdown_timer = None
            post_timer = self._post_save_timer
            self._post_save_timer = None

        if timer is not None:
            try:
                timer.cancel()
            except Exception:
                pass
        if post_timer is not None:
            try:
                post_timer.cancel()
            except Exception:
                pass
        if srv is not None:
            try:
                srv.shutdown()
            except Exception:
                pass
            try:
                srv.server_close()
            except Exception:
                pass

    def stop_sync(self) -> None:
        self._stop_instance_sync(expected_server=None)

    def get_status(self) -> Dict[str, Any]:
        now = time.time()
        expired_srv: Optional[http.server.ThreadingHTTPServer] = None
        with self._lock:
            if (
                self._server is not None
                and self._expires_at > 0
                and now > self._expires_at
            ):
                expired_srv = self._server
        if expired_srv is not None:
            self._stop_instance_sync(expected_server=expired_srv)

        with self._lock:
            return {
                "running": self._server is not None,
                "url": self._url,
                "saved": self._saved,
                "error": self._error,
                "expiresAt": self._expires_at or None,
            }

    def start_sync(
        self,
        bind_host: str = "0.0.0.0",
        ttl_seconds: float = KEY_SETUP_TTL_SECONDS,
    ) -> Dict[str, Any]:
        self.stop_sync()
        manager = self
        token = secrets.token_urlsafe(16)
        expected_path = f"/{token}"
        ttl = max(0.05, float(ttl_seconds))

        class _SetupHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                return

            def _send_html(self, status: int, body_html: str) -> None:
                encoded = body_html.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(encoded)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(encoded)

            def _is_valid_token_path(self) -> bool:
                req_path = urllib.parse.urlparse(self.path).path.rstrip("/")
                return secrets.compare_digest(req_path, expected_path)

            def do_GET(self) -> None:
                if not self._is_valid_token_path():
                    self._send_html(404, "<html><body><h2>Not Found</h2></body></html>")
                    return
                page = f"""<!doctype html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Wishlist Browser - ITAD Key Setup</title>
  <style>
    body {{ font-family: system-ui, sans-serif; background: #131b26; color: #eef3f8; padding: 24px; max-width: 480px; margin: 0 auto; }}
    .card {{ background: #1c2838; padding: 20px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.12); }}
    input {{ width: 100%; padding: 12px; border-radius: 8px; border: 1px solid #456; background: #0e141c; color: #fff; font-size: 16px; box-sizing: border-box; margin: 12px 0; }}
    button {{ width: 100%; padding: 12px; border: 0; border-radius: 8px; background: #66c0f4; color: #09121a; font-size: 16px; font-weight: 700; cursor: pointer; }}
    a {{ color: #66c0f4; }}
  </style>
</head>
<body>
  <div class="card">
    <h2>IsThereAnyDeal API Key</h2>
    <p>1. Create a free API key at <a href="https://isthereanydeal.com/dev/app/" target="_blank" rel="noreferrer">isthereanydeal.com/dev/app/</a>.</p>
    <p>2. Paste it below to send directly to your Steam Deck:</p>
    <form method="POST" action="/{token}">
      <input name="apiKey" type="text" placeholder="Paste ITAD API key..." required autocomplete="off" />
      <button type="submit">Test and save to Wishlist Browser</button>
    </form>
  </div>
</body>
</html>"""
                self._send_html(200, page)

            def do_POST(self) -> None:
                if not self._is_valid_token_path():
                    self._send_html(404, "<html><body><h2>Not Found</h2></body></html>")
                    return
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    length = 0
                raw_body = self.rfile.read(min(max(0, length), 8192)).decode("utf-8", errors="replace")
                content_type = str(self.headers.get("Content-Type") or "").lower()
                raw_key = ""
                if "application/json" in content_type:
                    try:
                        parsed = json.loads(raw_body)
                        if isinstance(parsed, dict):
                            raw_key = str(parsed.get("apiKey") or parsed.get("api_key") or "")
                    except Exception:
                        raw_key = ""
                else:
                    form = urllib.parse.parse_qs(raw_body)
                    raw_key = str((form.get("apiKey") or form.get("api_key") or [""])[0])

                extracted = extract_api_key_from_text(raw_key)
                if not extracted:
                    with manager._lock:
                        manager._error = "Submitted key was invalid or empty."
                    self._send_html(
                        400,
                        "<html><body><h3>Invalid key format.</h3><p>Go back and paste a valid single-line ITAD API key.</p></body></html>",
                    )
                    return

                # The request may finish after the user has closed or replaced this server.
                try:
                    verified = manager._verify_key(extracted).get("ok")
                    with manager._lock:
                        if manager._server is not self.server or manager._saved or time.time() >= manager._expires_at:
                            self._send_html(410, "<html><body>Setup ended. Start again on your Deck.</body></html>")
                            return
                        if not verified:
                            manager._error = "Key not saved. Check the key and connection, then try again."
                        else:
                            manager._on_key_saved(extracted)
                            manager._saved = True
                            manager._error = None
                            active_srv = manager._server
                except Exception:
                    with manager._lock:
                        if manager._server is self.server:
                            manager._error = "Could not save the key. Try again."
                    self._send_html(500, "<html><body>Could not save the key. Try again.</body></html>")
                    return
                if not verified:
                    self._send_html(400, "<html><body>Key not saved. Check the key and connection, then go back and retry.</body></html>")
                    return

                self._send_html(
                    200,
                    "<html><body style='font-family:system-ui;background:#131b26;color:#eef3f8;padding:24px;'>"
                    "<h2>Saved!</h2><p>Your IsThereAnyDeal API key has been sent to Wishlist Browser. "
                    "You can close this page now.</p></body></html>",
                )
                post_timer = threading.Timer(
                    0.4, manager._stop_instance_sync, kwargs={"expected_server": active_srv}
                )
                post_timer.daemon = True
                with manager._lock:
                    if manager._server is active_srv:
                        manager._post_save_timer = post_timer
                        post_timer.start()

        class _ReusableServer(http.server.ThreadingHTTPServer):
            allow_reuse_address = True
            daemon_threads = True

        try:
            srv = _ReusableServer((bind_host, 0), _SetupHandler)
        except Exception as exc:
            with self._lock:
                self._error = f"Could not start setup server: {exc}"
            return {
                "ok": False,
                "running": False,
                "url": None,
                "saved": False,
                "error": f"Could not start setup server: {exc}",
            }

        port = int(srv.server_address[1])
        display_host = "127.0.0.1" if bind_host == "127.0.0.1" else detect_lan_ip()
        setup_url = f"http://{display_host}:{port}/{token}"
        expires_at = time.time() + ttl

        expiry_timer = threading.Timer(
            ttl, self._stop_instance_sync, kwargs={"expected_server": srv}
        )
        expiry_timer.daemon = True

        with self._lock:
            self._server = srv
            self._url = setup_url
            self._token = token
            self._expires_at = expires_at
            self._saved = False
            self._error = None
            self._shutdown_timer = expiry_timer

        expiry_timer.start()
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()

        return {
            "ok": True,
            "running": True,
            "url": setup_url,
            "saved": False,
            "error": None,
            "expiresAt": expires_at,
        }
