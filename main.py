from __future__ import annotations

import asyncio
import concurrent.futures
import json
import os
import sqlite3
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import decky

_PLUGIN_DIR = str(Path(__file__).resolve().parent)
if _PLUGIN_DIR not in sys.path:
    sys.path.insert(0, _PLUGIN_DIR)

from py_modules.cache import (  # noqa: E402
    BoundedLRUDict,
    CacheStore,
    GAME_PRICES_TTL_SECONDS,
    HLTB_CACHE_TTL_SECONDS,
    HLTB_CONFIG_TTL_SECONDS,
    HLTB_ERROR_TTL_SECONDS,
    HLTB_SCHEMA_VERSION,
    HLTB_TOKEN_TTL_SECONDS,
    ITAD_HOT_DEALS_TTL_SECONDS,
    ITAD_ID_CACHE_TTL_SECONDS,
    ITAD_MISS_TTL_SECONDS,
    ITAD_OVERVIEW_TTL_SECONDS,
    ITAD_SHOPS_TTL_SECONDS,
    L1_GAME_PRICES_MAX_ENTRIES,
    L1_HLTB_MAX_ENTRIES,
    L1_HOT_DEALS_MAX_ENTRIES,
    L1_ITAD_ID_MAX_ENTRIES,
    L1_ITAD_OV_MAX_ENTRIES,
    L1_ITAD_REV_MAX_ENTRIES,
    L1_ITAD_SHOPS_MAX_ENTRIES,
    L1_MC_MAX_ENTRIES,
    L1_STORE_MAX_ENTRIES,
    L1_WISHLIST_MAX_ENTRIES,
    METACRITIC_CACHE_TTL_SECONDS,
    METACRITIC_MISS_TTL_SECONDS,
    SQLITE_IN_CHUNK_SIZE,
    STORE_CACHE_TTL_SECONDS,
    WISHLIST_MEM_TTL_SECONDS,
)
from py_modules.discover import discover
from py_modules.heroic import read_libraries
from py_modules.user_data import document
from py_modules.waitlist import Waitlist
from py_modules.backups import backup
from py_modules.game_profile import parse_deck, parse_media, parse_proton, parse_tags  # noqa: E402
from py_modules.reviews import (  # noqa: E402
    STEAM_REVIEW_FILTERS,
    STEAM_REVIEW_TYPES,
    METACRITIC_SENTIMENT_FILTERS,
    clean_steam_bbcode,
    extract_metacritic_slug,
    fetch_metacritic_reviews_sync,
    fetch_steam_reviews_sync,
    parse_metacritic_page,
    parse_steam_reviews,
)
from py_modules.hltb import (  # noqa: E402
    HLTB_BATCH_WORKERS,
    HltbClient,
    normalize_game_title,
    parse_hltb_entry,
    select_best_hltb_match,
)
from py_modules.http_pool import (  # noqa: E402
    BROWSER_USER_AGENT,
    HTTP_POOL_IDLE_TTL_SECONDS,
    HTTP_POOL_MAX_PER_HOST,
    HttpConnectionPool,
    REQUEST_TIMEOUT_SECONDS,
    build_ssl_context,
    decompress_http_body,
)
from py_modules.itad import (  # noqa: E402
    DEFAULT_ITAD_SHOPS,
    HOT_DEALS_SORT_MAP,
    ITAD_CHUNK_WORKERS,
    POPULAR_ITAD_SHOP_IDS,
    build_itad_cache_scope,
    build_itad_hot_deals_request,
    extract_steam_app_id_from_shop_ids,
    extract_steam_app_ids_from_shop_ids,
    fetch_game_itad_deals_sync,
    fetch_price_history_sync,
    fetch_itad_overview_sync,
    fetch_itad_shops_sync,
    itad_headers,
    lookup_itad_ids_sync,
    lookup_steam_ids_from_itad_sync,
    matches_itad_drm_filter,
    parse_itad_deals_response,
    parse_itad_overview_item,
    parse_itad_prices_response,
    resolve_itad_for_ids_sync,
    test_itad_key_sync,
)
from py_modules.key_server import (  # noqa: E402
    KEY_SETUP_TTL_SECONDS,
    KeySetupServer,
    detect_lan_ip,
    extract_api_key_from_text,
)
from py_modules.service_health import ServiceHealth, describe_error  # noqa: E402
from py_modules.steam import (  # noqa: E402
    ALLOWED_HLTB_MODES,
    ALLOWED_ITAD_DRM_FILTERS,
    ALLOWED_SORTS,
    DEFAULT_SETTINGS,
    MC_BATCH_WORKERS,
    RATE_LIMIT_COOLDOWN_SECONDS,
    STEAMID64_RE,
    STORE_BROWSE_WORKERS,
    build_fallback_store_item,
    build_steam_asset_url,
    clean_html_text,
    fetch_metacritic_batch_sync,
    fetch_metacritic_sync,
    fetch_steam_wishlist_sync,
    fetch_store_browse_batch_sync,
    fetch_store_browse_chunk_sync,
    normalize_country,
    parse_metacritic_response,
    parse_store_browse_item,
    parse_wishlist_response,
    resolve_store_for_ids_sync,
    select_best_steam_candidate,
    store_has_real_name,
    to_float,
    to_int,
    validate_settings,
)
from py_modules.workers import ServicePool  # noqa: E402

# Backward-compatible aliases for callers/tests importing internals from main
_to_int = to_int
_to_float = to_float
_store_has_real_name = store_has_real_name
_detect_lan_ip = detect_lan_ip
_build_ssl_context = build_ssl_context
_decompress_http_body = decompress_http_body
_HttpConnectionPool = HttpConnectionPool


class Plugin:
    """Decky Loader backend for Wishlist Browser."""

    def __init__(self) -> None:
        self._settings_lock = threading.Lock()
        self._ssl_ctx = build_ssl_context()
        self._http_pool = HttpConnectionPool(self._ssl_ctx)
        self._health = ServiceHealth()
        self._io_pool = concurrent.futures.ThreadPoolExecutor(
            max_workers=12, thread_name_prefix="dwb-io"
        )
        self._store_pool = ServicePool(self._io_pool, STORE_BROWSE_WORKERS)
        self._itad_pool = ServicePool(self._io_pool, ITAD_CHUNK_WORKERS)
        self._mc_pool = ServicePool(self._io_pool, MC_BATCH_WORKERS)
        self._steam_rate_limit_state: List[float] = [0.0]
        self._inflight_wishlist: Dict[Tuple[Any, ...], asyncio.Task[Dict[str, Any]]] = {}
        self._profile_cache = BoundedLRUDict(512)
        self._reviews_cache = BoundedLRUDict(128)
        self._last_error: Optional[str] = None
        self._settings: Dict[str, Any] = dict(DEFAULT_SETTINGS)

        settings_dir = Path(getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", "."))
        runtime_dir = Path(getattr(decky, "DECKY_PLUGIN_RUNTIME_DIR", "."))
        self._waitlist = Waitlist(settings_dir, self._http_pool)
        self.settings_path = settings_dir / "settings.json"
        self.db_path = runtime_dir / "wishlist_cache.db"

        self._cache = CacheStore(self.db_path)
        self._hltb = HltbClient(
            cache=self._cache,
            io_pool=ServicePool(self._io_pool, HLTB_BATCH_WORKERS),
            http_get_text=self._http_get_text,
            http_post_json=self._http_post_json,
        )
        self._key_server = KeySetupServer(on_key_saved=self._persist_key_from_lan_setup)

        # Direct references to CacheStore internals for test/diagnostic introspection
        self._db_lock = self._cache._db_lock
        self._mem_lock = self._cache._mem_lock
        self._store_mem = self._cache.store_mem
        self._itad_id_mem = self._cache.itad_id_mem
        self._itad_rev_mem = self._cache.itad_rev_mem
        self._itad_ov_mem = self._cache.itad_ov_mem
        self._hltb_mem = self._cache.hltb_mem
        self._mc_mem = self._cache.mc_mem
        self._game_prices_mem = self._cache.game_prices_mem
        self._wishlist_mem = self._cache.wishlist_mem
        self._itad_shops_cache = self._cache.itad_shops_cache
        self._itad_hot_deals_cache = self._cache.itad_hot_deals_cache

        self._ensure_initialized()

    @property
    def _ignored_mem(self) -> Optional[set[int]]:
        return self._cache.ignored_mem

    @_ignored_mem.setter
    def _ignored_mem(self, value: Optional[set[int]]) -> None:
        self._cache.ignored_mem = value

    def _ensure_initialized(self) -> None:
        self.settings_path.parent.mkdir(parents=True, exist_ok=True)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._load_settings_from_disk()
        self._cache.init_db()

    def _load_settings_from_disk(self) -> None:
        if self.settings_path.exists():
            try:
                raw = json.loads(self.settings_path.read_text(encoding="utf-8"))
                self._settings = validate_settings(raw)
                return
            except Exception as exc:
                decky.logger.warning(f"Failed to load settings.json, using defaults: {exc}")
        self._settings = dict(DEFAULT_SETTINGS)

    def _save_settings_to_disk(self, settings: Dict[str, Any]) -> None:
        """Commit under _settings_lock. Publish in memory only after replacement succeeds."""
        path = self.settings_path
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, prefix=".settings-", suffix=".tmp", delete=False
        )
        try:
            with temporary:
                json.dump(settings, temporary, indent=2)
                temporary.flush()
                os.fsync(temporary.fileno())
            os.replace(temporary.name, path)
        finally:
            Path(temporary.name).unlink(missing_ok=True)
        self._settings = settings
        # Flush the directory entry on SteamOS. The replacement is already committed.
        if hasattr(os, "O_DIRECTORY"):
            try:
                directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            except OSError:
                decky.logger.warning("Could not sync settings directory after replacement.")

    def _persist_key_from_lan_setup(self, extracted_key: str) -> None:
        with self._settings_lock:
            merged = dict(self._settings)
            merged["itadApiKey"] = extracted_key
            self._save_settings_to_disk(validate_settings(merged))

    def _preload_l1_cache_sync(self) -> None:
        try:
            self._cache.prune_expired()
        except sqlite3.Error as exc:
            decky.logger.warning(f"Cache maintenance skipped: {exc}")
        config_gen = self._hltb.config_generation
        hltb_cfg = self._cache.preload_l1_sync()
        if hltb_cfg is not None:
            self._hltb.set_preloaded_config(hltb_cfg, expected_gen=config_gen)

    async def _main(self) -> None:
        if self._cache._db_conn is None:
            await asyncio.to_thread(self._ensure_initialized)
        await asyncio.to_thread(self._preload_l1_cache_sync)
        decky.logger.info("Wishlist Browser backend initialized.")

    async def _unload(self) -> None:
        self._waitlist.stop()
        await self.stop_key_setup_server()
        self._http_pool.close_all()
        try:
            self._io_pool.shutdown(wait=False, cancel_futures=True)
        except Exception:
            pass
        self._cache.close()
        decky.logger.info("Wishlist Browser backend unloaded.")

    # ------------------------------------------------------------------
    # Settings RPCs
    # ------------------------------------------------------------------

    async def get_user_data(self, account: str, kind: str) -> Dict[str, Any]:
        return await asyncio.to_thread(document, self.settings_path.parent, account, kind)

    async def save_user_data(self, account: str, kind: str, revision: int, data: Any) -> Dict[str, Any]:
        if revision is None:
            raise ValueError("Missing revision")
        return await asyncio.to_thread(document, self.settings_path.parent, account, kind, revision, data)

    async def get_heroic_library(self, account: str) -> Dict[str, Any]:
        settings = await self.get_settings()
        home = getattr(decky, "DECKY_USER_HOME", "")
        if not account or account != settings.get("heroicAccount") or not home:
            return {}
        return await asyncio.to_thread(read_libraries, home)

    def _save_settings_sync(self, partial: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        with self._settings_lock:
            merged = dict(self._settings)
            if isinstance(partial, dict):
                merged.update(partial)
            validated = validate_settings(merged)
            self._save_settings_to_disk(validated)
            return dict(self._settings)

    def _reset_settings_sync(self) -> Dict[str, Any]:
        with self._settings_lock:
            self._save_settings_to_disk(dict(DEFAULT_SETTINGS))
            return dict(self._settings)

    async def get_settings(self) -> Dict[str, Any]:
        # self._settings is replaced atomically with a fresh dict after disk commit,
        # so event-loop readers never need to block on _settings_lock during fsync.
        return dict(self._settings)

    async def save_settings(self, partial: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        return await asyncio.to_thread(self._save_settings_sync, partial)

    async def reset_settings(self) -> Dict[str, Any]:
        return await asyncio.to_thread(self._reset_settings_sync)

    # ------------------------------------------------------------------
    # Low-level HTTP helpers (overridable/mockable in tests)
    # ------------------------------------------------------------------

    def _http_get_text(
        self, url: str, headers: Optional[Dict[str, str]] = None
    ) -> str:
        return self._health.track(url, lambda: self._http_pool.get_text(url, headers=headers))

    def _http_get_json(self, url: str, headers: Optional[Dict[str, str]] = None) -> Any:
        raw = self._http_get_text(
            url,
            headers={"Accept": "application/json", **(headers or {})},
        )
        return self._health.track(url, lambda: json.loads(raw))

    def _http_post_json(
        self, url: str, body: Any, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        # This callback is reserved for read-only ITAD and HLTB lookups.
        return self._health.track(
            url, lambda: self._http_pool.post_json(url, body, headers=headers, retry_stale=True)
        )

    # ------------------------------------------------------------------
    # Thin Cache / Fetcher Delegates (preserved for unit test compatibility)
    # ------------------------------------------------------------------

    def _read_store_cache(self, app_ids: List[int], country: str) -> Dict[int, Dict[str, Any]]:
        return self._cache.read_store(app_ids, country)

    def _write_store_cache(self, items: List[Dict[str, Any]], country: str) -> None:
        self._cache.write_store(items, country)

    def _read_itad_id_cache(self, app_ids: List[int]) -> Dict[int, Optional[str]]:
        return self._cache.read_itad_ids(app_ids)

    def _write_itad_id_cache(self, mapping: Dict[int, Optional[str]]) -> None:
        self._cache.write_itad_ids(mapping)

    def _write_metacritic_cache(
        self, app_id: int, score: Optional[int], url: Optional[str]
    ) -> None:
        self._cache.write_metacritic_batch([(app_id, score, url)])

    def _query_hltb_sync(self, app_id: int, game_name: str) -> Dict[str, Any]:
        try:
            result = self._hltb.query_sync(app_id, game_name)
        except Exception as exc:
            self._health.failed("hltb", describe_error(exc))
            raise
        # Cooldowns and names without searchable text return before reaching the site.
        if result["status"] != "error" and normalize_game_title(game_name):
            self._health.succeeded("hltb")
        return result

    def _lookup_steam_ids_from_itad_sync(self, itad_ids: List[str]) -> Dict[str, List[int]]:
        return lookup_steam_ids_from_itad_sync(
            itad_ids,
            cache=self._cache,
            io_pool=self._itad_pool,
            http_post_json=self._http_post_json,
        )

    def _resolve_store_for_ids_sync(
        self, app_ids: List[int], country: str, force_refresh: bool, *, include_tags: bool = True
    ) -> Dict[int, Dict[str, Any]]:
        return resolve_store_for_ids_sync(
            app_ids,
            country,
            force_refresh,
            cache=self._cache,
            io_pool=self._store_pool,
            http_get_json=self._http_get_json,
            include_tags=include_tags,
        )

    def _resolve_itad_for_ids_sync(
        self,
        app_ids: List[int],
        country: str,
        api_key: str,
        force_refresh: bool,
        shops: List[int],
        drm_filter: str,
    ) -> Tuple[Dict[int, Optional[str]], Dict[int, Dict[str, Any]], Optional[str]]:
        return resolve_itad_for_ids_sync(
            app_ids,
            country,
            api_key,
            force_refresh,
            shops,
            drm_filter,
            cache=self._cache,
            io_pool=self._itad_pool,
            http_post_json=self._http_post_json,
        )

    # ------------------------------------------------------------------
    # Public RPCs
    # ------------------------------------------------------------------

    async def backups(
        self, account: str, action: str, name: str = "", digest: str = "",
    ) -> Dict[str, Any]:
        home = getattr(decky, "DECKY_USER_HOME", None)
        if not home:
            raise ValueError("Steam user home directory unavailable")
        return await asyncio.to_thread(backup, self, home, account, action, name, digest)

    async def _update_waitlist(
        self, account: str, action: str, app_ids: List[int],
    ) -> Dict[str, Any]:
        run = self._waitlist.request
        if action == "auto":
            status = await asyncio.to_thread(run, account, "status", [])
            if not status["auto"]:
                return {"skipped": True}
        if not app_ids or any(type(app_id) is not int or app_id <= 0 for app_id in app_ids):
            raise ValueError("Invalid app IDs")
        mapping = await asyncio.to_thread(self._itad_ids, app_ids)
        if any(not mapping.get(app_id) for app_id in app_ids):
            return {"error": "Some Steam games could not be matched. Refresh and review the selection."}
        unique_ids = list(dict.fromkeys(mapping[app_id] for app_id in app_ids))
        return await asyncio.to_thread(run, account, action, unique_ids)

    async def waitlist(self, account: str, action: str, values: List[Any]) -> Dict[str, Any]:
        try:
            if action in ("add", "remove", "auto"):
                return await self._update_waitlist(account, action, values)
            result = await asyncio.to_thread(self._waitlist.request, account, action, values)
            if action != "list" or "items" not in result:
                return result

            games = result["items"]
            steam_ids = await asyncio.to_thread(
                self._lookup_steam_ids_from_itad_sync, [game["id"] for game in games]
            )
            result["matches"] = await asyncio.to_thread(self._itad_ids, values)
            result["items"] = [
                {
                    "id": game["id"], "title": game["title"], "slug": game["slug"],
                    "apps": steam_ids.get(game["id"], []),
                }
                for game in games
            ]
            return result
        except Exception:
            return {"error": "ITAD request failed. Check your connection or reconnect the Waitlist."}

    async def search_store(
        self, query: str, country: str, suggest: bool = False,
    ) -> List[str] | List[Dict[str, Any]]:
        query = query.strip()[:100]
        region = normalize_country(country)
        if not query:
            return []
        url = "https://store.steampowered.com/api/storesearch/?" + urllib.parse.urlencode(
            {"term": query, "l": "english", "cc": region})
        data = await asyncio.to_thread(self._http_get_json, url)
        found = {row["id"]: row["name"] for row in data["items"]
                 if row.get("type") == "app" and type(row.get("id")) is int and row.get("name")}
        if suggest:
            return list(found.values())[:5]
        ids = list(found)[:50]
        if not ids:
            return []
        settings = await self.get_settings()
        stores, (mapping, offers, _) = await asyncio.gather(
            asyncio.to_thread(self._resolve_store_for_ids_sync, ids, region, False),
            asyncio.to_thread(self._resolve_itad_for_ids_sync, ids, region, settings["itadApiKey"],
                              False, settings["itadShops"], settings["itadDrmFilter"]))
        return [
            {
                **stores[app_id], "wishlistOrder": index, "priority": 0, "dateAdded": 0,
                "itadId": mapping.get(app_id), "itad": offers.get(app_id), "hltb": None,
                "metacriticScore": None, "metacriticUrl": None, "metacriticLoaded": False,
            }
            for index, app_id in enumerate(ids) if stores.get(app_id, {}).get("isVisible")
        ]

    async def get_bundles(
        self, country: str, app_id: int = 0, offset: int = 0,
    ) -> List[Dict[str, Any]]:
        settings = await self.get_settings()
        key = settings["itadApiKey"]
        if not key:
            return []
        region = normalize_country(country)
        selected_id = None
        if app_id:
            mapping = await asyncio.to_thread(self._itad_ids, [app_id])
            selected_id = mapping.get(app_id)
            if not selected_id:
                return []
            endpoint = "games/bundles/v2?id=" + urllib.parse.quote(selected_id)
        else:
            endpoint = "bundles/v1?limit=50&offset=" + str(max(0, int(offset)))
        url = "https://api.isthereanydeal.com/" + endpoint + "&country=" + region + "&expired=false"
        items = await asyncio.to_thread(self._http_get_json, url, itad_headers(key))
        if not isinstance(items, list):
            raise ValueError("No bundle data")
        games = [game for item in items for tier in item["tiers"] for game in tier["games"]]
        if games:
            game_ids = list(dict.fromkeys(game["id"] for game in games))
            steam_ids = await asyncio.to_thread(self._lookup_steam_ids_from_itad_sync, game_ids)
            for game in games:
                game["appIds"] = steam_ids.get(game["id"], [])
                game["selected"] = bool(selected_id and game["id"] == selected_id)
            if not app_id:
                # Resolve public compatibility in batches without sending any library data.
                apps = list(dict.fromkeys(steam_id for game in games for steam_id in game["appIds"][:1]))
                stores = await asyncio.to_thread(self._resolve_store_for_ids_sync, apps, region, False,
                                                 include_tags=False)
                for game in games:
                    game["verified"] = any(
                        stores.get(steam_id, {}).get("deckCategory") == 3 for steam_id in game["appIds"]
                    )
        return items

    def _itad_ids(self, apps: List[int]) -> Dict[int, Optional[str]]:
        return lookup_itad_ids_sync(apps, cache=self._cache, io_pool=self._itad_pool,
                                    http_post_json=self._http_post_json)

    async def get_discovery_sources(self, app_ids: List[int], country: str = "US") -> List[Dict[str, Any]]:
        """Resolve public game metadata only. Playtime and ranking stay in the client."""
        if not isinstance(app_ids, list) or len(app_ids) > 40 or any(
            type(i) is not int or not 0 < i <= 4294967295 for i in app_ids
        ):
            raise ValueError("Expected up to 40 valid Steam app IDs")
        ids = list(dict.fromkeys(app_ids))
        if not ids:
            return []
        stores = await asyncio.to_thread(
            self._resolve_store_for_ids_sync, ids, normalize_country(country), False
        )
        return [
            {"appId": i, "name": stores[i]["name"], "tags": stores[i]["tags"]}
            for i in ids if stores.get(i, {}).get("tags") and stores[i].get("name")
        ]

    async def get_wishlist(
        self,
        steam_id: str = "",
        country: str = "US",
        client_app_ids: Optional[List[int]] = None,
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        settings = dict(self._settings)

        effective_steam_id = settings["steamIdOverride"] or str(steam_id or "").strip()
        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_key = settings["itadApiKey"]
        itad_shops = settings.get("itadShops") or []
        itad_drm_filter = str(settings.get("itadDrmFilter") or "all")

        clean_client_ids: List[int] = []
        seen_client_ids: set[int] = set()
        # Client IDs always belong to the signed-in account.
        if effective_steam_id == str(steam_id or "").strip() and isinstance(client_app_ids, list):
            for raw_id in client_app_ids:
                aid = to_int(raw_id)
                if aid is not None and aid > 0 and aid not in seen_client_ids:
                    seen_client_ids.add(aid)
                    clean_client_ids.append(aid)

        # Coalesce concurrent identical non-forced requests (e.g. QAM pre-warm + WishlistPage mount)
        if not force_refresh:
            loop = asyncio.get_running_loop()
            coalesce_key = (
                effective_steam_id,
                effective_country,
                bool(itad_key),
                tuple(itad_shops),
                itad_drm_filter,
                tuple(sorted(clean_client_ids)),
            )
            existing = self._inflight_wishlist.get(coalesce_key)
            if existing is not None and not existing.done() and existing.get_loop() is loop:
                return await asyncio.shield(existing)

            task = loop.create_task(
                self._get_wishlist_impl(
                    settings,
                    effective_steam_id,
                    effective_country,
                    itad_key,
                    itad_shops,
                    itad_drm_filter,
                    clean_client_ids,
                    seen_client_ids,
                    False,
                )
            )
            self._inflight_wishlist[coalesce_key] = task
            try:
                return await asyncio.shield(task)
            finally:
                if self._inflight_wishlist.get(coalesce_key) is task:
                    self._inflight_wishlist.pop(coalesce_key, None)

        return await self._get_wishlist_impl(
            settings,
            effective_steam_id,
            effective_country,
            itad_key,
            itad_shops,
            itad_drm_filter,
            clean_client_ids,
            seen_client_ids,
            True,
        )

    async def _get_wishlist_impl(
        self,
        settings: Dict[str, Any],
        effective_steam_id: str,
        effective_country: str,
        itad_key: str,
        itad_shops: List[int],
        itad_drm_filter: str,
        clean_client_ids: List[int],
        seen_client_ids: set[int],
        force_refresh: bool,
    ) -> Dict[str, Any]:
        # Invalidate short wishlist cache if client DynamicStore reports a different app set
        if not force_refresh and clean_client_ids and effective_steam_id:
            with self._cache._mem_lock:
                cached_wl = self._cache.wishlist_mem.get(effective_steam_id)
                if cached_wl is not None:
                    cached_ids = {e["appId"] for e in cached_wl[0]}
                    if cached_ids != seen_client_ids:
                        self._cache.wishlist_mem.pop(effective_steam_id, None)

        pre_store_map: Dict[int, Dict[str, Any]] = {}
        pre_itad_id_map: Dict[int, Optional[str]] = {}
        pre_itad_overview_map: Dict[int, Dict[str, Any]] = {}
        pre_itad_error: Optional[str] = None

        if clean_client_ids:
            (
                (wishlist_entries, steam_err),
                pre_store_map,
                (pre_itad_id_map, pre_itad_overview_map, pre_itad_error),
            ) = await asyncio.gather(
                asyncio.to_thread(
                    fetch_steam_wishlist_sync,
                    effective_steam_id,
                    cache=self._cache,
                    http_get_json=self._http_get_json,
                    force_refresh=force_refresh,
                ),
                asyncio.to_thread(
                    self._resolve_store_for_ids_sync,
                    clean_client_ids,
                    effective_country,
                    force_refresh,
                ),
                asyncio.to_thread(
                    self._resolve_itad_for_ids_sync,
                    clean_client_ids,
                    effective_country,
                    itad_key,
                    force_refresh,
                    itad_shops,
                    itad_drm_filter,
                ),
            )
        else:
            wishlist_entries, steam_err = await asyncio.to_thread(
                fetch_steam_wishlist_sync,
                effective_steam_id,
                cache=self._cache,
                http_get_json=self._http_get_json,
                force_refresh=force_refresh,
            )

        source = "steam_api" if wishlist_entries else "none"
        merged_map: Dict[int, Dict[str, Any]] = {}
        for idx, entry in enumerate(wishlist_entries):
            merged_map[entry["appId"]] = {
                "appId": entry["appId"],
                "priority": entry["priority"] or (idx + 1),
                "dateAdded": entry["dateAdded"],
            }

        if clean_client_ids:
            before_len = len(merged_map)
            for aid in clean_client_ids:
                if aid not in merged_map:
                    merged_map[aid] = {
                        "appId": aid,
                        "priority": len(merged_map) + 1,
                        "dateAdded": 0,
                    }
            if before_len == 0:
                source = "client_store"
            elif len(merged_map) > before_len:
                source = "merged"

        if not merged_map:
            hint = (
                "No wishlist items found. Make sure your Steam Profile -> Game Details "
                "privacy is set to Public, or enter your 17-digit SteamID64 in plugin settings."
            )
            if steam_err:
                self._last_error = steam_err
            return {
                "status": "private_or_empty",
                "items": [],
                "totalCount": 0,
                "steamId": effective_steam_id,
                "country": effective_country,
                "source": "none",
                "itadConfigured": bool(itad_key),
                "itadError": None,
                "hltbCachedCount": 0,
                "fetchedAt": time.time(),
                "message": hint,
                "settings": settings,
            }

        app_ids = list(merged_map.keys())
        extra_ids = [aid for aid in app_ids if aid not in seen_client_ids]

        store_map = dict(pre_store_map)
        itad_id_map = dict(pre_itad_id_map)
        itad_overview_map = dict(pre_itad_overview_map)
        itad_error = pre_itad_error

        if extra_ids:
            (
                extra_store,
                (extra_itad_ids, extra_itad_ov, extra_itad_err),
                hltb_cached,
                mc_cached,
            ) = await asyncio.gather(
                asyncio.to_thread(
                    self._resolve_store_for_ids_sync,
                    extra_ids,
                    effective_country,
                    force_refresh,
                ),
                asyncio.to_thread(
                    self._resolve_itad_for_ids_sync,
                    extra_ids,
                    effective_country,
                    itad_key,
                    force_refresh,
                    itad_shops,
                    itad_drm_filter,
                ),
                asyncio.to_thread(self._cache.read_hltb_batch, app_ids),
                asyncio.to_thread(self._cache.read_metacritic_batch, app_ids),
            )
            store_map.update(extra_store)
            itad_id_map.update(extra_itad_ids)
            itad_overview_map.update(extra_itad_ov)
            if extra_itad_err and not itad_error:
                itad_error = extra_itad_err
        else:
            hltb_cached, mc_cached = await asyncio.gather(
                asyncio.to_thread(self._cache.read_hltb_batch, app_ids),
                asyncio.to_thread(self._cache.read_metacritic_batch, app_ids),
            )

        missing_store = [aid for aid in app_ids if aid not in store_map]
        cached_names = (
            await asyncio.to_thread(self._cache.read_any_cached_store_names, missing_store)
            if missing_store
            else {}
        )
        hltb_cached_count = 0
        combined: List[Dict[str, Any]] = []
        for idx, aid in enumerate(app_ids):
            wish_meta = merged_map[aid]
            store = store_map.get(aid) or build_fallback_store_item(
                aid, effective_country, name=cached_names.get(aid)
            )

            hltb_entry: Optional[Dict[str, Any]] = None
            if aid in hltb_cached:
                hltb_entry, fresh = hltb_cached[aid]
                if not fresh:
                    hltb_entry = {**hltb_entry, "stale": True}
                if hltb_entry.get("status") == "ok":
                    hltb_cached_count += 1

            mc_entry = mc_cached.get(aid)
            combined.append(
                {
                    **store,
                    "wishlistOrder": idx,
                    "priority": wish_meta["priority"],
                    "dateAdded": wish_meta["dateAdded"],
                    "itadId": itad_id_map.get(aid),
                    "itad": itad_overview_map.get(aid),
                    "hltb": hltb_entry,
                    "metacriticScore": mc_entry["score"] if mc_entry else None,
                    "metacriticUrl": mc_entry["url"] if mc_entry else None,
                    "metacriticLoaded": bool(mc_entry and mc_entry.get("loaded")),
                }
            )

        store_err = (
            f"Steam store metadata unavailable for {len(missing_store)} of {len(app_ids)} games."
            if missing_store
            else None
        )
        self._last_error = itad_error or store_err
        return {
            "status": "ok",
            "items": combined,
            "totalCount": len(combined),
            "steamId": effective_steam_id,
            "country": effective_country,
            "source": source,
            "itadConfigured": bool(itad_key),
            "itadError": itad_error,
            "hltbCachedCount": hltb_cached_count,
            "fetchedAt": time.time(),
            "message": None,
            "settings": settings,
        }

    async def fetch_hltb_batch(self, games: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        if not isinstance(games, list) or not games:
            return {"results": {}}
        results = await asyncio.to_thread(
            self._hltb.fetch_batch_sync,
            games,
            query_fn=self._query_hltb_sync,
        )
        return {"results": results}

    async def fetch_metacritic_batch(
        self, app_ids: Optional[List[int]] = None
    ) -> Dict[str, Any]:
        if not isinstance(app_ids, list) or not app_ids:
            return {"results": {}}
        results = await asyncio.to_thread(
            fetch_metacritic_batch_sync,
            app_ids,
            cache=self._cache,
            io_pool=self._mc_pool,
            http_get_json=self._http_get_json,
            rate_limit_state=self._steam_rate_limit_state,
        )
        return {"results": results}

    async def get_game_profile(self, app_id: int, country: str, source: str) -> Dict[str, Any]:
        if type(app_id) is not int or not 0 < app_id <= 4294967295:
            raise ValueError("Invalid app ID")
        if source not in ("media", "tags", "deck", "proton", "options"):
            raise ValueError("Unknown profile source")
        region = normalize_country(country)
        key = (app_id, region, source)
        cached = self._profile_cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]

        def fetch() -> Dict[str, Any]:
            steam = "https://store.steampowered.com"
            if source == "options":
                items = fetch_store_browse_chunk_sync(
                    [app_id],
                    region,
                    http_get_json=self._http_get_json,
                    include_purchase_options=True,
                )
                return {"steamOptions": items[0]["steamOptions"]} if items else {}
            if source == "media":
                url = (f"{steam}/api/appdetails?appids={app_id}&cc={region}&l=english"
                       "&filters=movies,screenshots,categories,genres,basic")
                data = self._http_get_json(url)[str(app_id)]["data"]
                return parse_media(data)
            if source == "tags":
                html = self._http_get_text(f"{steam}/app/{app_id}/?cc={region}&l=english")
                return {"tags": parse_tags(html)}
            if source == "deck":
                url = f"{steam}/saleaction/ajaxgetdeckappcompatibilityreport?nAppID={app_id}&l=english"
                return parse_deck(self._http_get_json(url))
            return parse_proton(self._http_get_json(
                f"https://www.protondb.com/api/v1/reports/summaries/{app_id}.json"))

        try:
            data = await asyncio.to_thread(self._store_pool.run, fetch)
        except Exception:
            # Missing trailers, unavailable reports and delisted games are independent.
            data = {}
        self._profile_cache[key] = (time.monotonic() + (3600 if data else 120), data)
        return data

    async def get_steam_reviews(
        self,
        app_id: int,
        sort: str = "helpful",
        sentiment: str = "all",
        deck_only: bool = False,
        cursor: str = "",
    ) -> Dict[str, Any]:
        if type(app_id) is not int or not 0 < app_id <= 4294967295:
            raise ValueError("Invalid app ID")
        clean_sort = sort if sort in STEAM_REVIEW_FILTERS else "helpful"
        clean_sentiment = sentiment if sentiment in STEAM_REVIEW_TYPES else "all"
        clean_deck = bool(deck_only)
        clean_cursor = str(cursor or "").strip()
        key = ("steam", app_id, clean_sort, clean_sentiment, clean_deck, clean_cursor)
        cached = self._reviews_cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]

        def _fetch() -> Dict[str, Any]:
            return fetch_steam_reviews_sync(
                app_id,
                sort=clean_sort,
                sentiment=clean_sentiment,
                deck_only=clean_deck,
                cursor=clean_cursor,
                http_get_json=self._http_get_json,
            )

        try:
            data = await asyncio.to_thread(self._store_pool.run, _fetch)
            result: Dict[str, Any] = {"status": "ok", **data, "message": None}
            ttl = 600 if result["reviews"] else 60
            self._reviews_cache[key] = (time.monotonic() + ttl, result)
            return result
        except Exception as exc:
            decky.logger.info(f"Steam reviews fetch failed for app {app_id}: {exc}")
            return {
                "status": "error",
                "summary": None,
                "reviews": [],
                "cursor": None,
                "hasMore": False,
                "message": "Could not load Steam reviews. Try again later.",
            }

    async def get_metacritic_reviews(
        self,
        app_id: int,
        mc_url: str = "",
        kind: str = "critic",
        sentiment: str = "all",
    ) -> Dict[str, Any]:
        if type(app_id) is not int or not 0 < app_id <= 4294967295:
            raise ValueError("Invalid app ID")
        clean_kind = "user" if kind == "user" else "critic"
        clean_sentiment = sentiment if sentiment in METACRITIC_SENTIMENT_FILTERS else "all"
        raw_url = str(mc_url or "").strip()
        key = ("mc", app_id, raw_url, clean_kind, clean_sentiment)
        cached = self._reviews_cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]

        def _fetch() -> Dict[str, Any]:
            target_url = raw_url
            if not extract_metacritic_slug(target_url):
                mc_cached = self._cache.read_metacritic_batch([app_id]).get(app_id)
                if mc_cached and mc_cached.get("url"):
                    target_url = str(mc_cached["url"])
                elif not mc_cached:
                    parsed_mc, _ = fetch_metacritic_sync(
                        app_id,
                        cache=self._cache,
                        http_get_json=self._http_get_json,
                        rate_limit_state=self._steam_rate_limit_state,
                    )
                    if parsed_mc.get("url"):
                        target_url = str(parsed_mc["url"])
            return fetch_metacritic_reviews_sync(
                target_url,
                kind=clean_kind,
                sentiment=clean_sentiment,
                http_get_text=self._http_get_text,
            )

        try:
            result = await asyncio.to_thread(self._store_pool.run, _fetch)
        except Exception as exc:
            self._health.failed("metacritic", describe_error(exc))
            decky.logger.info(f"Metacritic reviews fetch failed for app {app_id}: {exc}")
            return {
                "status": "error",
                "kind": clean_kind,
                "pageUrl": None,
                "summary": None,
                "reviews": [],
                "message": "Could not load Metacritic reviews. Try again later.",
            }

        failure = result.pop("failure", None)
        if failure:
            self._health.failed("metacritic", failure)
        elif result["summary"] or result["reviews"]:
            self._health.succeeded("metacritic")

        if result.get("status") == "ok":
            self._reviews_cache[key] = (time.monotonic() + 1800, result)
        elif result.get("status") == "unavailable":
            self._reviews_cache[key] = (time.monotonic() + 300, result)
        return result

    async def get_price_history(self, game_id: str, country: str = "US") -> Dict[str, Any]:
        settings = dict(self._settings)
        region = normalize_country(settings["country"], fallback=country or "US")
        return await asyncio.to_thread(
            fetch_price_history_sync, game_id, region, settings["itadApiKey"], settings["itadShops"],
            cache=self._cache, http_get_json=lambda url, headers: self._itad_pool.run(
                self._http_get_json, url, headers
            ),
        )

    async def get_game_deals(
        self, app_id: int, country: str = "US", game_name: str = "", include_metadata: bool = True
    ) -> Dict[str, Any]:
        aid = to_int(app_id, 0) or 0
        settings = dict(self._settings)
        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_key = settings["itadApiKey"]
        itad_shops = sorted(
            {int(s) for s in (settings.get("itadShops") or []) if isinstance(s, int) and s > 0}
        )
        drm_filter = str(settings.get("itadDrmFilter") or "all")
        cache_scope = build_itad_cache_scope(effective_country, itad_shops, drm_filter)

        itad_task = asyncio.to_thread(
            fetch_game_itad_deals_sync,
            aid,
            effective_country,
            itad_key,
            itad_shops,
            drm_filter,
            cache_scope,
            cache=self._cache,
            io_pool=self._itad_pool,
            http_post_json=self._http_post_json,
        )
        hltb_task = (
            self.fetch_hltb_batch([{"appId": aid, "name": game_name}])
            if (include_metadata and aid > 0 and game_name)
            else None
        )
        mc_task = self.fetch_metacritic_batch([aid]) if include_metadata and aid > 0 else None

        async def _empty_res() -> Dict[str, Any]:
            return {"results": {}}

        (itad_id, itad_url, deals, itad_error), hltb_res, mc_res = await asyncio.gather(
            itad_task,
            hltb_task if hltb_task is not None else _empty_res(),
            mc_task if mc_task is not None else _empty_res(),
        )

        hltb_entry: Optional[Dict[str, Any]] = (hltb_res.get("results") or {}).get(str(aid))
        mc_entry: Dict[str, Any] = (mc_res.get("results") or {}).get(str(aid)) or {
            "score": None,
            "url": None,
            "loaded": False,
        }

        if not itad_url and aid > 0:
            itad_url = f"https://isthereanydeal.com/steam/app/{aid}/"

        return {
            "appId": aid,
            "itadId": itad_id,
            "itadUrl": itad_url,
            "deals": deals,
            "hltb": hltb_entry,
            "metacriticScore": mc_entry.get("score"),
            "metacriticUrl": mc_entry.get("url"),
            "metacriticLoaded": bool(mc_entry.get("loaded")),
            "itadConfigured": bool(itad_key),
            "itadError": itad_error,
        }

    async def get_hot_deals(
        self,
        country: str = "US",
        excluded_app_ids: Optional[List[int]] = None,
        sort_mode: str = "hot",
        offset: int = 0,
        limit: int = 100,
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        settings = dict(self._settings)

        return await discover(
            settings, country, excluded_app_ids, sort_mode, offset, limit, force_refresh,
            cache=self._cache, itad_pool=self._itad_pool, post_json=self._http_post_json,
            get_chart=lambda url: self._store_pool.run(self._http_get_json, url),
            lookup_ids=self._lookup_steam_ids_from_itad_sync, resolve_store=self._resolve_store_for_ids_sync,
        )

    # ------------------------------------------------------------------
    # Ignored Apps RPCs
    # ------------------------------------------------------------------

    async def ignore_app(
        self, app_id: int, reason: str = "not_interested"
    ) -> Dict[str, Any]:
        return await asyncio.to_thread(self._cache.ignore_app, app_id, reason)

    async def unignore_app(self, app_id: int) -> Dict[str, Any]:
        return await asyncio.to_thread(self._cache.unignore_app, app_id)

    async def unignore_apps(self, app_ids: List[int]) -> Dict[str, Any]:
        return await asyncio.to_thread(self._cache.unignore_apps, app_ids)

    async def get_ignored_apps(self) -> List[int]:
        ids = await asyncio.to_thread(self._cache.read_ignored_app_ids)
        return sorted(ids)

    async def get_ignored_apps_details(self, country: str = "US") -> List[Dict[str, Any]]:
        """Return ignored apps with resolved game names, reasons, and timestamps."""
        settings = dict(self._settings)
        effective_country = normalize_country(settings["country"], fallback=country or "US")

        def _load_details() -> List[Dict[str, Any]]:
            rows = self._cache.read_ignored_apps_rows()
            if not rows:
                return []
            app_ids = [r["appId"] for r in rows]
            names = self._cache.read_any_cached_store_names(app_ids)
            missing_ids = [aid for aid in app_ids if aid not in names][:50]
            if missing_ids:
                fetched = fetch_store_browse_batch_sync(
                    missing_ids,
                    effective_country,
                    cache=self._cache,
                    io_pool=self._store_pool,
                    http_get_json=self._http_get_json,
                )
                for aid, store in fetched.items():
                    if store_has_real_name(store, aid):
                        names[aid] = str(store["name"])
            return [
                {
                    "appId": r["appId"],
                    "name": names.get(r["appId"]) or f"App {r['appId']}",
                    "reason": r["reason"],
                    "ignoredAt": r["ignoredAt"],
                }
                for r in rows
            ]

        return await asyncio.to_thread(_load_details)

    # ------------------------------------------------------------------
    # ITAD Shops, Key Testing, Maintenance & Diagnostics
    # ------------------------------------------------------------------

    async def get_itad_shops(self, country: str = "US") -> List[Dict[str, Any]]:
        effective_country = normalize_country(country, fallback="US")
        return await asyncio.to_thread(
            self._itad_pool.run,
            fetch_itad_shops_sync,
            effective_country,
            cache=self._cache,
            http_get_json=self._http_get_json,
        )

    async def test_itad_key(self, api_key: str = "") -> Dict[str, Any]:
        key_to_test = str(api_key or "").strip()
        if not key_to_test:
            key_to_test = self._settings["itadApiKey"]
        if not key_to_test:
            return {"ok": False, "message": "Enter an IsThereAnyDeal API key first."}
        return await asyncio.to_thread(
            self._itad_pool.run,
            test_itad_key_sync,
            key_to_test,
            http_post_json=self._http_post_json,
        )

    async def clear_cache(self) -> Dict[str, Any]:
        try:
            await asyncio.to_thread(self._cache.clear_caches)
            await asyncio.to_thread(self._hltb.reset_cache)
            self._profile_cache.clear()
            self._reviews_cache.clear()
            return {"ok": True, "message": "Cleared wishlist, ITAD, HLTB, and Metacritic caches."}
        except Exception as exc:
            decky.logger.error(f"Failed to clear cache: {exc}")
            return {"ok": False, "message": str(exc)}

    async def get_diagnostics(self) -> Dict[str, Any]:
        counts = await asyncio.to_thread(self._cache.get_diagnostics_counts)
        settings = dict(self._settings)

        return {
            **counts,
            "itadConfigured": bool(settings["itadApiKey"]),
            "country": settings["country"],
            "lastError": self._last_error,
            "services": self._health.snapshot(),
        }

    # ------------------------------------------------------------------
    # Controller-Friendly ITAD Key Setup (File Import & LAN QR Server)
    # ------------------------------------------------------------------

    async def import_itad_key_from_file(self, file_path: str) -> Dict[str, Any]:
        raw_path = str(file_path or "").strip()
        if not raw_path:
            return {"ok": False, "message": "No file selected.", "keySaved": False}
        target = Path(raw_path)

        def _read_key_file() -> Tuple[bool, str]:
            if not target.is_file():
                return False, ""
            with target.open("rb") as fh:
                raw = fh.read(4096)
            return True, raw.decode("utf-8", errors="replace")

        try:
            exists, content = await asyncio.to_thread(_read_key_file)
        except Exception as exc:
            return {"ok": False, "message": f"Failed to read file: {exc}", "keySaved": False}
        if not exists:
            return {"ok": False, "message": "Selected file does not exist.", "keySaved": False}

        extracted = extract_api_key_from_text(content)
        if not extracted:
            return {
                "ok": False,
                "message": "Could not find a valid single-line API key inside that file.",
                "keySaved": False,
            }

        await self.save_settings({"itadApiKey": extracted})
        probe = await self.test_itad_key(extracted)
        if probe.get("ok"):
            return {
                "ok": True,
                "message": "Imported & verified ITAD API key from file!",
                "keySaved": True,
            }
        return {
            "ok": False,
            "message": f"Key saved from file, but verification failed: {probe.get('message')}",
            "keySaved": True,
        }

    async def stop_key_setup_server(self) -> Dict[str, Any]:
        await asyncio.to_thread(self._key_server.stop_sync)
        return {"ok": True, "running": False}

    async def get_key_setup_status(self) -> Dict[str, Any]:
        return await asyncio.to_thread(self._key_server.get_status)

    async def start_key_setup_server(
        self,
        bind_host: str = "0.0.0.0",
        ttl_seconds: float = KEY_SETUP_TTL_SECONDS,
    ) -> Dict[str, Any]:
        return await asyncio.to_thread(
            self._key_server.start_sync, bind_host, ttl_seconds
        )
