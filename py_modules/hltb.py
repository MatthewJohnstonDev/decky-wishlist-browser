from __future__ import annotations

import concurrent.futures
import difflib
import json
import re
import threading
import time
import urllib.error
from typing import Any, Callable, Dict, List, Optional, Tuple

import decky

from py_modules.cache import CacheStore, HLTB_CONFIG_TTL_SECONDS, HLTB_TOKEN_TTL_SECONDS
from py_modules.steam import RATE_LIMIT_COOLDOWN_SECONDS, to_float, to_int
from py_modules.workers import ServicePool

HLTB_BATCH_WORKERS = 4

WHITESPACE_RE = re.compile(r"\s+")
TRADEMARK_RE = re.compile(r"[®™©]")
NON_ALNUM_RE = re.compile(r"[^\w\s]", re.UNICODE)
NEXT_SCRIPT_RE = re.compile(r'src=["\']([^"\']*\/_next\/static\/chunks\/[^"\']+\.js)["\']')
HLTB_API_RE = re.compile(
    r"""fetch\s*\(\s*["'](/api/[a-zA-Z0-9_/-]+)["']\s*,\s*\{\s*method\s*:\s*["']POST["']"""
)
HLTB_INIT_RE = re.compile(
    r"""[`"'](/api/[a-zA-Z0-9_/-]+/init)(?:\?[^`"']*)?[`"']"""
)


def normalize_game_title(name: Optional[str]) -> str:
    """Normalize a game title for HowLongToBeat search and fuzzy matching."""
    if not name:
        return ""
    cleaned = TRADEMARK_RE.sub("", name)
    cleaned = NON_ALNUM_RE.sub(" ", cleaned)
    return WHITESPACE_RE.sub(" ", cleaned).strip().lower()


def select_best_hltb_match(
    results: Any, app_id: int, target_title: str
) -> Optional[Dict[str, Any]]:
    """Choose the best HLTB result by Steam AppID match first, then title similarity."""
    if not isinstance(results, list) or not results:
        return None

    if 0 < app_id < 2147483648:
        for item in results:
            if isinstance(item, dict) and item.get("profile_steam") == app_id:
                return item

    norm_target = normalize_game_title(target_title)
    if not norm_target:
        first = results[0]
        return first if isinstance(first, dict) else None

    best_item: Optional[Dict[str, Any]] = None
    best_score = 0.0
    for item in results:
        if not isinstance(item, dict):
            continue
        candidate_name = normalize_game_title(str(item.get("game_name") or ""))
        if not candidate_name:
            continue
        if candidate_name == norm_target:
            return item
        ratio = difflib.SequenceMatcher(None, norm_target, candidate_name).ratio()
        if ratio > best_score:
            best_score = ratio
            best_item = item

    if best_item is not None and best_score >= 0.62:
        return best_item
    return None


def _seconds_to_hours(seconds: Any) -> Optional[float]:
    secs = to_float(seconds, 0.0) or 0.0
    if secs <= 0:
        return None
    return round(secs / 3600.0, 2)


def parse_hltb_entry(entry: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Convert an HLTB search result dict into normalized hour figures."""
    if not isinstance(entry, dict):
        return {
            "status": "not_found",
            "gameName": None,
            "mainHours": None,
            "mainExtraHours": None,
            "completionistHours": None,
            "allStylesHours": None,
            "cached": False,
        }

    main_h = _seconds_to_hours(entry.get("comp_main"))
    extra_h = _seconds_to_hours(entry.get("comp_plus"))
    comp_h = _seconds_to_hours(entry.get("comp_100"))
    all_h = _seconds_to_hours(entry.get("comp_all"))

    if not any((main_h, extra_h, comp_h, all_h)):
        return {
            "status": "not_found",
            "gameName": str(entry.get("game_name") or "") or None,
            "mainHours": None,
            "mainExtraHours": None,
            "completionistHours": None,
            "allStylesHours": None,
            "cached": False,
        }

    return {
        "status": "ok",
        "gameName": str(entry.get("game_name") or "") or None,
        "mainHours": main_h,
        "mainExtraHours": extra_h,
        "completionistHours": comp_h,
        "allStylesHours": all_h,
        "cached": False,
    }


class HltbClient:
    """HowLongToBeat client with dynamic Next.js endpoint discovery, auth token, and batching."""

    def __init__(
        self,
        cache: CacheStore,
        io_pool: ServicePool,
        http_get_text: Callable[..., str],
        http_post_json: Callable[..., Any],
    ) -> None:
        self._cache = cache
        self._io_pool = io_pool
        self._http_get_text = http_get_text
        self._http_post_json = http_post_json
        self._init_lock = threading.Lock()
        self._config: Optional[Tuple[str, Optional[str], float]] = None
        self._token: Optional[Tuple[str, Optional[str], Optional[Any], float]] = None
        self._rate_limit_until = 0.0

    def set_preloaded_config(self, cfg: Optional[Tuple[str, Optional[str], float]]) -> None:
        if cfg is not None and self._config is None:
            self._config = cfg

    def reset_cache(self) -> None:
        self._config = None
        self._token = None

    def discover_config_sync(self, force_refresh: bool = False) -> Tuple[str, Optional[str]]:
        if not force_refresh and self._config is not None:
            search_url, init_url, fetched_at = self._config
            if (time.time() - fetched_at) < HLTB_CONFIG_TTL_SECONDS:
                return search_url, init_url

        with self._init_lock:
            if not force_refresh and self._config is not None:
                search_url, init_url, fetched_at = self._config
                if (time.time() - fetched_at) < HLTB_CONFIG_TTL_SECONDS:
                    return search_url, init_url

            if not force_refresh:
                persisted = self._cache.read_kv("hltb_config", HLTB_CONFIG_TTL_SECONDS)
                if persisted:
                    try:
                        parsed_cfg = json.loads(persisted)
                        s_url = str(parsed_cfg.get("searchUrl") or "")
                        i_url = str(parsed_cfg.get("initUrl") or "") or None
                        if s_url.startswith("https://"):
                            self._config = (s_url, i_url, time.time())
                            return s_url, i_url
                    except Exception:
                        pass

            discovered_search: Optional[str] = None
            discovered_init: Optional[str] = None

            try:
                homepage = self._http_get_text("https://howlongtobeat.com/")
                chunk_paths = NEXT_SCRIPT_RE.findall(homepage)
                prioritized = sorted(
                    dict.fromkeys(chunk_paths),
                    key=lambda p: 0 if ("_app" in p or "layout" in p) else 1,
                )[:25]

                def _fetch_chunk(chunk_path: str) -> str:
                    chunk_url = (
                        chunk_path
                        if chunk_path.startswith("http")
                        else f"https://howlongtobeat.com{chunk_path}"
                    )
                    try:
                        return self._http_get_text(
                            chunk_url,
                            headers={"Referer": "https://howlongtobeat.com/"},
                        )
                    except Exception:
                        return ""

                # A 403/404 can require rediscovery inside a search worker. Never
                # queue discovery behind the searches that are waiting for it.
                with concurrent.futures.ThreadPoolExecutor(
                    max_workers=HLTB_BATCH_WORKERS, thread_name_prefix="dwb-discovery"
                ) as discovery:
                    for wave_start in range(0, len(prioritized), HLTB_BATCH_WORKERS):
                        wave = prioritized[wave_start : wave_start + HLTB_BATCH_WORKERS]
                        futures = [discovery.submit(_fetch_chunk, c) for c in wave]
                        for fut in futures:
                            js = fut.result()
                            if not js:
                                continue
                            init_match = HLTB_INIT_RE.search(js)
                            if init_match:
                                discovered_init = init_match.group(1)

                            api_match = HLTB_API_RE.search(js)
                            if api_match:
                                candidate = api_match.group(1).rstrip("/")
                                if not candidate.endswith("/init"):
                                    discovered_search = candidate

                            if discovered_search is None and discovered_init is not None:
                                discovered_search = discovered_init[: -len("/init")]

                            if discovered_search is not None and discovered_init is not None:
                                break
                        if discovered_search is not None and discovered_init is not None:
                            break
            except Exception as exc:
                decky.logger.info(f"HLTB config discovery fallback to default: {exc}")

            search_path = discovered_search or "/api/search/site"
            init_path = discovered_init or f"{search_path}/init"
            search_url = f"https://howlongtobeat.com{search_path}"
            init_url = f"https://howlongtobeat.com{init_path}"

            self._config = (search_url, init_url, time.time())
            if discovered_search or discovered_init:
                self._cache.write_kv(
                    "hltb_config",
                    json.dumps(
                        {"searchUrl": search_url, "initUrl": init_url},
                        separators=(",", ":"),
                    ),
                )
            return search_url, init_url

    def get_auth_sync(
        self, init_url: str, force_refresh: bool = False
    ) -> Optional[Tuple[str, Optional[str], Optional[Any]]]:
        if not force_refresh and self._token is not None:
            token, hp_key, hp_val, fetched_at = self._token
            if (time.time() - fetched_at) < HLTB_TOKEN_TTL_SECONDS:
                return token, hp_key, hp_val

        with self._init_lock:
            if not force_refresh and self._token is not None:
                token, hp_key, hp_val, fetched_at = self._token
                if (time.time() - fetched_at) < HLTB_TOKEN_TTL_SECONDS:
                    return token, hp_key, hp_val

            try:
                init_raw = self._http_get_text(
                    f"{init_url}?t={int(time.time() * 1000)}",
                    headers={
                        "Referer": "https://howlongtobeat.com/",
                        "Origin": "https://howlongtobeat.com",
                        "Accept": "application/json",
                    },
                )
                init_json = json.loads(init_raw)
                if isinstance(init_json, dict) and init_json.get("token"):
                    token = str(init_json["token"])
                    hp_key = str(init_json["hpKey"]) if init_json.get("hpKey") else None
                    hp_val = init_json.get("hpVal")
                    self._token = (token, hp_key, hp_val, time.time())
                    return token, hp_key, hp_val
            except Exception:
                pass
            return None

    def query_sync(self, app_id: int, game_name: str) -> Dict[str, Any]:
        terms = [t for t in normalize_game_title(game_name).split(" ") if t]
        if not terms:
            return parse_hltb_entry(None)

        if time.time() < self._rate_limit_until:
            return {
                "status": "error",
                "gameName": None,
                "mainHours": None,
                "mainExtraHours": None,
                "completionistHours": None,
                "allStylesHours": None,
                "cached": False,
            }

        for attempt in range(2):
            force = attempt > 0
            search_url, init_url = self.discover_config_sync(force_refresh=force)
            extra_headers: Dict[str, str] = {
                "Origin": "https://howlongtobeat.com",
                "Referer": "https://howlongtobeat.com/",
            }
            payload: Dict[str, Any] = {
                "searchType": "games",
                "searchTerms": terms,
                "searchPage": 1,
                "size": 20,
                "searchOptions": {
                    "games": {
                        "userId": 0,
                        "platform": "",
                        "sortCategory": "popular",
                        "rangeCategory": "main",
                        "rangeTime": {"min": None, "max": None},
                        "gameplay": {
                            "perspective": "",
                            "flow": "",
                            "genre": "",
                        },
                        "year": "",
                        "modifier": "",
                    },
                    "users": {"sortCategory": "postcount"},
                    "lists": {"sortCategory": "follows"},
                    "filter": "",
                    "sort": 0,
                    "randomizer": 0,
                },
                "useCache": True,
            }

            if init_url:
                auth = self.get_auth_sync(init_url, force_refresh=force)
                if auth is not None:
                    token, hp_key, hp_val = auth
                    extra_headers["x-auth-token"] = token
                    if hp_key and hp_val is not None:
                        extra_headers["x-hp-key"] = hp_key
                        extra_headers["x-hp-val"] = str(hp_val)
                        payload[hp_key] = hp_val

            try:
                res = self._http_post_json(search_url, payload, headers=extra_headers)
                best = select_best_hltb_match((res or {}).get("data"), app_id, game_name)
                return parse_hltb_entry(best)
            except urllib.error.HTTPError as exc:
                exc.close()
                if exc.code in (403, 404) and attempt == 0:
                    self._config = None
                    self._token = None
                    continue
                if exc.code == 429:
                    self._rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
                raise

        return parse_hltb_entry(None)

    def fetch_batch_sync(
        self,
        games: List[Dict[str, Any]],
        *,
        query_fn: Optional[Callable[[int, str], Dict[str, Any]]] = None,
    ) -> Dict[str, Dict[str, Any]]:
        capped = games[:20]
        clean_games: List[Tuple[int, str]] = []
        seen_ids: set[int] = set()
        for g in capped:
            if not isinstance(g, dict):
                continue
            aid = to_int(g.get("appId"))
            name = str(g.get("name") or "").strip()
            if aid and aid > 0 and name and aid not in seen_ids:
                seen_ids.add(aid)
                clean_games.append((aid, name))

        if not clean_games:
            return {}

        cached_map = self._cache.read_hltb_batch([aid for aid, _ in clean_games])
        out: Dict[str, Dict[str, Any]] = {}
        to_fetch: List[Tuple[int, str]] = []

        for aid, name in clean_games:
            cached = cached_map.get(aid)
            if cached is not None and cached[1]:
                out[str(aid)] = cached[0]
            else:
                to_fetch.append((aid, name))

        if not to_fetch:
            return out

        run_query = query_fn or self.query_sync

        def _worker(
            aid: int, name: str
        ) -> Tuple[int, str, Dict[str, Any], bool]:
            cached = cached_map.get(aid)
            try:
                parsed = run_query(aid, name)
                if parsed.get("status") == "error" and cached is not None:
                    return aid, name, {**cached[0], "stale": True}, False
                return aid, name, parsed, True
            except Exception as exc:
                decky.logger.info(f"HLTB lookup failed for '{name}': {exc}")
                if cached is not None:
                    return aid, name, {**cached[0], "stale": True}, False
                err_entry = {
                    "status": "error",
                    "gameName": None,
                    "mainHours": None,
                    "mainExtraHours": None,
                    "completionistHours": None,
                    "allStylesHours": None,
                    "cached": False,
                }
                return aid, name, err_entry, True

        to_write: List[Tuple[int, str, Dict[str, Any]]] = []
        # Initialise once, before a cold batch can occupy the search workers.
        if len(to_fetch) > 1 and time.time() >= self._rate_limit_until:
            self.discover_config_sync()
        futures = [self._io_pool.submit(_worker, aid, name) for aid, name in to_fetch]
        for fut in futures:
            aid, name, entry, should_write = fut.result()
            out[str(aid)] = entry
            if should_write:
                to_write.append((aid, name, entry))

        if to_write:
            self._cache.write_hltb_batch(to_write)

        return out
