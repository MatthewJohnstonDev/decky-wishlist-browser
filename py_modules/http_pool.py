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
        with self._lock:
            bucket = self._pools.get(key)
            while bucket:
                conn, last_used = bucket.pop()
                if (now - last_used) <= self._idle_ttl and conn.sock is not None:
                    return conn, True
                try:
                    conn.close()
                except Exception:
                    pass
        scheme, host, port = key
        if scheme == "https":
            return (
                http.client.HTTPSConnection(
                    host, port, timeout=self._timeout, context=self._ssl_ctx
                ),
                False,
            )
        return http.client.HTTPConnection(host, port, timeout=self._timeout), False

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
    ) -> bytes:
        current_url = url
        current_method = method.upper()
        current_body = body

        for _ in range(max_redirects + 1):
            parsed = urllib.parse.urlsplit(current_url)
            scheme = (parsed.scheme or "https").lower()
            host = parsed.hostname or ""
            if not host:
                raise urllib.error.URLError(f"Invalid URL: {current_url}")
            port = parsed.port or (443 if scheme == "https" else 80)
            target = parsed.path or "/"
            if parsed.query:
                target = f"{target}?{parsed.query}"

            req_headers: Dict[str, str] = {
                "User-Agent": BROWSER_USER_AGENT,
                "Accept-Encoding": "gzip, deflate",
                "Connection": "keep-alive",
            }
            if headers:
                req_headers.update(headers)
            if current_body is not None and not any(
                k.lower() == "content-length" for k in req_headers
            ):
                req_headers["Content-Length"] = str(len(current_body))

            key = (scheme, host, port)
            last_exc: Optional[Exception] = None
            resp: Optional[http.client.HTTPResponse] = None
            raw = b""
            conn: Optional[http.client.HTTPConnection] = None

            for attempt in range(2):
                conn, reused = self._borrow(key)
                try:
                    conn.request(
                        current_method,
                        target,
                        body=current_body,
                        headers=req_headers,
                    )
                    resp = conn.getresponse()
                    raw = resp.read()
                    last_exc = None
                    break
                except (
                    http.client.RemoteDisconnected,
                    http.client.BadStatusLine,
                    http.client.CannotSendRequest,
                    ConnectionResetError,
                    BrokenPipeError,
                    OSError,
                ) as exc:
                    last_exc = exc
                    try:
                        conn.close()
                    except Exception:
                        pass
                    conn = None
                    if reused and attempt == 0:
                        continue
                    raise

            if last_exc is not None or resp is None or conn is None:
                raise last_exc or urllib.error.URLError(f"Request failed for {current_url}")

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
                    target_url = urllib.parse.urljoin(current_url, location)
                    if any(name.lower() == "itad-api-key" for name in req_headers):
                        target_parts = urllib.parse.urlsplit(target_url)
                        if target_parts.scheme != "https" or target_parts.netloc != "api.isthereanydeal.com":
                            raise urllib.error.URLError("Unexpected ITAD redirect")
                    current_url = target_url
                    if status == 303 or (status in (301, 302) and current_method == "POST"):
                        current_method = "GET"
                        current_body = None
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
        self, url: str, body: Any, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        encoded = json.dumps(body, separators=(",", ":")).encode("utf-8")
        raw = self.request(
            "POST",
            url,
            body=encoded,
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
