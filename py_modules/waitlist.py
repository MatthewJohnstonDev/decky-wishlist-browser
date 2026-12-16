"""Account-scoped ITAD OAuth. Only the short-lived callback listens on loopback."""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import socket
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

from .http_pool import HttpConnectionPool

CALLBACK_ADDRESS = ("127.0.0.1", 34827)
REDIRECT = f"http://{CALLBACK_ADDRESS[0]}:{CALLBACK_ADDRESS[1]}/callback"
AUTH = "https://isthereanydeal.com/oauth/"
API = "https://api.isthereanydeal.com/waitlist/games/v1"
METHODS = {"list": "GET", "add": "PUT", "auto": "PUT", "remove": "DELETE"}


class Waitlist:
    def __init__(self, directory: Path, pool: HttpConnectionPool) -> None:
        self.directory = directory
        self.pool = pool
        self.lock = threading.RLock()
        # Serialise refreshes and writes without blocking local status or disconnect.
        self._requests = threading.Lock()
        self._server: HTTPServer | None = None
        self.pending: str | None = None
        self.failure: str | None = None

    def path(self, account: str) -> Path:
        if not re.fullmatch("[0-9]{17}", account):
            raise ValueError("Steam sign-in required")
        return self.directory / f"waitlist-{account}.json"

    def read(self, account: str) -> dict[str, Any]:
        path = self.path(account)
        return json.loads(path.read_text("utf-8")) if path.exists() else {}

    def save(self, account: str, config: dict[str, Any]) -> None:
        path = self.path(account)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix("." + secrets.token_hex(8))
        descriptor = os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        try:
            with os.fdopen(descriptor, "w", encoding="utf-8") as output:
                json.dump(config, output)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)

    def _exchange(self, credentials: dict[str, Any], **fields: str) -> dict[str, Any]:
        form = {"client_id": credentials["client"], **fields}
        if credentials.get("secret"):
            form["client_secret"] = credentials["secret"]
        # Never redirect a token form, even when the redirect preserves the POST body.
        raw = self.pool.request(
            "POST", AUTH + "token/",
            body=urllib.parse.urlencode(form).encode(),
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            max_redirects=0,
        )
        token = json.loads(raw)
        return {
            **credentials,
            "access": token["access_token"],
            "refresh": token.get("refresh_token") or credentials.get("refresh"),
            "expires": time.time() + int(token.get("expires_in") or 3600),
        }

    def stop(self) -> None:
        with self.lock:
            if self._server is not None:
                # Wake the listener and release the port before allowing another link.
                try:
                    self._server.socket.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                self._server.server_close()
                self._server = None
            self.pending = None

    def _fail_link(self, server: HTTPServer, account: str) -> None:
        with self.lock:
            if self._server is server:
                self.failure = account
                self.stop()

    def _serve(self, server: HTTPServer, account: str) -> None:
        expiry = time.monotonic() + 300
        try:
            while self._server is server and time.monotonic() < expiry:
                server.handle_request()
        except (OSError, ValueError):
            # Closing the listening socket can interrupt select or accept.
            pass
        finally:
            self._fail_link(server, account)

    def _complete_link(
        self, server: HTTPServer, account: str, credentials: dict[str, str],
        code: str, verifier: str,
    ) -> str:
        with self.lock:
            if self._server is not server:
                return "Authorization cancelled."
        try:
            token = self._exchange(
                credentials, grant_type="authorization_code", code=code,
                code_verifier=verifier, redirect_uri=REDIRECT,
            )
            with self.lock:
                # An earlier callback may finish after cancellation and a new link.
                if self._server is not server:
                    return "Authorization cancelled."
                self.save(account, token)
                self.stop()
            return "Waitlist connected. Return to Wishlist Browser."
        except Exception:
            self._fail_link(server, account)
            return "Could not connect. Check ITAD client credentials and callback URL."

    def _begin(self, account: str, client: str, secret: str) -> str:
        if not client.strip() or self.pending:
            raise ValueError("Client ID missing or authorization in progress")
        owner = self
        credentials = {"client": client.strip(), "secret": secret.strip()}
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(56)
        digest = hashlib.sha256(verifier.encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).decode().rstrip("=")

        class Callback(BaseHTTPRequestHandler):
            timeout = 5

            def log_message(self, *args: Any) -> None:
                pass

            def do_GET(self) -> None:
                parts = urllib.parse.urlsplit(self.path)
                values = urllib.parse.parse_qs(parts.query)
                if parts.path != "/callback" or values.get("state") != [state]:
                    self.send_error(400)
                    return
                codes = values.get("code", [])
                if len(codes) != 1:
                    owner._fail_link(server, account)
                    message = "Authorization declined. Return to Wishlist Browser."
                else:
                    message = owner._complete_link(server, account, credentials, codes[0], verifier)
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.end_headers()
                self.wfile.write(message.encode())

        server = HTTPServer(CALLBACK_ADDRESS, Callback)
        server.timeout = 0.4
        self._server = server
        self.pending = account
        self.failure = None
        try:
            threading.Thread(target=self._serve, args=(server, account), daemon=True).start()
        except Exception:
            self.stop()
            raise
        return AUTH + "authorize/?" + urllib.parse.urlencode({
            "client_id": credentials["client"], "redirect_uri": REDIRECT,
            "response_type": "code", "scope": "wait_read wait_write", "state": state,
            "code_challenge": challenge, "code_challenge_method": "S256",
        })

    def _remote(self, account: str, action: str, values: list[str]) -> dict[str, Any]:
        with self.lock:
            config = self.read(account)
        if action == "auto" and not config.get("auto"):
            return {"skipped": True}
        if not config:
            return {"unlinked": True}
        if config.get("expires", 0) < time.time() + 60:
            refresh_token = config.get("refresh")
            if not isinstance(refresh_token, str) or not refresh_token:
                raise ValueError("Missing refresh token")
            refreshed = self._exchange(
                config, grant_type="refresh_token", refresh_token=refresh_token
            )
            with self.lock:
                current = self.read(account)
                if not current or any(
                    current.get(key) != config.get(key) for key in ("client", "access", "refresh")
                ):
                    return {"unlinked": True}
                # Preserve a preference changed while the refresh was in flight.
                refreshed["auto"] = bool(current.get("auto"))
                self.save(account, refreshed)
                config = refreshed
                if action == "auto" and not config["auto"]:
                    return {"skipped": True}

        raw = self.pool.request(
            METHODS[action], API,
            body=None if action == "list" else json.dumps(values).encode(),
            headers={"Content-Type": "application/json", "Authorization": "Bearer " + config["access"]},
            max_redirects=0,
        )
        if action == "list":
            with self.lock:
                if self.read(account).get("access") != config["access"]:
                    return {"unlinked": True}
            return {"items": json.loads(raw or b"[]")}
        return {"saved": True}

    def request(self, account: str, action: str, values: list[str]) -> dict[str, Any]:
        if action in METHODS:
            with self._requests:
                return self._remote(account, action, values)

        with self.lock:
            path = self.path(account)
            if action == "link":
                return {"url": self._begin(account, *values)}
            if action == "unlink":
                if self.pending == account:
                    self.stop()
                path.unlink(missing_ok=True)
                if self.failure == account:
                    self.failure = None
                return {}
            config = self.read(account)
            if action == "status":
                return {
                    "linked": bool(config), "auto": bool(config.get("auto")),
                    "pending": self.pending == account, "failed": self.failure == account,
                }
            if action == "toggle":
                if not config:
                    return {"unlinked": True}
                config["auto"] = not config.get("auto")
                self.save(account, config)
                return {"auto": config["auto"]}
            raise ValueError("Unknown Waitlist action")
