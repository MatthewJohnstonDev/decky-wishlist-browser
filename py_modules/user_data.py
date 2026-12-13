"""Durable user documents. Independent of the disposable price cache."""
import json
import re
import sqlite3
from contextlib import closing
from pathlib import Path


def document(directory: Path, account: str, kind: str, revision=None, data=None):
    if not isinstance(account, str) or not re.fullmatch(r"[0-9]{17}", account):
        raise ValueError("Invalid Steam ID")
    if kind not in ("organizer", "alerts", "changes"):
        raise ValueError("Unknown document")
    writing = revision is not None
    if writing:
        if type(revision) is not int or revision < 0:
            raise ValueError("Invalid revision")
        if kind == "changes":
            if not isinstance(data, dict) or not isinstance(data.get("previous"), dict) or not isinstance(data.get("events"), list):
                raise ValueError("Invalid change history")
        elif kind == "alerts":
            if not isinstance(data, list) or any(not isinstance(a, dict) or
                    type(a.get("appId")) is not int or a["appId"] <= 0 for a in data):
                raise ValueError("Invalid alerts")
        elif not isinstance(data, dict) or not all(isinstance(data.get(k), list) for k in ("groups", "presets")):
            raise ValueError("Invalid organizer")
        payload = json.dumps(data, allow_nan=False, separators=(",", ":"))
    directory.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(directory / "user-data.sqlite3")) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS documents (
            account TEXT, kind TEXT, revision INTEGER NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY (account, kind))""")
        key = (account, kind)
        if writing:
            # Revision zero is insert-only, so a stale browser cannot repeat migration.
            if revision == 0:
                change = db.execute("INSERT OR IGNORE INTO documents VALUES (?, ?, 1, ?)", (*key, payload))
            else:
                change = db.execute("""UPDATE documents SET payload=?, revision=revision+1
                    WHERE account=? AND kind=? AND revision=?""", (payload, *key, revision))
            return {"saved": change.rowcount == 1, "revision": revision + change.rowcount}
        row = db.execute("SELECT revision, payload FROM documents WHERE account=? AND kind=?", key).fetchone()
        return {"revision": row[0], "data": json.loads(row[1])} if row else {"revision": 0}
