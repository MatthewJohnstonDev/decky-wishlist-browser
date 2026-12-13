from __future__ import annotations

import collections
import gzip
import http.client
import io
import json
import ssl
import threading
import time
import urllib.error
import urllib.parse
import zlib
from typing import Any, Dict, Optional, Tuple

REQUEST_TIMEOUT_SECONDS = 10
HTTP_POOL_MAX_PER_HOST = 8
HTTP_POOL_IDLE_TTL_SECONDS = 45.0

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def build_ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def decompress_http_body(raw: bytes, content_encoding: str) -> bytes:
    if not raw or not content_encoding:
        return raw
    enc = content_encoding.strip().lower()
    if "gzip" in enc:
        try:
            return gzip.decompress(raw)
        except Exception:
            return raw
    if "deflate" in enc:
        try:
            return zlib.decompress(raw)
        except zlib.error:
            try:
                return zlib.decompress(raw, -zlib.MAX_WBITS)
            except Exception:
                return raw
    return raw


class HttpConnectionPool:
    """Thread-safe HTTP/HTTPS keep-alive connection pool with transparent gzip/deflate."""

    def __init__(
        self,
        ssl_ctx: ssl.SSLContext,
        timeout: float = REQUEST_TIMEOUT_SECONDS,
        max_per_host: int = HTTP_POOL_MAX_PER_HOST,
        idle_ttl: float = HTTP_POOL_IDLE_TTL_SECONDS,
    ) -> None:
        self._ssl_ctx = ssl_ctx
        self._timeout = timeout
        self._max_per_host = max_per_host
        self._idle_ttl = idle_ttl
        self._lock = threading.Lock()
        self._pools: Dict[
            Tuple[str, str, int],
            collections.deque[Tuple[http.client.HTTPConnection, float]],
        ] = {}

    def _borrow(self, key: Tuple[str, str, int]) -> Tuple[http.client.HTTPConnection, bool]:
        now = time.monotonic()
        stale: list[http.client.HTTPConnection] = []
        borrowed: Optional[http.client.HTTPConnection] = None
        with self._lock:
            bucket = self._pools.get(key)
            while bucket:
                conn, last_used = bucket.pop()
                if (now - last_used) <= self._idle_ttl and conn.sock is not None:
                    borrowed = conn
                    break
                stale.append(conn)
        for conn in stale:
            try:
                conn.close()
            except Exception:
                pass
        if borrowed is not None:
            return borrowed, True
        return self._connect(key), False

    def _connect(self, key: Tuple[str, str, int]) -> http.client.HTTPConnection:
        scheme, host, port = key
        if scheme == "https":
            return http.client.HTTPSConnection(
                host, port, timeout=self._timeout, context=self._ssl_ctx
            )
        return http.client.HTTPConnection(host, port, timeout=self._timeout)

    def _release(self, key: Tuple[str, str, int], conn: http.client.HTTPConnection) -> None:
        if conn.sock is None:
            try:
                conn.close()
            except Exception:
                pass
            return
        now = time.monotonic()
        evicted: Optional[http.client.HTTPConnection] = None
        with self._lock:
            bucket = self._pools.setdefault(key, collections.deque())
            if len(bucket) >= self._max_per_host:
                evicted, _ = bucket.popleft()
            bucket.append((conn, now))
        if evicted is not None:
            try:
                evicted.close()
            except Exception:
                pass

    def close_all(self) -> None:
        with self._lock:
            all_buckets = list(self._pools.values())
            self._pools.clear()
        for bucket in all_buckets:
            while bucket:
                conn, _ = bucket.popleft()
                try:
                    conn.close()
                except Exception:
                    pass

    def request(
        self,
        method: str,
        url: str,
        body: Optional[bytes] = None,
        headers: Optional[Dict[str, str]] = None,
        max_redirects: int = 5,
        *,
        retry_stale: bool = False,
    ) -> bytes:
        current_url = url
        current_method = method.upper()
        current_body = body
        current_headers: Dict[str, str] = dict(headers) if headers else {}

        for _ in range(max_redirects + 1):
            try:
                parsed = urllib.parse.urlsplit(current_url)
                scheme = (parsed.scheme or "https").lower()
                port = parsed.port or (443 if scheme == "https" else 80)
            except ValueError as exc:
                raise urllib.error.URLError("Invalid request URL") from exc
            if scheme not in ("http", "https"):
                raise urllib.error.URLError(f"Unsupported URL scheme: {current_url}")
            host = parsed.hostname or ""
            if not host:
                raise urllib.error.URLError(f"Invalid URL: {current_url}")
            target = parsed.path or "/"
            if parsed.query:
                target = f"{target}?{parsed.query}"

            req_headers: Dict[str, str] = {
                "User-Agent": BROWSER_USER_AGENT,
                "Accept-Encoding": "gzip, deflate",
                "Connection": "keep-alive",
            }
            if current_headers:
                req_headers.update(current_headers)
            if current_body is not None and not any(
                k.lower() == "content-length" for k in req_headers
            ):
                req_headers["Content-Length"] = str(len(current_body))

            key = (scheme, host, port)
            conn, reused = self._borrow(key)
            while True:
                try:
                    conn.request(
                        current_method,
                        target,
                        body=current_body,
                        headers=req_headers,
                    )
                    resp = conn.getresponse()
                    raw = resp.read()
                    break
                except (http.client.HTTPException, OSError) as exc:
                    try:
                        conn.close()
                    except Exception:
                        pass
                    if not reused or isinstance(exc, TimeoutError):
                        raise
                    if current_method not in ("GET", "HEAD") and not (
                        current_method == "POST" and retry_stale
                        and isinstance(exc, (http.client.RemoteDisconnected, ConnectionResetError, BrokenPipeError))
                    ):
                        raise
                    # Other idle sockets in the same pool may have expired too.
                    conn, reused = self._connect(key), False

            status = resp.status
            reason = resp.reason
            resp_headers = resp.headers
            should_close = bool(
                resp.will_close
                or str(resp_headers.get("Connection") or "").lower() == "close"
            )
            if should_close:
                try:
                    conn.close()
                except Exception:
                    pass
            else:
                self._release(key, conn)

            if status in (301, 302, 303, 307, 308):
                location = resp_headers.get("Location")
                if location:
                    try:
                        target_url = urllib.parse.urljoin(current_url, location)
                        target_parts = urllib.parse.urlsplit(target_url)
                        target_scheme = (target_parts.scheme or "").lower()
                        target_port = target_parts.port or (443 if target_scheme == "https" else 80)
                    except ValueError as exc:
                        raise urllib.error.URLError("Invalid redirect URL") from exc
                    if target_scheme not in ("http", "https"):
                        raise urllib.error.URLError(f"Unsupported redirect scheme: {target_url}")
                    if any(name.lower() == "itad-api-key" for name in req_headers):
                        if target_scheme != "https" or target_parts.netloc != "api.isthereanydeal.com":
                            raise urllib.error.URLError("Unexpected ITAD redirect")
                    if (target_scheme, target_parts.hostname or "", target_port) != key:
                        current_headers = {
                            k: v
                            for k, v in current_headers.items()
                            if k.lower()
                            not in (
                                "authorization",
                                "cookie",
                                "itad-api-key",
                                "x-auth-token",
                                "x-hp-key",
                                "x-hp-val",
                            )
                        }
                    current_url = target_url
                    if status == 303 or (status in (301, 302) and current_method == "POST"):
                        current_method = "GET"
                        current_body = None
                        current_headers = {
                            k: v
                            for k, v in current_headers.items()
                            if k.lower() not in ("content-type", "content-length")
                        }
                    continue

            raw = decompress_http_body(raw, str(resp_headers.get("Content-Encoding") or ""))
            if status >= 400:
                raise urllib.error.HTTPError(
                    current_url,
                    status,
                    reason,
                    resp_headers,
                    io.BytesIO(raw),
                )
            return raw

        raise urllib.error.URLError(f"Too many redirects for {url}")

    def get_text(self, url: str, headers: Optional[Dict[str, str]] = None) -> str:
        raw = self.request(
            "GET",
            url,
            headers={"Accept": "*/*", **(headers or {})},
        )
        return raw.decode("utf-8", errors="replace")

    def get_json(self, url: str, headers: Optional[Dict[str, str]] = None) -> Any:
        raw = self.get_text(
            url,
            headers={"Accept": "application/json", **(headers or {})},
        )
        return json.loads(raw)

    def post_json(
        self, url: str, body: Any, headers: Optional[Dict[str, str]] = None,
        *, retry_stale: bool = False,
    ) -> Any:
        encoded = json.dumps(body, separators=(",", ":")).encode("utf-8")
        raw = self.request(
            "POST",
            url,
            body=encoded,
            retry_stale=retry_stale,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                **(headers or {}),
            },
        )
        return json.loads(raw.decode("utf-8", errors="replace"))


# Backward-compatible aliases
_build_ssl_context = build_ssl_context
_decompress_http_body = decompress_http_body
_HttpConnectionPool = HttpConnectionPool
