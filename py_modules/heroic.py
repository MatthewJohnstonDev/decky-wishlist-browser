"""Read only Heroic's local game lists. Never open launcher account or token files."""
import json
import os
import re
import stat
import threading
from pathlib import Path

STORES = {
    "Epic": ("legendary_library.json", "library"),
    "GOG": ("gog_library.json", "games"),
    "Amazon": ("nile_library.json", "library"),
}
MAX_BYTES = 96 * 1024 * 1024
EXTRAS = re.compile(r"\b(dlc|demo|playtest|soundtrack|artbook|beta|season pass|dedicated server)\b", re.I)

_CACHE_LOCK = threading.Lock()
_FILE_CACHE: dict[tuple[str, str], tuple[int, int, int, dict]] = {}
_CACHE_MAX = 16


def clear_library_cache() -> None:
    with _CACHE_LOCK:
        _FILE_CACHE.clear()


def _read(path, key):
    # Check existence before resolving so missing files under symlinked dirs report "missing".
    os.lstat(path)
    # Decky may run with elevated privileges. Reject symlinks, devices and pipes.
    if path.resolve() != path:
        raise ValueError("Unexpected link")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_BYTES:
            raise ValueError("Invalid library file")
        sig = (info.st_ino, info.st_mtime_ns, info.st_size)
        cache_key = (str(path), key)
        with _CACHE_LOCK:
            cached = _FILE_CACHE.get(cache_key)
            if cached is not None and cached[:3] == sig:
                return dict(cached[3], titles=list(cached[3]["titles"]))
        raw = stream.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("Library too large")
        data = json.loads(raw)
    entries = data.get(key) if isinstance(data, dict) else None
    if not isinstance(entries, list):
        raise ValueError("Unknown library format")
    titles = set()
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        title = entry.get("title")
        install = entry.get("install")
        if (not isinstance(title, str) or not title.strip() or len(title) > 512
                or entry.get("is_dlc") or entry.get("isDlc") or entry.get("is_demo")
                or (isinstance(install, dict) and install.get("is_dlc"))
                or entry.get("is_owned") is False or entry.get("isOwned") is False
                or EXTRAS.search(title)):
            continue
        titles.add(title.strip())
    result = {"status": "ready", "updated": int(info.st_mtime), "titles": sorted(titles)}
    with _CACHE_LOCK:
        if len(_FILE_CACHE) >= _CACHE_MAX:
            _FILE_CACHE.clear()
        _FILE_CACHE[cache_key] = (*sig, result)
    return dict(result, titles=list(result["titles"]))


def read_libraries(home):
    """Prefer the freshest valid cache per store, without merging different logins."""
    base = Path(home).resolve()
    roots = [base / ".var/app/com.heroicgameslauncher.hgl/config/heroic/store_cache",
             base / ".config/heroic/store_cache"]
    stores = {}
    for store, (name, key) in STORES.items():
        result = {"status": "missing", "titles": []}
        for root in roots:
            try:
                library = _read(root / name, key)
                if library["updated"] > result.get("updated", -1):
                    result = library
            except FileNotFoundError:
                continue
            except (OSError, ValueError, RuntimeError):
                if result["status"] != "ready":
                    result["status"] = "error"
        stores[store] = result
    return stores
