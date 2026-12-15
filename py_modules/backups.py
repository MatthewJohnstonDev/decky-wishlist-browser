"""Versioned, portable backups. Never copy the settings file or OAuth credentials."""
import hashlib
import json
import os
import re
import time
from pathlib import Path
from .user_data import document
from .steam import validate_settings

PREFERENCES = ("country", "hltbDisplay", "autoFetchHltb", "cardsPerRow", "cardView",
               "defaultSort", "itadShops", "itadDrmFilter", "heroicHideRecommendations",
               "newDealsFilter", "newDealsNotify")


def strings(values):
    return isinstance(values, list) and all(isinstance(v, str) for v in values)


def validate(data):
    if not isinstance(data, dict) or not strings(data.get("hiddenRecommendations", [])):
        raise ValueError("Invalid organizer")
    for key in ("groups", "presets"):
        rows = data[key]
        if not isinstance(rows, list) or any(not isinstance(row.get("name"), str)
                or not isinstance(row.get("id"), str) for row in rows):
            raise ValueError("Invalid saved names")
    for group in data["groups"]:
        if not isinstance(group["appIds"], list) or any(type(i) is not int or i <= 0 for i in group["appIds"]):
            raise ValueError("Invalid app IDs")
    for p in data["presets"]:
        f = p["filters"]
        if p["mode"] not in ("wishlist", "hot_deals") or not isinstance(p["sort"], str) or not isinstance(f["searchQuery"], str):
            raise ValueError("Invalid preset")
        if not strings(f.get("includeTags", [])) or not strings(f.get("excludeTags", [])):
            raise ValueError("Invalid tags")
        if not isinstance(f.get("features", []), list) or any(type(i) is not int for i in f.get("features", [])):
            raise ValueError("Invalid features")
        if any(isinstance(v, (list, dict)) for k, v in f.items() if k not in ("features", "includeTags", "excludeTags")):
            raise ValueError("Invalid filter")
    if not isinstance(data.get("feedback", []), list):
        raise ValueError("Invalid feedback")
    for g in data.get("feedback", []):
        if type(g["appId"]) is not int or not isinstance(g["name"], str) or not strings(g["tags"]) or g["direction"] not in (-1, 1):
            raise ValueError("Invalid rating")


def merge(current, saved):
    result = {**saved, **current}
    for key, field in (("groups", "id"), ("presets", "id"), ("feedback", "appId")):
        index = {r[field]: r for r in current.get(key, [])}
        for row in saved.get(key, []):
            value = index.setdefault(row[field], row)
            if key == "groups":
                value["appIds"] = list(dict.fromkeys(value["appIds"] + row["appIds"]))
        result[key] = list(index.values())
    result["feedback"] = result["feedback"][:100]
    result["hiddenRecommendations"] = sorted(set(current.get("hiddenRecommendations", [])) |
                                             set(saved.get("hiddenRecommendations", [])))
    return result


def backup(plugin, home, account, action, name="", digest=""):
    if not re.fullmatch("[0-9]{17}", account):
        raise ValueError("Sign in first")
    directory = plugin.settings_path.parent
    flag = directory / ("weekly-" + account)
    if action == "weekly" and not flag.exists():
        return {}
    root = Path(home) / "Downloads" / "Wishlist Browser"
    root.mkdir(exist_ok=True, parents=True)
    if root.is_symlink():
        raise ValueError("Invalid directory")
    files = sorted((p for p in root.glob("*.json") if p.is_file() and not p.is_symlink()),
                   key=lambda p: p.stat().st_mtime, reverse=True)
    weekly = [p for p in files if re.fullmatch("weekly-" + account + "-[0-9]+.json", p.name)]
    if action == "toggle":
        if flag.exists():
            flag.unlink()
        else:
            flag.parent.mkdir(exist_ok=True, parents=True)
            flag.touch()
    if action in ("list", "toggle"):
        return {"files": [p.name for p in files if account in p.name or not re.search("[0-9]{17}", p.name)],
                "weekly": flag.exists(), "directory": str(root)}
    if action == "weekly" and (not flag.exists() or weekly and time.time() - weekly[0].stat().st_mtime < 604800):
        return {}
    doc = document(directory, account, "organizer")
    current = doc.get("data", {"groups": [], "presets": []})
    if action in ("weekly", "create"):
        data = {"version": 2, "account": account, "organizer": current,
                "preferences": {k: plugin._settings[k] for k in PREFERENCES}}
        path = root / f"{action}-{account}-{int(time.time() * 1000)}.json"
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf8") as out:
            json.dump(data, out, ensure_ascii=False, indent=2, allow_nan=False)
        if action == "weekly":
            for old in weekly[4:]:
                old.unlink()
        return {"created": path.name}
    path = next(p for p in files if p.name == name)
    if path.stat().st_size > 16_000_000:
        raise ValueError("Backup too large")
    raw = path.read_bytes()
    signature = hashlib.sha256(raw).hexdigest()
    data = json.loads(raw)
    if data["version"] != 2 or data["account"] != account:
        raise ValueError("Wrong account or version")
    saved = data["organizer"]
    validate(saved)
    prefs = validate_settings(data["preferences"])
    if action == "preview":
        return {"digest": signature, "name": name, "collections": len(saved["groups"]),
                "presets": len(saved["presets"]), "ratings": len(saved.get("feedback", [])),
                "hidden": len(saved.get("hiddenRecommendations", []))}
    if action not in ("replace", "merge") or signature != digest:
        raise ValueError("Preview this file first")
    if action == "merge":
        saved = merge(current, saved)
    result = document(directory, account, "organizer", doc["revision"], saved)
    if not result["saved"]:
        raise ValueError("Organizer changed")
    if action == "replace":
        try:
            plugin._save_settings_sync({k: prefs[k] for k in PREFERENCES})
        except Exception:
            document(directory, account, "organizer", result["revision"], current)
            raise
    return {"saved": True}
