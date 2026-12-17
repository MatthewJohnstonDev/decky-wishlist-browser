"""Remember how each outside service last behaved, so a breakage is easy to place."""

import http.client
import json
import threading
import time
import urllib.error
import urllib.parse
from typing import Any, Callable, Dict, List, Optional, TypeVar

import decky

T = TypeVar("T")

SERVICES = {
    "steam_api": "Steam API",
    "steam_store": "Steam Store",
    "itad": "IsThereAnyDeal",
    "hltb": "HowLongToBeat",
    "metacritic": "Metacritic",
    "protondb": "ProtonDB",
}

# HowLongToBeat and Metacritic are scraped. A changed page still answers with HTTP
# 200, so their callers report the result after parsing it instead.
_TRACKED_HOSTS = {
    "api.steampowered.com": "steam_api",
    "store.steampowered.com": "steam_store",
    "api.isthereanydeal.com": "itad",
    "www.protondb.com": "protondb",
}


def describe_error(exc: BaseException, url: str = "") -> str:
    """Summarise a failure without the query string, which can hold a SteamID."""
    parts = urllib.parse.urlsplit(url or getattr(exc, "url", None) or "")
    if isinstance(exc, urllib.error.HTTPError):
        if exc.code == 429:
            text = "Rate limited (HTTP 429)"
        elif exc.code in (401, 403) and parts.hostname == "api.isthereanydeal.com":
            text = f"API key rejected (HTTP {exc.code})"
        else:
            text = f"HTTP {exc.code}"
    elif isinstance(exc, TimeoutError):
        text = "Timed out"
    elif isinstance(exc, json.JSONDecodeError):
        text = "Unreadable response"
    elif isinstance(exc, (OSError, http.client.HTTPException)):
        text = "Connection failed"
    else:
        text = str(exc) or type(exc).__name__
    return f"{text} at {parts.path}" if parts.path else text


class ServiceHealth:
    """Latest success and failure per service since the plugin started."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: Dict[str, Dict[str, Any]] = {
            key: {"name": name, "status": "unused", "lastSuccessAt": None, "lastErrorAt": None, "lastError": None}
            for key, name in SERVICES.items()
        }

    def succeeded(self, service: str) -> None:
        with self._lock:
            self._entries[service].update(status="ok", lastSuccessAt=time.time())

    def failed(self, service: str, message: str) -> None:
        with self._lock:
            entry = self._entries[service]
            # A batch can fail many times at once. Log when a service breaks, not every request.
            first = entry["status"] != "error"
            entry.update(status="error", lastErrorAt=time.time(), lastError=message)
        if first:
            decky.logger.warning(f"{SERVICES[service]} lookup failed: {message}")

    def track(self, url: str, request: Callable[[], T]) -> T:
        """Run a request and record its outcome when the host is a tracked service."""
        service: Optional[str] = _TRACKED_HOSTS.get(urllib.parse.urlsplit(url).hostname or "")
        try:
            result = request()
        except Exception as exc:
            if service == "protondb" and isinstance(exc, urllib.error.HTTPError) and exc.code == 404:
                self.succeeded(service)  # ProtonDB has no reports for this game.
            elif service:
                self.failed(service, describe_error(exc, url))
            raise
        if service:
            self.succeeded(service)
        return result

    def snapshot(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [{"id": key, **entry} for key, entry in self._entries.items()]
