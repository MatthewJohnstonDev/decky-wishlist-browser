from __future__ import annotations

import collections
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, Generic, List, Optional, Tuple, TypeVar

import decky

STORE_CACHE_TTL_SECONDS = 30 * 60              # 30 minutes
ITAD_ID_CACHE_TTL_SECONDS = 30 * 24 * 3600     # 30 days
ITAD_MISS_TTL_SECONDS = 24 * 3600              # 24 hours
ITAD_OVERVIEW_TTL_SECONDS = 60 * 60            # 60 minutes
ITAD_SHOPS_TTL_SECONDS = 24 * 3600             # 24 hours
ITAD_HOT_DEALS_TTL_SECONDS = 5 * 60            # 5 minutes
HLTB_CACHE_TTL_SECONDS = 14 * 24 * 3600        # 14 days
HLTB_ERROR_TTL_SECONDS = 6 * 3600              # 6 hours
METACRITIC_CACHE_TTL_SECONDS = 14 * 24 * 3600  # 14 days
METACRITIC_MISS_TTL_SECONDS = 7 * 24 * 3600    # 7 days
HLTB_CONFIG_TTL_SECONDS = 24 * 3600            # 24 hours (persisted in SQLite)
HLTB_TOKEN_TTL_SECONDS = 600                   # 10 minutes
WISHLIST_MEM_TTL_SECONDS = 60                  # 1 minute (short warm-reopen cache)
GAME_PRICES_TTL_SECONDS = 5 * 60               # 5 minutes
HLTB_SCHEMA_VERSION = 2
SQLITE_IN_CHUNK_SIZE = 500

# L1 in-memory size bounds to prevent unbounded growth across multi-week sleep/wake sessions
L1_STORE_MAX_ENTRIES = 4000
L1_ITAD_ID_MAX_ENTRIES = 8000
L1_ITAD_REV_MAX_ENTRIES = 8000
L1_ITAD_OV_MAX_ENTRIES = 4000
L1_HLTB_MAX_ENTRIES = 4000
L1_MC_MAX_ENTRIES = 4000
L1_GAME_PRICES_MAX_ENTRIES = 500
L1_WISHLIST_MAX_ENTRIES = 16
L1_HOT_DEALS_MAX_ENTRIES = 64
L1_ITAD_SHOPS_MAX_ENTRIES = 32

K = TypeVar("K")
V = TypeVar("V")


def _to_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    if value is None or isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


class BoundedLRUDict(collections.OrderedDict, Generic[K, V]):
    """OrderedDict with a hard upper bound that evicts least-recently-used entries."""

    def __init__(self, maxsize: int) -> None:
        super().__init__()
        self.maxsize = max(1, int(maxsize))

    def __setitem__(self, key: K, value: V) -> None:
        if key in self:
            self.move_to_end(key)
        super().__setitem__(key, value)
        while len(self) > self.maxsize:
            self.popitem(last=False)

    def get(self, key: K, default: Any = None) -> Any:
        if key in self:
            self.move_to_end(key)
            return super().__getitem__(key)
        return default

    def setdefault(self, key: K, default: Any = None) -> Any:
        if key in self:
            self.move_to_end(key)
            return super().__getitem__(key)
        self[key] = default
        return default


class CacheStore:
    """Two-tier SQLite (L2) + bounded in-memory LRU (L1) cache manager."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.tag_lock = threading.Lock()
        self.tag_names: Dict[int, str] = {}
        self.tag_retry_at = 0.0
        self._db_lock = threading.Lock()
        self._mem_lock = threading.Lock()
        self._db_conn: Optional[sqlite3.Connection] = None
        self._cache_gen = 0
        self._ignored_gen = 0

        self.store_mem: BoundedLRUDict[Tuple[int, str], Tuple[Dict[str, Any], float]] = (
            BoundedLRUDict(L1_STORE_MAX_ENTRIES)
        )
        self.itad_id_mem: BoundedLRUDict[int, Tuple[Optional[str], float]] = BoundedLRUDict(
            L1_ITAD_ID_MAX_ENTRIES
        )
        self.itad_rev_mem: BoundedLRUDict[str, Tuple[List[int], float]] = BoundedLRUDict(
            L1_ITAD_REV_MAX_ENTRIES
        )
        self.itad_ov_mem: BoundedLRUDict[Tuple[int, str], Tuple[Dict[str, Any], float]] = (
            BoundedLRUDict(L1_ITAD_OV_MAX_ENTRIES)
        )
        self.hltb_mem: BoundedLRUDict[int, Tuple[Dict[str, Any], float]] = BoundedLRUDict(
            L1_HLTB_MAX_ENTRIES
        )
        self.mc_mem: BoundedLRUDict[int, Tuple[Dict[str, Any], float]] = BoundedLRUDict(
            L1_MC_MAX_ENTRIES
        )
        self.history_mem: BoundedLRUDict = BoundedLRUDict(12)
        self.history_lock = threading.Lock()
        self.history_retry_at = 0.0
        self.game_prices_mem: BoundedLRUDict[Tuple[int, str], Tuple[List[Dict[str, Any]], float]] = (
            BoundedLRUDict(L1_GAME_PRICES_MAX_ENTRIES)
        )
        self.wishlist_mem: BoundedLRUDict[str, Tuple[List[Dict[str, Any]], float]] = BoundedLRUDict(
            L1_WISHLIST_MAX_ENTRIES
        )
        self.itad_shops_cache: BoundedLRUDict[str, Tuple[List[Dict[str, Any]], float]] = (
            BoundedLRUDict(L1_ITAD_SHOPS_MAX_ENTRIES)
        )
        self.steam_charts = {}
        self.itad_hot_deals_cache: BoundedLRUDict[str, Tuple[Dict[str, Any], float]] = (
            BoundedLRUDict(L1_HOT_DEALS_MAX_ENTRIES)
        )
        self.ignored_mem: Optional[set[int]] = None

    @staticmethod
    def chunk_list(items: List[Any], size: int = SQLITE_IN_CHUNK_SIZE) -> List[List[Any]]:
        return [items[i : i + size] for i in range(0, len(items), size)]

    def init_db(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self._db_lock:
            if self._db_conn is not None:
                return
            conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.execute("PRAGMA temp_store=MEMORY")
            conn.execute("PRAGMA cache_size=-8000")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS store_items (
                    app_id INTEGER NOT NULL,
                    country TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    PRIMARY KEY (app_id, country)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS itad_ids (
                    app_id INTEGER PRIMARY KEY,
                    itad_id TEXT NOT NULL,
                    fetched_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS itad_reverse_ids (
                    itad_id TEXT PRIMARY KEY,
                    app_ids TEXT NOT NULL,
                    fetched_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS itad_overview (
                    app_id INTEGER NOT NULL,
                    country TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    PRIMARY KEY (app_id, country)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS hltb_cache (
                    app_id INTEGER PRIMARY KEY,
                    game_name TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    schema_version INTEGER NOT NULL DEFAULT 2
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS metacritic_cache (
                    app_id INTEGER PRIMARY KEY,
                    score INTEGER,
                    url TEXT,
                    fetched_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS ignored_apps (
                    app_id INTEGER PRIMARY KEY,
                    ignored_at REAL NOT NULL,
                    reason TEXT NOT NULL DEFAULT 'not_interested'
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS kv_cache (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    fetched_at REAL NOT NULL
                )
                """
            )
            try:
                conn.execute(
                    "ALTER TABLE ignored_apps ADD COLUMN reason TEXT NOT NULL DEFAULT 'not_interested'"
                )
            except sqlite3.OperationalError:
                pass
            for table in ("store_items", "itad_ids", "itad_reverse_ids", "itad_overview", "metacritic_cache"):
                conn.execute(f"CREATE INDEX IF NOT EXISTS idx_{table}_time ON {table}(fetched_at)")
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_hltb_schema_time ON hltb_cache(schema_version, fetched_at)"
            )
            conn.commit()
            self._db_conn = conn

    def close(self) -> None:
        with self._db_lock:
            if self._db_conn is not None:
                try:
                    self._db_conn.close()
                except Exception:
                    pass
                self._db_conn = None

    def prune_expired(self) -> None:
        """Run at most once a day on startup. Keep ignored labels and stale HLTB fallbacks."""
        if self.read_kv("last_prune", 24 * 3600) is not None:
            return
        now = time.time()
        with self._db_lock:
            db = self._db_conn
            if db is None:
                return
            with db:
                db.execute(
                    "DELETE FROM store_items WHERE fetched_at < ? "
                    "AND app_id NOT IN (SELECT app_id FROM ignored_apps)",
                    (now - STORE_CACHE_TTL_SECONDS,),
                )
                for table, ttl in (
                    ("itad_ids", ITAD_ID_CACHE_TTL_SECONDS),
                    ("itad_reverse_ids", ITAD_ID_CACHE_TTL_SECONDS),
                    ("itad_overview", ITAD_OVERVIEW_TTL_SECONDS),
                    ("metacritic_cache", METACRITIC_CACHE_TTL_SECONDS),
                ):
                    db.execute(f"DELETE FROM {table} WHERE fetched_at < ?", (now - ttl,))
                db.execute(
                    "DELETE FROM hltb_cache WHERE schema_version != ? OR fetched_at < ?",
                    (HLTB_SCHEMA_VERSION, now - 2 * HLTB_CACHE_TTL_SECONDS),
                )
                db.execute(
                    "INSERT OR REPLACE INTO kv_cache(key, value, fetched_at) VALUES ('last_prune', '1', ?)",
                    (now,),
                )

    def preload_l1_sync(self) -> Optional[Tuple[str, Optional[str], float]]:
        """Warm L1 in-memory caches from SQLite on startup so first RPC avoids disk I/O.

        Returns cached (search_url, init_url, fetched_at) for HLTB if fresh in kv_cache.
        """
        now = time.time()
        store_rows: List[Tuple[int, str, str, float]] = []
        itad_id_rows: List[Tuple[int, str, float]] = []
        itad_rev_rows: List[Tuple[str, str, float]] = []
        itad_ov_rows: List[Tuple[int, str, str, float]] = []
        hltb_rows: List[Tuple[int, str, float, int]] = []
        mc_rows: List[Tuple[int, Optional[int], Optional[str], float]] = []
        ignored_rows: List[Tuple[int]] = []
        hltb_cfg_row: Optional[Tuple[str, float]] = None

        with self._mem_lock:
            ignored_gen = self._ignored_gen
            cache_gen = self._cache_gen

        def _query_all(sql: str, params: Tuple[Any, ...] = ()) -> List[Any]:
            with self._db_lock:
                if self._db_conn is None:
                    return []
                return self._db_conn.execute(sql, params).fetchall()

        def _query_one(sql: str, params: Tuple[Any, ...] = ()) -> Any:
            with self._db_lock:
                if self._db_conn is None:
                    return None
                return self._db_conn.execute(sql, params).fetchone()

        try:
            store_rows = _query_all(
                "SELECT app_id, country, payload, fetched_at FROM store_items "
                "WHERE fetched_at >= ? ORDER BY fetched_at DESC LIMIT ?",
                (now - STORE_CACHE_TTL_SECONDS, L1_STORE_MAX_ENTRIES),
            )
            itad_id_rows = _query_all(
                "SELECT app_id, itad_id, fetched_at FROM itad_ids "
                "WHERE fetched_at >= ? ORDER BY fetched_at DESC LIMIT ?",
                (now - ITAD_ID_CACHE_TTL_SECONDS, L1_ITAD_ID_MAX_ENTRIES),
            )
            itad_rev_rows = _query_all(
                "SELECT itad_id, app_ids, fetched_at FROM itad_reverse_ids "
                "WHERE fetched_at >= ? ORDER BY fetched_at DESC LIMIT ?",
                (now - ITAD_ID_CACHE_TTL_SECONDS, L1_ITAD_REV_MAX_ENTRIES),
            )
            itad_ov_rows = _query_all(
                "SELECT app_id, country, payload, fetched_at FROM itad_overview "
                "WHERE fetched_at >= ? ORDER BY fetched_at DESC LIMIT ?",
                (now - ITAD_OVERVIEW_TTL_SECONDS, L1_ITAD_OV_MAX_ENTRIES),
            )
            hltb_rows = _query_all(
                "SELECT app_id, payload, fetched_at, schema_version FROM hltb_cache "
                "WHERE schema_version = ? ORDER BY fetched_at DESC LIMIT ?",
                (HLTB_SCHEMA_VERSION, L1_HLTB_MAX_ENTRIES),
            )
            mc_rows = _query_all(
                "SELECT app_id, score, url, fetched_at FROM metacritic_cache "
                "WHERE fetched_at >= ? ORDER BY fetched_at DESC LIMIT ?",
                (now - METACRITIC_CACHE_TTL_SECONDS, L1_MC_MAX_ENTRIES),
            )
            ignored_rows = _query_all("SELECT app_id FROM ignored_apps")
            hltb_cfg_row = _query_one(
                "SELECT value, fetched_at FROM kv_cache WHERE key = 'hltb_config'",
            )
        except Exception as exc:
            decky.logger.warning(f"L1 cache preload skipped: {exc}")
            return None

        store_mem: Dict[Tuple[int, str], Tuple[Dict[str, Any], float]] = {}
        for app_id, country, payload_str, fetched_at in store_rows:
            try:
                parsed = json.loads(payload_str)
                if isinstance(parsed, dict) and "controllerSupport" in parsed:
                    store_mem[(int(app_id), str(country))] = (parsed, float(fetched_at))
            except Exception:
                pass

        itad_id_mem: Dict[int, Tuple[Optional[str], float]] = {}
        for app_id, itad_id, fetched_at in itad_id_rows:
            ts = float(fetched_at)
            ttl = ITAD_ID_CACHE_TTL_SECONDS if itad_id else ITAD_MISS_TTL_SECONDS
            if (now - ts) <= ttl:
                itad_id_mem[int(app_id)] = (itad_id or None, ts)

        itad_rev_mem: Dict[str, Tuple[List[int], float]] = {}
        for gid, app_ids_str, fetched_at in itad_rev_rows:
            ts = float(fetched_at)
            try:
                raw_ids = json.loads(app_ids_str)
                aids = [int(x) for x in raw_ids if isinstance(x, int) and x > 0]
            except Exception:
                continue
            ttl = ITAD_ID_CACHE_TTL_SECONDS if aids else ITAD_MISS_TTL_SECONDS
            if (now - ts) <= ttl:
                itad_rev_mem[str(gid)] = (aids, ts)

        itad_ov_mem: Dict[Tuple[int, str], Tuple[Dict[str, Any], float]] = {}
        for app_id, country, payload_str, fetched_at in itad_ov_rows:
            try:
                parsed = json.loads(payload_str)
                if isinstance(parsed, dict):
                    itad_ov_mem[(int(app_id), str(country))] = (parsed, float(fetched_at))
            except Exception:
                pass

        hltb_mem: Dict[int, Tuple[Dict[str, Any], float]] = {}
        for app_id, payload_str, fetched_at, _schema_ver in hltb_rows:
            try:
                parsed = json.loads(payload_str)
                if isinstance(parsed, dict):
                    parsed["cached"] = True
                    hltb_mem[int(app_id)] = (parsed, float(fetched_at))
            except Exception:
                pass

        mc_mem: Dict[int, Tuple[Dict[str, Any], float]] = {}
        for app_id, score, url, fetched_at in mc_rows:
            ts = float(fetched_at)
            ttl = METACRITIC_CACHE_TTL_SECONDS if score is not None else METACRITIC_MISS_TTL_SECONDS
            if (now - ts) <= ttl:
                mc_mem[int(app_id)] = (
                    {
                        "score": int(score) if score is not None else None,
                        "url": str(url) if url else None,
                        "loaded": True,
                    },
                    ts,
                )

        ignored_set: set[int] = set()
        for (aid,) in ignored_rows:
            parsed_aid = _to_int(aid)
            if parsed_aid and parsed_aid > 0:
                ignored_set.add(parsed_aid)

        # Insert oldest-first (reversing ORDER BY fetched_at DESC) so BoundedLRUDict
        # places the most recently fetched entries at the tail and evicts oldest first.
        with self._mem_lock:
            if self._cache_gen == cache_gen:
                for k, v in reversed(list(store_mem.items())):
                    self.store_mem.setdefault(k, v)
                for k, v in reversed(list(itad_id_mem.items())):
                    self.itad_id_mem.setdefault(k, v)
                for k, v in reversed(list(itad_rev_mem.items())):
                    self.itad_rev_mem.setdefault(k, v)
                for k, v in reversed(list(itad_ov_mem.items())):
                    self.itad_ov_mem.setdefault(k, v)
                for k, v in reversed(list(hltb_mem.items())):
                    self.hltb_mem.setdefault(k, v)
                for k, v in reversed(list(mc_mem.items())):
                    self.mc_mem.setdefault(k, v)
            else:
                hltb_cfg_row = None
            if self.ignored_mem is None and self._ignored_gen == ignored_gen:
                self.ignored_mem = ignored_set

        if hltb_cfg_row is not None and (now - float(hltb_cfg_row[1])) <= HLTB_CONFIG_TTL_SECONDS:
            try:
                cfg = json.loads(str(hltb_cfg_row[0]))
                s_url = str(cfg.get("searchUrl") or "")
                i_url = str(cfg.get("initUrl") or "") or None
                if s_url.startswith("https://"):
                    return (s_url, i_url, float(hltb_cfg_row[1]))
            except Exception:
                pass
        return None

    # ------------------------------------------------------------------
    # Key-Value Cache
    # ------------------------------------------------------------------

    def read_kv(self, key: str, ttl: float) -> Optional[str]:
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return None
            row = self._db_conn.execute(
                "SELECT value, fetched_at FROM kv_cache WHERE key = ?",
                (key,),
            ).fetchone()
            if row is not None and (now - float(row[1])) <= ttl:
                return str(row[0])
        return None

    def write_kv(self, key: str, value: str) -> None:
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            with self._db_conn:
                self._db_conn.execute(
                    """
                    INSERT INTO kv_cache(key, value, fetched_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET
                        value = excluded.value,
                        fetched_at = excluded.fetched_at
                    """,
                    (key, value, now),
                )

    def write_tag_names(
        self,
        names: Dict[int, str],
        retry_at: float,
        expected_gen: Optional[int] = None,
    ) -> bool:
        """Persist Steam tag names to kv_cache and L1 atomically with clear_caches()."""
        payload = json.dumps(names, separators=(",", ":"))
        now = time.time()
        with self._db_lock:
            if expected_gen is not None:
                with self._mem_lock:
                    if self._cache_gen != expected_gen:
                        return False
            if self._db_conn is not None:
                with self._db_conn:
                    self._db_conn.execute(
                        """
                        INSERT INTO kv_cache(key, value, fetched_at)
                        VALUES (?, ?, ?)
                        ON CONFLICT(key) DO UPDATE SET
                            value = excluded.value,
                            fetched_at = excluded.fetched_at
                        """,
                        ("steam_tag_names", payload, now),
                    )
            with self._mem_lock:
                self.tag_names = dict(names)
                self.tag_retry_at = retry_at
            return True

    # ------------------------------------------------------------------
    # Store Items Cache
    # ------------------------------------------------------------------

    def read_store(self, app_ids: List[int], country: str) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        missing: List[int] = []

        with self._mem_lock:
            cache_gen = self._cache_gen
            for aid in app_ids:
                entry = self.store_mem.get((aid, country))
                if entry is not None and (now - entry[1]) <= STORE_CACHE_TTL_SECONDS:
                    found[aid] = entry[0]
                else:
                    missing.append(aid)

        if not missing:
            return found

        raw_rows: List[Tuple[int, str, float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self.chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                raw_rows.extend(
                    self._db_conn.execute(
                        f"SELECT app_id, payload, fetched_at FROM store_items "
                        f"WHERE country = ? AND app_id IN ({placeholders})",
                        [country, *chunk],
                    ).fetchall()
                )

        db_hits: List[Tuple[int, Dict[str, Any], float]] = []
        for app_id, payload_str, fetched_at in raw_rows:
            ts = float(fetched_at)
            if (now - ts) <= STORE_CACHE_TTL_SECONDS:
                try:
                    parsed = json.loads(payload_str)
                    if isinstance(parsed, dict) and "controllerSupport" in parsed:
                        aid_int = int(app_id)
                        found[aid_int] = parsed
                        db_hits.append((aid_int, parsed, ts))
                except Exception:
                    pass

        if db_hits:
            with self._mem_lock:
                if self._cache_gen == cache_gen:
                    for aid_int, parsed, ts in db_hits:
                        existing = self.store_mem.get((aid_int, country))
                        if existing is None or existing[1] < ts:
                            self.store_mem[(aid_int, country)] = (parsed, ts)

        return found

    def read_any_cached_store_names(self, app_ids: List[int]) -> Dict[int, str]:
        """Return any cached game names for app_ids regardless of TTL/country (for UI labels)."""
        if not app_ids:
            return {}
        want = set(app_ids)
        names: Dict[int, str] = {}
        missing: List[int] = []

        with self._mem_lock:
            best_by_app: Dict[int, Tuple[str, float]] = {}
            for (aid, _country), (payload, ts) in self.store_mem.items():
                if aid not in want or not isinstance(payload, dict):
                    continue
                nm = str(payload.get("name") or "").strip()
                if nm and nm != f"App {aid}":
                    prev = best_by_app.get(aid)
                    if prev is None or ts > prev[1]:
                        best_by_app[aid] = (nm, ts)
            for aid in app_ids:
                if aid in best_by_app:
                    names[aid] = best_by_app[aid][0]
                else:
                    missing.append(aid)

        if not missing:
            return names

        extracted_rows: List[Tuple[int, Any]] = []
        fallback_rows: List[Tuple[int, str]] = []
        with self._db_lock:
            if self._db_conn is None:
                return names
            for chunk in self.chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                try:
                    extracted_rows.extend(
                        self._db_conn.execute(
                            f"SELECT app_id, json_extract(payload, '$.name') FROM store_items "
                            f"WHERE app_id IN ({placeholders}) ORDER BY fetched_at DESC",
                            chunk,
                        ).fetchall()
                    )
                except sqlite3.OperationalError:
                    fallback_rows.extend(
                        self._db_conn.execute(
                            f"SELECT app_id, payload FROM store_items "
                            f"WHERE app_id IN ({placeholders}) ORDER BY fetched_at DESC",
                            chunk,
                        ).fetchall()
                    )

        for app_id, raw_name in extracted_rows:
            aid_int = int(app_id)
            if aid_int in names:
                continue
            nm = str(raw_name or "").strip()
            if nm and nm != f"App {aid_int}":
                names[aid_int] = nm

        for app_id, payload_str in fallback_rows:
            aid_int = int(app_id)
            if aid_int in names:
                continue
            try:
                parsed = json.loads(payload_str)
                nm = str(parsed.get("name") or "").strip() if isinstance(parsed, dict) else ""
                if nm and nm != f"App {aid_int}":
                    names[aid_int] = nm
            except Exception:
                pass

        return names

    def write_store(self, items: List[Dict[str, Any]], country: str) -> None:
        if not items:
            return
        now = time.time()
        rows_to_insert = [
            (int(item["appId"]), country, json.dumps(item, separators=(",", ":")), now)
            for item in items
        ]
        with self._db_lock:
            if self._db_conn is None:
                return
            with self._db_conn:
                self._db_conn.executemany(
                    """
                    INSERT INTO store_items(app_id, country, payload, fetched_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(app_id, country) DO UPDATE SET
                        payload = excluded.payload,
                        fetched_at = excluded.fetched_at
                    """,
                    rows_to_insert,
                )
            with self._mem_lock:
                for item in items:
                    self.store_mem[(int(item["appId"]), country)] = (item, now)

    # ------------------------------------------------------------------
    # ITAD Forward / Reverse IDs & Overview Cache
    # ------------------------------------------------------------------

    def read_itad_ids(self, app_ids: List[int]) -> Dict[int, Optional[str]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Optional[str]] = {}
        missing: List[int] = []

        with self._mem_lock:
            cache_gen = self._cache_gen
            for aid in app_ids:
                entry = self.itad_id_mem.get(aid)
                if entry is not None:
                    gid, ts = entry
                    ttl = ITAD_ID_CACHE_TTL_SECONDS if gid else ITAD_MISS_TTL_SECONDS
                    if (now - ts) <= ttl:
                        found[aid] = gid
                        continue
                missing.append(aid)

        if not missing:
            return found

        db_hits: List[Tuple[int, Optional[str], float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self.chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT app_id, itad_id, fetched_at FROM itad_ids WHERE app_id IN ({placeholders})",
                    chunk,
                ).fetchall()
                for app_id, itad_id, fetched_at in rows:
                    ts = float(fetched_at)
                    ttl = ITAD_ID_CACHE_TTL_SECONDS if itad_id else ITAD_MISS_TTL_SECONDS
                    if (now - ts) <= ttl:
                        aid_int = int(app_id)
                        val = itad_id or None
                        found[aid_int] = val
                        db_hits.append((aid_int, val, ts))

        if db_hits:
            with self._mem_lock:
                if self._cache_gen == cache_gen:
                    for aid_int, val, ts in db_hits:
                        existing = self.itad_id_mem.get(aid_int)
                        if existing is None or existing[1] < ts:
                            self.itad_id_mem[aid_int] = (val, ts)

        return found

    def write_itad_ids(self, mapping: Dict[int, Optional[str]]) -> None:
        if not mapping:
            return
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            with self._db_conn:
                self._db_conn.executemany(
                    """
                    INSERT INTO itad_ids(app_id, itad_id, fetched_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(app_id) DO UPDATE SET
                        itad_id = excluded.itad_id,
                        fetched_at = excluded.fetched_at
                    """,
                    [(int(aid), str(gid or ""), now) for aid, gid in mapping.items()],
                )
            with self._mem_lock:
                for aid, gid in mapping.items():
                    self.itad_id_mem[int(aid)] = (gid or None, now)

    def read_itad_reverse_ids(self, itad_ids: List[str]) -> Dict[str, List[int]]:
        if not itad_ids:
            return {}
        now = time.time()
        found: Dict[str, List[int]] = {}
        missing: List[str] = []

        with self._mem_lock:
            cache_gen = self._cache_gen
            for gid in itad_ids:
                entry = self.itad_rev_mem.get(gid)
                if entry is not None:
                    aids, ts = entry
                    ttl = ITAD_ID_CACHE_TTL_SECONDS if aids else ITAD_MISS_TTL_SECONDS
                    if (now - ts) <= ttl:
                        found[gid] = list(aids)
                        continue
                missing.append(gid)

        if not missing:
            return found

        raw_rows: List[Tuple[str, str, float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self.chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                raw_rows.extend(
                    self._db_conn.execute(
                        f"SELECT itad_id, app_ids, fetched_at FROM itad_reverse_ids "
                        f"WHERE itad_id IN ({placeholders})",
                        chunk,
                    ).fetchall()
                )

        db_hits: List[Tuple[str, List[int], float]] = []
        for gid, app_ids_str, fetched_at in raw_rows:
            ts = float(fetched_at)
            try:
                parsed_raw = json.loads(app_ids_str)
                aids = [int(x) for x in parsed_raw if isinstance(x, int) and x > 0]
            except Exception:
                continue
            ttl = ITAD_ID_CACHE_TTL_SECONDS if aids else ITAD_MISS_TTL_SECONDS
            if (now - ts) <= ttl:
                found[str(gid)] = aids
                db_hits.append((str(gid), aids, ts))

        if db_hits:
            with self._mem_lock:
                if self._cache_gen == cache_gen:
                    for gid, aids, ts in db_hits:
                        existing = self.itad_rev_mem.get(gid)
                        if existing is None or existing[1] < ts:
                            self.itad_rev_mem[gid] = (list(aids), ts)

        return found

    def write_itad_reverse_ids(self, mapping: Dict[str, List[int]]) -> None:
        if not mapping:
            return
        now = time.time()
        rows_to_insert = [
            (gid, json.dumps(aids, separators=(",", ":")), now)
            for gid, aids in mapping.items()
        ]
        with self._db_lock:
            if self._db_conn is None:
                return
            with self._db_conn:
                self._db_conn.executemany(
                    """
                    INSERT INTO itad_reverse_ids(itad_id, app_ids, fetched_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(itad_id) DO UPDATE SET
                        app_ids = excluded.app_ids,
                        fetched_at = excluded.fetched_at
                    """,
                    rows_to_insert,
                )
            with self._mem_lock:
                for gid, aids in mapping.items():
                    self.itad_rev_mem[gid] = (list(aids), now)

    def read_itad_overview(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        missing: List[int] = []

        with self._mem_lock:
            cache_gen = self._cache_gen
            for aid in app_ids:
                entry = self.itad_ov_mem.get((aid, country))
                if entry is not None and (now - entry[1]) <= ITAD_OVERVIEW_TTL_SECONDS:
                    found[aid] = entry[0]
                else:
                    missing.append(aid)

        if not missing:
            return found

        raw_rows: List[Tuple[int, str, float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self.chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                raw_rows.extend(
                    self._db_conn.execute(
                        f"SELECT app_id, payload, fetched_at FROM itad_overview "
                        f"WHERE country = ? AND app_id IN ({placeholders})",
                        [country, *chunk],
                    ).fetchall()
                )

        db_hits: List[Tuple[int, Dict[str, Any], float]] = []
        for app_id, payload_str, fetched_at in raw_rows:
            ts = float(fetched_at)
            if (now - ts) <= ITAD_OVERVIEW_TTL_SECONDS:
                try:
                    parsed = json.loads(payload_str)
                    aid_int = int(app_id)
                    found[aid_int] = parsed
                    db_hits.append((aid_int, parsed, ts))
                except Exception:
                    pass

        if db_hits:
            with self._mem_lock:
                if self._cache_gen == cache_gen:
                    for aid_int, parsed, ts in db_hits:
                        existing = self.itad_ov_mem.get((aid_int, country))
                        if existing is None or existing[1] < ts:
                            self.itad_ov_mem[(aid_int, country)] = (parsed, ts)

        return found

    def write_itad_overview(
        self, items: Dict[int, Dict[str, Any]], country: str
    ) -> None:
        if not items:
            return
        now = time.time()
        rows_to_insert = [
            (int(aid), country, json.dumps(payload, separators=(",", ":")), now)
            for aid, payload in items.items()
        ]
        with self._db_lock:
            if self._db_conn is None:
                return
            with self._db_conn:
                self._db_conn.executemany(
                    """
                    INSERT INTO itad_overview(app_id, country, payload, fetched_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(app_id, country) DO UPDATE SET
                        payload = excluded.payload,
                        fetched_at = excluded.fetched_at
                    """,
                    rows_to_insert,
                )
            with self._mem_lock:
                for aid, payload in items.items():
                    self.itad_ov_mem[(int(aid), country)] = (payload, now)

    # ------------------------------------------------------------------
    # HLTB Cache
    # ------------------------------------------------------------------

    def read_hltb_batch(
        self, app_ids: List[int]
    ) -> Dict[int, Tuple[Dict[str, Any], bool]]:
        if not app_ids:
            return {}
        now = time.time()
        result: Dict[int, Tuple[Dict[str, Any], bool]] = {}
        missing: List[int] = []

        with self._mem_lock:
            cache_gen = self._cache_gen
            for aid in app_ids:
                entry = self.hltb_mem.get(aid)
                if entry is not None:
                    parsed, ts = entry
                    ttl = (
                        HLTB_CACHE_TTL_SECONDS
                        if parsed.get("status") == "ok"
                        else HLTB_ERROR_TTL_SECONDS
                    )
                    result[aid] = (parsed, (now - ts) <= ttl)
                else:
                    missing.append(aid)

        if not missing:
            return result

        raw_rows: List[Tuple[int, str, float, int]] = []
        with self._db_lock:
            if self._db_conn is None:
                return result
            for chunk in self.chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                raw_rows.extend(
                    self._db_conn.execute(
                        f"SELECT app_id, payload, fetched_at, schema_version FROM hltb_cache "
                        f"WHERE app_id IN ({placeholders})",
                        chunk,
                    ).fetchall()
                )

        db_hits: List[Tuple[int, Dict[str, Any], float]] = []
        for app_id, payload_str, fetched_at, schema_ver in raw_rows:
            if int(schema_ver or 0) != HLTB_SCHEMA_VERSION:
                continue
            try:
                parsed = json.loads(payload_str)
            except Exception:
                continue
            ts = float(fetched_at)
            ttl = (
                HLTB_CACHE_TTL_SECONDS
                if parsed.get("status") == "ok"
                else HLTB_ERROR_TTL_SECONDS
            )
            is_fresh = (now - ts) <= ttl
            parsed["cached"] = True
            aid_int = int(app_id)
            result[aid_int] = (parsed, is_fresh)
            db_hits.append((aid_int, parsed, ts))

        if db_hits:
            with self._mem_lock:
                if self._cache_gen == cache_gen:
                    for aid_int, parsed, ts in db_hits:
                        existing = self.hltb_mem.get(aid_int)
                        if existing is None or existing[1] < ts:
                            self.hltb_mem[aid_int] = (parsed, ts)

        return result

    def write_hltb_batch(
        self, entries: List[Tuple[int, str, Dict[str, Any]]]
    ) -> None:
        if not entries:
            return
        now = time.time()
        rows_to_insert: List[Tuple[int, str, str, float, int]] = []
        mem_updates: List[Tuple[int, Dict[str, Any]]] = []
        for app_id, game_name, payload in entries:
            if app_id <= 0:
                continue
            to_store = dict(payload)
            to_store["cached"] = True
            mem_updates.append((app_id, to_store))
            rows_to_insert.append(
                (
                    app_id,
                    game_name,
                    json.dumps(to_store, separators=(",", ":")),
                    now,
                    HLTB_SCHEMA_VERSION,
                )
            )
        if not rows_to_insert:
            return
        with self._db_lock:
            if self._db_conn is None:
                return
            with self._db_conn:
                self._db_conn.executemany(
                    """
                    INSERT INTO hltb_cache(app_id, game_name, payload, fetched_at, schema_version)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(app_id) DO UPDATE SET
                        game_name = excluded.game_name,
                        payload = excluded.payload,
                        fetched_at = excluded.fetched_at,
                        schema_version = excluded.schema_version
                    """,
                    rows_to_insert,
                )
            with self._mem_lock:
                for aid, to_store in mem_updates:
                    self.hltb_mem[aid] = (to_store, now)

    # ------------------------------------------------------------------
    # Metacritic Cache
    # ------------------------------------------------------------------

    def read_metacritic_batch(self, app_ids: List[int]) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        missing: List[int] = []

        with self._mem_lock:
            cache_gen = self._cache_gen
            for aid in app_ids:
                entry = self.mc_mem.get(aid)
                if entry is not None:
                    parsed, ts = entry
                    ttl = (
                        METACRITIC_CACHE_TTL_SECONDS
                        if parsed.get("score") is not None
                        else METACRITIC_MISS_TTL_SECONDS
                    )
                    if (now - ts) <= ttl:
                        found[aid] = parsed
                        continue
                missing.append(aid)

        if not missing:
            return found

        db_hits: List[Tuple[int, Dict[str, Any], float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self.chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT app_id, score, url, fetched_at FROM metacritic_cache "
                    f"WHERE app_id IN ({placeholders})",
                    chunk,
                ).fetchall()
                for app_id, score, url, fetched_at in rows:
                    ts = float(fetched_at)
                    ttl = (
                        METACRITIC_CACHE_TTL_SECONDS
                        if score is not None
                        else METACRITIC_MISS_TTL_SECONDS
                    )
                    if (now - ts) <= ttl:
                        aid_int = int(app_id)
                        parsed = {
                            "score": int(score) if score is not None else None,
                            "url": str(url) if url else None,
                            "loaded": True,
                        }
                        found[aid_int] = parsed
                        db_hits.append((aid_int, parsed, ts))

        if db_hits:
            with self._mem_lock:
                if self._cache_gen == cache_gen:
                    for aid_int, parsed, ts in db_hits:
                        existing = self.mc_mem.get(aid_int)
                        if existing is None or existing[1] < ts:
                            self.mc_mem[aid_int] = (parsed, ts)

        return found

    def write_metacritic_batch(
        self, entries: List[Tuple[int, Optional[int], Optional[str]]]
    ) -> None:
        if not entries:
            return
        now = time.time()
        rows_to_insert: List[Tuple[int, Optional[int], Optional[str], float]] = []
        mem_updates: List[Tuple[int, Dict[str, Any]]] = []
        for app_id, score, url in entries:
            if app_id <= 0:
                continue
            mem_updates.append((app_id, {"score": score, "url": url, "loaded": True}))
            rows_to_insert.append((app_id, score, url, now))
        if not rows_to_insert:
            return
        with self._db_lock:
            if self._db_conn is None:
                return
            with self._db_conn:
                self._db_conn.executemany(
                    """
                    INSERT INTO metacritic_cache(app_id, score, url, fetched_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(app_id) DO UPDATE SET
                        score = excluded.score,
                        url = excluded.url,
                        fetched_at = excluded.fetched_at
                    """,
                    rows_to_insert,
                )
            with self._mem_lock:
                for app_id, payload in mem_updates:
                    self.mc_mem[app_id] = (payload, now)

    # ------------------------------------------------------------------
    # Ignored Apps Persistence
    # ------------------------------------------------------------------

    def read_ignored_app_ids(self) -> set[int]:
        with self._mem_lock:
            if self.ignored_mem is not None:
                return set(self.ignored_mem)
        out: set[int] = set()
        with self._db_lock:
            if self._db_conn is None:
                return out
            rows = self._db_conn.execute("SELECT app_id FROM ignored_apps").fetchall()
            for (aid,) in rows:
                parsed = _to_int(aid)
                if parsed and parsed > 0:
                    out.add(parsed)
            with self._mem_lock:
                self.ignored_mem = set(out)
        return out

    def read_ignored_apps_rows(self) -> List[Dict[str, Any]]:
        """Return ignored apps with metadata ordered by most recently ignored first."""
        out: List[Dict[str, Any]] = []
        with self._db_lock:
            if self._db_conn is None:
                return out
            rows = self._db_conn.execute(
                "SELECT app_id, ignored_at, reason FROM ignored_apps ORDER BY ignored_at DESC"
            ).fetchall()
            for aid, ignored_at, reason in rows:
                parsed_aid = _to_int(aid)
                if parsed_aid and parsed_aid > 0:
                    clean_reason = (
                        "owned_elsewhere" if str(reason) == "owned_elsewhere" else "not_interested"
                    )
                    out.append(
                        {
                            "appId": parsed_aid,
                            "ignoredAt": float(ignored_at or 0.0),
                            "reason": clean_reason,
                        }
                    )
        return out

    def ignore_app(self, app_id: int, reason: str = "not_interested") -> Dict[str, Any]:
        aid = _to_int(app_id, 0) or 0
        if aid <= 0:
            return {"ok": False, "appId": aid, "reason": "not_interested"}
        clean_reason = "owned_elsewhere" if reason == "owned_elsewhere" else "not_interested"
        with self._db_lock:
            if self._db_conn is None:
                return {"ok": False, "appId": aid, "reason": clean_reason}
            with self._db_conn:
                self._db_conn.execute(
                    "INSERT OR REPLACE INTO ignored_apps (app_id, ignored_at, reason) VALUES (?, ?, ?)",
                    (aid, time.time(), clean_reason),
                )
            with self._mem_lock:
                self._ignored_gen += 1
                if self.ignored_mem is not None:
                    self.ignored_mem.add(aid)
        return {"ok": True, "appId": aid, "reason": clean_reason}

    def unignore_app(self, app_id: int) -> Dict[str, Any]:
        aid = _to_int(app_id, 0) or 0
        if aid <= 0:
            return {"ok": False, "appId": aid}
        result = self.unignore_apps([aid])
        return {"ok": result["ok"], "appId": aid}

    def unignore_apps(self, app_ids: List[int]) -> Dict[str, Any]:
        if not isinstance(app_ids, list) or any(type(i) is not int or not 0 < i <= 4294967295 for i in app_ids):
            raise ValueError("Expected valid Steam app IDs")
        ids = set(app_ids)
        with self._db_lock:
            if self._db_conn is None:
                return {"ok": False}
            with self._db_conn:
                self._db_conn.executemany("DELETE FROM ignored_apps WHERE app_id = ?", ((i,) for i in ids))
            with self._mem_lock:
                self._ignored_gen += 1
                if self.ignored_mem is not None:
                    self.ignored_mem.difference_update(ids)
        return {"ok": True}

    # ------------------------------------------------------------------
    # Maintenance & Diagnostics
    # ------------------------------------------------------------------

    def clear_caches(self) -> None:
        """Delete all cached tables (preserving ignored_apps), reclaim disk space with VACUUM, and clear L1."""
        with self._db_lock:
            if self._db_conn is not None:
                with self._db_conn:
                    self._db_conn.execute("DELETE FROM store_items")
                    self._db_conn.execute("DELETE FROM itad_ids")
                    self._db_conn.execute("DELETE FROM itad_reverse_ids")
                    self._db_conn.execute("DELETE FROM itad_overview")
                    self._db_conn.execute("DELETE FROM hltb_cache")
                    self._db_conn.execute("DELETE FROM metacritic_cache")
                    self._db_conn.execute("DELETE FROM kv_cache")
                try:
                    self._db_conn.execute("VACUUM")
                    self._db_conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                except Exception as exc:
                    decky.logger.warning(f"SQLite VACUUM skipped: {exc}")
            with self._mem_lock:
                self._cache_gen += 1
                self.store_mem.clear()
                self.itad_id_mem.clear()
                self.itad_rev_mem.clear()
                self.itad_ov_mem.clear()
                self.hltb_mem.clear()
                self.mc_mem.clear()
                self.game_prices_mem.clear()
                self.history_mem.clear()
                self.wishlist_mem.clear()
                self.steam_charts.clear()
                self.itad_hot_deals_cache.clear()
                self.itad_shops_cache.clear()
                self.tag_names = {}
                self.tag_retry_at = 0.0

    def get_diagnostics_counts(self) -> Dict[str, int]:
        counts = {
            "storeCachedCount": 0,
            "itadIdCount": 0,
            "itadOverviewCount": 0,
            "hltbCachedCount": 0,
            "metacriticCachedCount": 0,
            "ignoredAppsCount": 0,
            "dbSizeBytes": 0,
        }
        try:
            with self._db_lock:
                if self._db_conn is not None:
                    row = self._db_conn.execute(
                        """
                        SELECT
                            (SELECT COUNT(*) FROM store_items),
                            (SELECT COUNT(*) FROM itad_ids),
                            (SELECT COUNT(*) FROM itad_overview),
                            (SELECT COUNT(*) FROM hltb_cache),
                            (SELECT COUNT(*) FROM metacritic_cache),
                            (SELECT COUNT(*) FROM ignored_apps)
                        """
                    ).fetchone()
                    if row is not None:
                        counts["storeCachedCount"] = int(row[0] or 0)
                        counts["itadIdCount"] = int(row[1] or 0)
                        counts["itadOverviewCount"] = int(row[2] or 0)
                        counts["hltbCachedCount"] = int(row[3] or 0)
                        counts["metacriticCachedCount"] = int(row[4] or 0)
                        counts["ignoredAppsCount"] = int(row[5] or 0)
            if self.db_path.exists():
                counts["dbSizeBytes"] = self.db_path.stat().st_size
        except Exception as exc:
            decky.logger.warning(f"Failed to read diagnostics: {exc}")
        return counts
