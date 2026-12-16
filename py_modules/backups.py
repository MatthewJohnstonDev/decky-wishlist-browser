"""Versioned, portable backups. Never copy the settings file or OAuth credentials."""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .steam import validate_settings
from .user_data import document

if TYPE_CHECKING:
    from main import Plugin

PREFERENCES = (
    "country", "hltbDisplay", "autoFetchHltb", "cardsPerRow", "cardView",
    "defaultSort", "itadShops", "itadDrmFilter", "heroicHideRecommendations",
    "newDealsFilter", "newDealsNotify",
)
WEEK_SECONDS = 7 * 24 * 60 * 60
MAX_BACKUP_BYTES = 16_000_000
WEEKLY_LIMIT = 5


def _strings(values: object) -> bool:
    return isinstance(values, list) and all(isinstance(value, str) for value in values)


def _validate_preset(preset: dict[str, Any]) -> None:
    filters = preset.get("filters")
    if (
        preset.get("mode") not in ("wishlist", "hot_deals")
        or not isinstance(preset.get("sort"), str)
        or not isinstance(filters, dict)
        or not isinstance(filters.get("searchQuery"), str)
    ):
        raise ValueError("Invalid preset")
    if not _strings(filters.get("includeTags", [])) or not _strings(filters.get("excludeTags", [])):
        raise ValueError("Invalid tags")
    features = filters.get("features", [])
    if not isinstance(features, list) or any(type(feature) is not int for feature in features):
        raise ValueError("Invalid features")
    for key, value in filters.items():
        if key not in ("features", "includeTags", "excludeTags") and isinstance(value, (list, dict)):
            raise ValueError("Invalid filter")


def validate(data: dict[str, Any]) -> None:
    if not isinstance(data, dict) or not _strings(data.get("hiddenRecommendations", [])):
        raise ValueError("Invalid organizer")
    for key in ("groups", "presets"):
        rows = data.get(key)
        if not isinstance(rows, list):
            raise ValueError("Invalid saved names")
        for row in rows:
            if not isinstance(row, dict) or not all(isinstance(row.get(field), str) for field in ("name", "id")):
                raise ValueError("Invalid saved names")
    for group in data["groups"]:
        app_ids = group.get("appIds")
        if not isinstance(app_ids, list) or any(type(app_id) is not int or app_id <= 0 for app_id in app_ids):
            raise ValueError("Invalid app IDs")
    for preset in data["presets"]:
        _validate_preset(preset)
    feedback = data.get("feedback", [])
    if not isinstance(feedback, list):
        raise ValueError("Invalid feedback")
    for rating in feedback:
        if (
            not isinstance(rating, dict)
            or type(rating.get("appId")) is not int
            or not isinstance(rating.get("name"), str)
            or not _strings(rating.get("tags"))
            or rating.get("direction") not in (-1, 1)
        ):
            raise ValueError("Invalid rating")


def merge(current: dict[str, Any], saved: dict[str, Any]) -> dict[str, Any]:
    result = {**saved, **current}
    for key, field in (("groups", "id"), ("presets", "id"), ("feedback", "appId")):
        index = {row[field]: dict(row) for row in current.get(key, [])}
        for row in saved.get(key, []):
            existing = index.setdefault(row[field], dict(row))
            if key == "groups":
                existing["appIds"] = list(dict.fromkeys(existing["appIds"] + row["appIds"]))
        result[key] = list(index.values())
    result["feedback"] = result["feedback"][:100]
    result["hiddenRecommendations"] = sorted(
        set(current.get("hiddenRecommendations", [])) | set(saved.get("hiddenRecommendations", []))
    )
    return result


def _create(
    plugin: Plugin, path: Path, account: str, organizer: dict[str, Any],
) -> None:
    data = {
        "version": 2,
        "account": account,
        "organizer": organizer,
        "preferences": {key: plugin._settings[key] for key in PREFERENCES},
    }
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="utf8") as output:
            json.dump(data, output, ensure_ascii=False, indent=2, allow_nan=False)
    except Exception:
        path.unlink(missing_ok=True)
        raise


def _read_backup(path: Path, account: str) -> tuple[dict[str, Any], str]:
    with path.open("rb") as source:
        raw = source.read(MAX_BACKUP_BYTES + 1)
    if len(raw) > MAX_BACKUP_BYTES:
        raise ValueError("Backup too large")
    data = json.loads(raw)
    if not isinstance(data, dict) or data.get("version") != 2 or data.get("account") != account:
        raise ValueError("Wrong account or version")
    validate(data.get("organizer"))
    if not isinstance(data.get("preferences"), dict):
        raise ValueError("Invalid preferences")
    data["preferences"] = validate_settings(data["preferences"])
    return data, hashlib.sha256(raw).hexdigest()


def _restore(
    plugin: Plugin, account: str, action: str, data: dict[str, Any],
) -> dict[str, bool]:
    directory = plugin.settings_path.parent
    snapshot = document(directory, account, "organizer")
    current = snapshot.get("data", {"groups": [], "presets": []})
    saved = data["organizer"]
    if action == "merge":
        saved = merge(current, saved)
    result = document(directory, account, "organizer", snapshot["revision"], saved)
    if not result["saved"]:
        raise ValueError("Organizer changed")
    if action == "replace":
        try:
            plugin._save_settings_sync({key: data["preferences"][key] for key in PREFERENCES})
        except Exception:
            # Never overwrite a newer edit during rollback.
            rollback = document(directory, account, "organizer", result["revision"], current)
            if not rollback["saved"]:
                raise ValueError("Settings restore failed and organizer changed during rollback")
            raise
    return {"saved": True}


def backup(
    plugin: Plugin, home: str, account: str, action: str, name: str = "", digest: str = "",
) -> dict[str, Any]:
    if not re.fullmatch("[0-9]{17}", account):
        raise ValueError("Sign in first")
    directory = plugin.settings_path.parent
    flag = directory / f"weekly-{account}"
    if action == "weekly" and not flag.exists():
        return {}

    root = Path(home) / "Downloads" / "Wishlist Browser"
    root.mkdir(exist_ok=True, parents=True)
    if root.is_symlink():
        raise ValueError("Invalid directory")
    files = sorted(
        (path for path in root.glob("*.json") if path.is_file() and not path.is_symlink()),
        key=lambda path: path.stat().st_mtime, reverse=True,
    )
    if action == "toggle":
        if flag.exists():
            flag.unlink()
        else:
            flag.parent.mkdir(exist_ok=True, parents=True)
            flag.touch()
    if action in ("list", "toggle"):
        return {
            "files": [path.name for path in files if account in path.name or not re.search("[0-9]{17}", path.name)],
            "weekly": flag.exists(),
            "directory": str(root),
        }
    if action in ("weekly", "create"):
        weekly = [path for path in files if re.fullmatch(rf"weekly-{account}-[0-9]+\.json", path.name)]
        if action == "weekly" and weekly and time.time() - weekly[0].stat().st_mtime < WEEK_SECONDS:
            return {}
        snapshot = document(directory, account, "organizer")
        path = root / f"{action}-{account}-{int(time.time() * 1000)}.json"
        _create(plugin, path, account, snapshot.get("data", {"groups": [], "presets": []}))
        if action == "weekly":
            for old in weekly[WEEKLY_LIMIT - 1:]:
                old.unlink()
        return {"created": path.name}

    path = next((candidate for candidate in files if candidate.name == name), None)
    if path is None:
        raise ValueError("Backup not found")
    data, signature = _read_backup(path, account)
    if action == "preview":
        saved = data["organizer"]
        return {
            "digest": signature, "name": name, "collections": len(saved["groups"]),
            "presets": len(saved["presets"]), "ratings": len(saved.get("feedback", [])),
            "hidden": len(saved.get("hiddenRecommendations", [])),
        }
    if action not in ("replace", "merge") or signature != digest:
        raise ValueError("Preview this file first")
    return _restore(plugin, account, action, data)
