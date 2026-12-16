"""Durable user documents. Independent of the disposable price cache."""
from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any


def _encode_document(kind: str, data: Any) -> str:
    if kind == "changes":
        if (
            not isinstance(data, dict)
            or not isinstance(data.get("previous"), dict)
            or not isinstance(data.get("events"), list)
        ):
            raise ValueError("Invalid change history")
    elif kind == "alerts":
        if not isinstance(data, list) or any(
            not isinstance(alert, dict) or type(alert.get("appId")) is not int or alert["appId"] <= 0
            for alert in data
        ):
            raise ValueError("Invalid alerts")
    elif not isinstance(data, dict) or not all(isinstance(data.get(key), list) for key in ("groups", "presets")):
        raise ValueError("Invalid organizer")
    return json.dumps(data, allow_nan=False, separators=(",", ":"))


def document(
    directory: Path, account: str, kind: str, revision: int | None = None, data: Any = None,
) -> dict[str, Any]:
    """Read the current document, or write only if the supplied revision still matches."""
    if not isinstance(account, str) or not re.fullmatch(r"[0-9]{17}", account):
        raise ValueError("Invalid Steam ID")
    if kind not in ("organizer", "alerts", "changes"):
        raise ValueError("Unknown document")
    if revision is not None:
        if type(revision) is not int or revision < 0:
            raise ValueError("Invalid revision")
        payload = _encode_document(kind, data)

    directory.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(directory / "user-data.sqlite3")) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS documents (
            account TEXT, kind TEXT, revision INTEGER NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY (account, kind))""")
        key = (account, kind)
        if revision is None:
            row = db.execute("SELECT revision, payload FROM documents WHERE account=? AND kind=?", key).fetchone()
            return {"revision": row[0], "data": json.loads(row[1])} if row else {"revision": 0}

        # Revision zero is insert-only, so a stale browser cannot repeat migration.
        if revision == 0:
            change = db.execute("INSERT OR IGNORE INTO documents VALUES (?, ?, 1, ?)", (*key, payload))
        else:
            change = db.execute(
                "UPDATE documents SET payload=?, revision=revision+1 WHERE account=? AND kind=? AND revision=?",
                (payload, *key, revision),
            )
        return {"saved": change.rowcount == 1, "revision": revision + change.rowcount}
