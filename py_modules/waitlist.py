"""Account-scoped ITAD OAuth. Only the short-lived callback listens on loopback."""
import base64
import hashlib
import json
import os
import re
import secrets
import threading
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

REDIRECT = "http://127.0.0.1:34827/callback"
AUTH = "https://isthereanydeal.com/oauth/"
API = "https://api.isthereanydeal.com/waitlist/games/v1"


def fetch(request):
    with urllib.request.urlopen(request, timeout=18) as response:
        return json.loads(response.read() or b"null")


def exchange(credentials, fields):
    form = {"client_id": credentials["client"], **fields}
    if credentials.get("secret"):
        form["client_secret"] = credentials["secret"]
    token = fetch(urllib.request.Request(AUTH + "token/", urllib.parse.urlencode(form).encode()))
    return {**credentials, "access": token["access_token"],
            "refresh": token.get("refresh_token") or credentials.get("refresh"),
            "expires": time.time() + int(token.get("expires_in") or 3600)}


class Waitlist:
    def __init__(self, directory: Path):
        self.directory = directory
        self.lock = threading.RLock()
        self.pending = None
        self.failure = None

    def path(self, account):
        if not re.fullmatch("[0-9]{17}", account):
            raise ValueError("Steam sign-in required")
        return self.directory / ("waitlist-" + account + ".json")

    def read(self, account):
        path = self.path(account)
        return json.loads(path.read_text("utf-8")) if path.exists() else {}

    def save(self, account, config):
        path = self.path(account)
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix("." + secrets.token_hex(8))
        with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as file:
            json.dump(config, file)
        os.replace(temp, path)

    def stop(self):
        with self.lock:
            self.pending = None

    def begin(self, account, client, secret):
        owner = self
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(56)
        digest = hashlib.sha256(verifier.encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).decode().rstrip("=")
        if not client.strip() or self.pending:
            raise ValueError("Client ID missing or authorization in progress")

        class Callback(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                parts = urllib.parse.urlsplit(self.path)
                values = urllib.parse.parse_qs(parts.query)
                if parts.path != "/callback" or values.get("state") != [state]:
                    self.send_error(400)
                    return
                try:
                    token = exchange({"client": client.strip(), "secret": secret.strip()},
                                     {"grant_type": "authorization_code", "code": values["code"][0],
                                      "code_verifier": verifier, "redirect_uri": REDIRECT})
                    with owner.lock:
                        if owner.pending != (account, state):
                            raise ValueError("Cancelled")
                        owner.save(account, token)
                    message = "Waitlist connected. Return to Wishlist Browser."
                except Exception:
                    owner.failure = account
                    message = "Could not connect. Check ITAD client credentials and callback URL."
                finally:
                    if owner.pending == (account, state):
                        owner.stop()
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.end_headers()
                self.wfile.write(message.encode())

        server = HTTPServer(("127.0.0.1", 34827), Callback)
        server.timeout = 0.4
        self.pending = (account, state)
        self.failure = None

        def serve():
            expiry = time.monotonic() + 300
            with server:
                while self.pending == (account, state) and time.monotonic() < expiry:
                    server.handle_request()
            with self.lock:
                if self.pending == (account, state):
                    self.stop()
                    self.failure = account

        threading.Thread(target=serve, daemon=True).start()
        return AUTH + "authorize/?" + urllib.parse.urlencode({
            "client_id": client.strip(), "redirect_uri": REDIRECT, "response_type": "code",
            "scope": "wait_read wait_write", "state": state,
            "code_challenge": challenge, "code_challenge_method": "S256"})

    def request(self, account, action, values):
        with self.lock:
            cfg = self.read(account)
            if action == "link":
                return {"url": self.begin(account, *values)}
            if action == "unlink":
                if self.pending and self.pending[0] == account:
                    self.stop()
                self.path(account).unlink(missing_ok=True)
                self.failure = None
                return {}
            if action == "status":
                return {"linked": bool(cfg), "auto": bool(cfg.get("auto")),
                        "pending": bool(self.pending and self.pending[0] == account),
                        "failed": self.failure == account}
            if action == "auto" and not cfg.get("auto"):
                return {"skipped": True}
            if not cfg:
                return {"unlinked": True}
            if action == "toggle":
                cfg["auto"] = not cfg.get("auto")
                self.save(account, cfg)
                return {"auto": cfg["auto"]}
            if cfg["expires"] < time.time() + 60:
                cfg = exchange(cfg, {"grant_type": "refresh_token", "refresh_token": cfg["refresh"]})
                self.save(account, cfg)
            method = {"list": "GET", "add": "PUT", "auto": "PUT", "remove": "DELETE"}[action]
            body = None if method == "GET" else json.dumps(values).encode()
            result = fetch(urllib.request.Request(API, body, method=method, headers={
                "Content-Type": "application/json", "Authorization": "Bearer " + cfg["access"]}))
            return {"items": result} if action == "list" else {"saved": True}
