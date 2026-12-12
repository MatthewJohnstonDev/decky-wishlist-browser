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
from py_modules.game_profile import parse_deck, parse_media, parse_proton, parse_tags  # noqa: E402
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
        self._io_pool = concurrent.futures.ThreadPoolExecutor(
            max_workers=12, thread_name_prefix="dwb-io"
        )
        self._store_pool = ServicePool(self._io_pool, STORE_BROWSE_WORKERS)
        self._itad_pool = ServicePool(self._io_pool, ITAD_CHUNK_WORKERS)
        self._mc_pool = ServicePool(self._io_pool, MC_BATCH_WORKERS)
        self._steam_rate_limit_state: List[float] = [0.0]
        self._inflight_wishlist: Dict[Tuple[Any, ...], asyncio.Task[Dict[str, Any]]] = {}
        self._profile_cache = BoundedLRUDict(512)
        self._last_error: Optional[str] = None
        self._settings: Dict[str, Any] = dict(DEFAULT_SETTINGS)

        settings_dir = Path(getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", "."))
        runtime_dir = Path(getattr(decky, "DECKY_PLUGIN_RUNTIME_DIR", "."))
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
        hltb_cfg = self._cache.preload_l1_sync()
        if hltb_cfg is not None:
            self._hltb.set_preloaded_config(hltb_cfg)

    async def _main(self) -> None:
        self._ensure_initialized()
        await asyncio.to_thread(self._preload_l1_cache_sync)
        decky.logger.info("Wishlist Browser backend initialized.")

    async def _unload(self) -> None:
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

    async def get_settings(self) -> Dict[str, Any]:
        with self._settings_lock:
            return dict(self._settings)

    async def save_settings(self, partial: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        with self._settings_lock:
            merged = dict(self._settings)
            if isinstance(partial, dict):
                merged.update(partial)
            self._save_settings_to_disk(validate_settings(merged))
            return dict(self._settings)

    async def reset_settings(self) -> Dict[str, Any]:
        with self._settings_lock:
            self._save_settings_to_disk(dict(DEFAULT_SETTINGS))
            return dict(self._settings)

    # ------------------------------------------------------------------
    # Low-level HTTP helpers (overridable/mockable in tests)
    # ------------------------------------------------------------------

    def _http_get_text(
        self, url: str, headers: Optional[Dict[str, str]] = None
    ) -> str:
        return self._http_pool.get_text(url, headers=headers)

    def _http_get_json(self, url: str, headers: Optional[Dict[str, str]] = None) -> Any:
        raw = self._http_get_text(
            url,
            headers={"Accept": "application/json", **(headers or {})},
        )
        return json.loads(raw)

    def _http_post_json(
        self, url: str, body: Any, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        return self._http_pool.post_json(url, body, headers=headers)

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
        return self._hltb.query_sync(app_id, game_name)

    def _lookup_steam_ids_from_itad_sync(self, itad_ids: List[str]) -> Dict[str, List[int]]:
        return lookup_steam_ids_from_itad_sync(
            itad_ids,
            cache=self._cache,
            io_pool=self._itad_pool,
            http_post_json=self._http_post_json,
        )

    def _resolve_store_for_ids_sync(
        self, app_ids: List[int], country: str, force_refresh: bool
    ) -> Dict[int, Dict[str, Any]]:
        return resolve_store_for_ids_sync(
            app_ids,
            country,
            force_refresh,
            cache=self._cache,
            io_pool=self._store_pool,
            http_get_json=self._http_get_json,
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

    async def get_alert_prices(
        self, app_ids: List[int], country: str = "US", steam_only: bool = False
    ) -> Dict[str, Any]:
        """Check only watched games, sharing the browser's caches and store filters."""
        ids = list(dict.fromkeys(i for i in app_ids if type(i) is int and 0 < i <= 4294967295))
        if not ids or len(ids) > 50:
            raise ValueError("Expected 1 to 50 app IDs")
        settings = await self.get_settings()
        region = normalize_country(settings["country"], fallback=country or "US")
        key = settings["itadApiKey"]
        store = asyncio.to_thread(self._resolve_store_for_ids_sync, ids, region, False)
        offers, error = {}, None
        if key and not steam_only:
            stores, (_, offers, error) = await asyncio.gather(
                store, asyncio.to_thread(
                    self._resolve_itad_for_ids_sync, ids, region, key, False,
                    settings["itadShops"], settings["itadDrmFilter"],
                ),
            )
        else:
            stores = await store
        fields = ("priceCents", "originalPriceCents", "discountPct", "discountEndDate", "isFree")
        items = []
        for aid in ids:
            listing = stores.get(aid) or build_fallback_store_item(aid, region)
            items.append({
                **{field: listing.get(field) for field in fields},
                "appId": aid, "country": region, "itad": offers.get(aid),
            })
        return {"items": items, "itadError": bool(error), "itadConfigured": bool(key)}

    async def get_wishlist(
        self,
        steam_id: str = "",
        country: str = "US",
        client_app_ids: Optional[List[int]] = None,
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        with self._settings_lock:
            settings = dict(self._settings)

        effective_steam_id = settings["steamIdOverride"] or str(steam_id or "").strip()
        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_key = settings["itadApiKey"]
        itad_shops = settings.get("itadShops") or []
        itad_drm_filter = str(settings.get("itadDrmFilter") or "all")

        clean_client_ids: List[int] = []
        seen_client_ids: set[int] = set()
        if isinstance(client_app_ids, list):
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

        hltb_cached_count = 0
        combined: List[Dict[str, Any]] = []
        for idx, aid in enumerate(app_ids):
            wish_meta = merged_map[aid]
            store = store_map.get(aid) or build_fallback_store_item(aid, effective_country)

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

        self._last_error = itad_error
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
        if source not in ("media", "tags", "deck", "proton"):
            raise ValueError("Unknown profile source")
        region = normalize_country(country)
        key = (app_id, region, source)
        cached = self._profile_cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]

        def fetch():
            steam = "https://store.steampowered.com"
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

    async def get_price_history(self, game_id: str, country: str = "US") -> Dict[str, Any]:
        with self._settings_lock:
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
        with self._settings_lock:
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
        with self._settings_lock:
            settings = dict(self._settings)

        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_key = settings["itadApiKey"]
        itad_shops = sorted(
            {int(s) for s in (settings.get("itadShops") or []) if isinstance(s, int) and s > 0}
        )
        drm_filter = str(settings.get("itadDrmFilter") or "all")
        clean_sort = sort_mode if sort_mode in HOT_DEALS_SORT_MAP else "hot"
        clean_offset = max(0, to_int(offset, 0) or 0)
        clean_limit = max(1, min(200, to_int(limit, 100) or 100))

        if not itad_key:
            return {
                "status": "no_itad_key",
                "items": [],
                "nextOffset": 0,
                "hasMore": False,
                "excludedCount": 0,
                "country": effective_country,
                "itadConfigured": False,
                "itadError": None,
                "fetchedAt": time.time(),
                "message": (
                    "Add a free IsThereAnyDeal API key in Quick Access Menu → Wishlist Browser "
                    "→ Settings to browse Discover."
                ),
            }

        excluded_set: set[int] = set()
        if isinstance(excluded_app_ids, list):
            for raw_id in excluded_app_ids:
                aid = to_int(raw_id)
                if aid and aid > 0:
                    excluded_set.add(aid)
        local_ignored = await asyncio.to_thread(self._cache.read_ignored_app_ids)
        excluded_set.update(local_ignored)

        req_payload = build_itad_hot_deals_request(
            country=effective_country,
            offset=clean_offset,
            limit=clean_limit,
            sort_mode=clean_sort,
            shops=itad_shops,
            drm_filter=drm_filter,
        )
        cache_key = json.dumps(req_payload, sort_keys=True)
        now = time.time()
        parsed_deals: Optional[Dict[str, Any]] = None

        if not force_refresh:
            with self._cache._mem_lock:
                cached_entry = self._cache.itad_hot_deals_cache.get(cache_key)
            if cached_entry is not None and (now - cached_entry[1]) < ITAD_HOT_DEALS_TTL_SECONDS:
                parsed_deals = cached_entry[0]

        if parsed_deals is None:
            url = "https://api.isthereanydeal.com/deals/v2"
            try:
                raw_resp = await asyncio.to_thread(
                    self._itad_pool.run, self._http_post_json, url, req_payload,
                    headers=itad_headers(itad_key),
                )
                parsed_deals = parse_itad_deals_response(raw_resp)
                with self._cache._mem_lock:
                    self._cache.itad_hot_deals_cache[cache_key] = (parsed_deals, now)
            except urllib.error.HTTPError as exc:
                err_msg = (
                    "Invalid IsThereAnyDeal API key (HTTP 401/403)."
                    if exc.code in (401, 403)
                    else (
                        "IsThereAnyDeal rate limit reached; try again shortly."
                        if exc.code == 429
                        else f"IsThereAnyDeal Discover request failed (HTTP {exc.code})."
                    )
                )
                return {
                    "status": "error",
                    "items": [],
                    "nextOffset": clean_offset,
                    "hasMore": False,
                    "excludedCount": 0,
                    "country": effective_country,
                    "itadConfigured": True,
                    "itadError": err_msg,
                    "fetchedAt": time.time(),
                    "message": err_msg,
                }
            except Exception as exc:
                err_msg = f"Failed to load Discover from IsThereAnyDeal: {type(exc).__name__}"
                return {
                    "status": "error",
                    "items": [],
                    "nextOffset": clean_offset,
                    "hasMore": False,
                    "excludedCount": 0,
                    "country": effective_country,
                    "itadConfigured": True,
                    "itadError": err_msg,
                    "fetchedAt": time.time(),
                    "message": err_msg,
                }

        raw_items = parsed_deals.get("items") or []
        itad_ids = [item["itadId"] for item in raw_items if item.get("itadId")]
        gid_to_appids = await asyncio.to_thread(self._lookup_steam_ids_from_itad_sync, itad_ids)

        kept_entries: List[Tuple[List[int], Dict[str, Any]]] = []
        seen_gids: set[str] = set()
        excluded_count = 0

        for item in raw_items:
            itad_type = str(item.get("type") or "").strip().lower()
            if itad_type and itad_type != "game":
                continue
            gid = item.get("itadId")
            candidate_aids = gid_to_appids.get(gid) if gid else []
            if not candidate_aids:
                continue
            if any(aid in excluded_set for aid in candidate_aids):
                excluded_count += 1
                continue
            if gid in seen_gids:
                continue
            deal_summary = item.get("deal")
            if drm_filter != "all" and not matches_itad_drm_filter(deal_summary, drm_filter):
                continue
            seen_gids.add(gid)
            kept_entries.append((candidate_aids, item))

        all_candidate_ids: List[int] = []
        seen_cand_ids: set[int] = set()
        for cands, _ in kept_entries:
            for cid in cands:
                if cid not in seen_cand_ids:
                    seen_cand_ids.add(cid)
                    all_candidate_ids.append(cid)

        store_map = await asyncio.to_thread(
            self._resolve_store_for_ids_sync,
            all_candidate_ids,
            effective_country,
            force_refresh,
        )

        resolved_entries: List[Tuple[int, Optional[Dict[str, Any]], Dict[str, Any]]] = []
        seen_app_ids: set[int] = set()
        for candidate_aids, item in kept_entries:
            selected = select_best_steam_candidate(candidate_aids, store_map)
            if selected is None:
                continue
            aid, raw_store = selected
            if aid in seen_app_ids:
                continue
            seen_app_ids.add(aid)
            resolved_entries.append((aid, raw_store, item))

        app_ids = [aid for aid, _, _ in resolved_entries]
        hltb_cached, mc_cached = await asyncio.gather(
            asyncio.to_thread(self._cache.read_hltb_batch, app_ids),
            asyncio.to_thread(self._cache.read_metacritic_batch, app_ids),
        )

        combined: List[Dict[str, Any]] = []
        for idx, (aid, raw_store, item) in enumerate(resolved_entries):
            deal_summary = item["deal"]
            slug = item.get("slug")
            gid = item["itadId"]
            use_store = raw_store if store_has_real_name(raw_store, aid) else None
            store = use_store or build_fallback_store_item(
                aid,
                effective_country,
                name=item["title"],
                header_image=item.get("headerImage"),
                price_cents=(
                    deal_summary.get("priceCents") if deal_summary.get("shopId") == 61 else None
                ),
                original_price_cents=(
                    deal_summary.get("regularCents") if deal_summary.get("shopId") == 61 else None
                ),
                discount_pct=(
                    deal_summary.get("cut") or 0 if deal_summary.get("shopId") == 61 else 0
                ),
            )

            hl = item.get("historyLow")
            flag = str(deal_summary.get("flag") or "").upper()
            lowest_summary: Optional[Dict[str, Any]] = None
            if hl and hl.get("priceCents") is not None:
                lowest_summary = {
                    "shopId": deal_summary.get("shopId"),
                    "shopName": deal_summary.get("shopName") or "Store",
                    "priceAmount": hl.get("priceAmount"),
                    "priceCents": hl.get("priceCents"),
                    "regularAmount": deal_summary.get("regularAmount"),
                    "regularCents": deal_summary.get("regularCents"),
                    "currency": hl.get("currency") or deal_summary.get("currency") or "USD",
                    "cut": deal_summary.get("cut") or 0,
                    "url": None,
                    "timestamp": None,
                    "expiry": None,
                    "voucher": None,
                }
            elif flag in ("H", "N") and deal_summary.get("priceCents") is not None:
                lowest_summary = {
                    "shopId": deal_summary.get("shopId"),
                    "shopName": deal_summary.get("shopName") or "Store",
                    "priceAmount": deal_summary.get("priceAmount"),
                    "priceCents": deal_summary.get("priceCents"),
                    "regularAmount": deal_summary.get("regularAmount"),
                    "regularCents": deal_summary.get("regularCents"),
                    "currency": deal_summary.get("currency") or "USD",
                    "cut": deal_summary.get("cut") or 0,
                    "url": None,
                    "timestamp": deal_summary.get("timestamp"),
                    "expiry": None,
                    "voucher": None,
                }

            itad_url = (
                f"https://isthereanydeal.com/game/{urllib.parse.quote(slug)}/info/"
                if slug
                else f"https://isthereanydeal.com/steam/app/{aid}/"
            )
            itad_overview = {
                "itadId": gid,
                "itadUrl": itad_url,
                "bundledCount": 0,
                "current": deal_summary,
                "lowest": lowest_summary,
            }

            hltb_entry: Optional[Dict[str, Any]] = None
            if aid in hltb_cached:
                hltb_entry, fresh = hltb_cached[aid]
                if not fresh:
                    hltb_entry = {**hltb_entry, "stale": True}

            mc_entry = mc_cached.get(aid)
            combined.append(
                {
                    **store,
                    "wishlistOrder": clean_offset + idx,
                    "priority": 0,
                    "dateAdded": 0,
                    "itadId": gid,
                    "itad": itad_overview,
                    "hltb": hltb_entry,
                    "metacriticScore": mc_entry["score"] if mc_entry else None,
                    "metacriticUrl": mc_entry["url"] if mc_entry else None,
                    "metacriticLoaded": bool(mc_entry and mc_entry.get("loaded")),
                }
            )

        return {
            "status": "ok",
            "items": combined,
            "nextOffset": parsed_deals.get("nextOffset", clean_offset + len(raw_items)),
            "hasMore": bool(parsed_deals.get("hasMore")),
            "excludedCount": excluded_count,
            "country": effective_country,
            "itadConfigured": True,
            "itadError": None,
            "fetchedAt": time.time(),
            "message": None,
        }

    # ------------------------------------------------------------------
    # Ignored Apps RPCs
    # ------------------------------------------------------------------

    async def ignore_app(
        self, app_id: int, reason: str = "not_interested"
    ) -> Dict[str, Any]:
        return await asyncio.to_thread(self._cache.ignore_app, app_id, reason)

    async def unignore_app(self, app_id: int) -> Dict[str, Any]:
        return await asyncio.to_thread(self._cache.unignore_app, app_id)

    async def get_ignored_apps(self) -> List[int]:
        ids = await asyncio.to_thread(self._cache.read_ignored_app_ids)
        return sorted(ids)

    async def get_ignored_apps_details(self, country: str = "US") -> List[Dict[str, Any]]:
        """Return ignored apps with resolved game names, reasons, and timestamps."""
        with self._settings_lock:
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
            with self._settings_lock:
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
            self._hltb.reset_cache()
            self._profile_cache.clear()
            return {"ok": True, "message": "Cleared wishlist, ITAD, HLTB, and Metacritic caches."}
        except Exception as exc:
            decky.logger.error(f"Failed to clear cache: {exc}")
            return {"ok": False, "message": str(exc)}

    async def get_diagnostics(self) -> Dict[str, Any]:
        counts = await asyncio.to_thread(self._cache.get_diagnostics_counts)
        with self._settings_lock:
            settings = dict(self._settings)

        return {
            **counts,
            "itadConfigured": bool(settings["itadApiKey"]),
            "country": settings["country"],
            "lastError": self._last_error,
        }

    # ------------------------------------------------------------------
    # Controller-Friendly ITAD Key Setup (File Import & LAN QR Server)
    # ------------------------------------------------------------------

    async def import_itad_key_from_file(self, file_path: str) -> Dict[str, Any]:
        raw_path = str(file_path or "").strip()
        if not raw_path:
            return {"ok": False, "message": "No file selected.", "keySaved": False}
        target = Path(raw_path)
        if not target.is_file():
            return {"ok": False, "message": "Selected file does not exist.", "keySaved": False}

        try:
            content = await asyncio.to_thread(
                lambda: target.read_bytes()[:4096].decode("utf-8", errors="replace")
            )
        except Exception as exc:
            return {"ok": False, "message": f"Failed to read file: {exc}", "keySaved": False}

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
