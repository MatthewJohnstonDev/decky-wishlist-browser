"""Fetch and normalize Steam user reviews and Metacritic critic/user reviews for Details."""
from __future__ import annotations

import html
import json
import re
import urllib.error
import urllib.parse
from typing import Any, Callable, Dict, List, Optional

from .service_health import describe_error
from .steam import to_float, to_int

STEAM_REVIEW_FILTERS: Dict[str, int] = {
    "helpful": 0,
    "recent": 1,
    "updated": 2,
    "top": 3,
}

STEAM_REVIEW_TYPES: Dict[str, int] = {
    "all": 0,
    "positive": 1,
    "negative": 2,
}

METACRITIC_SENTIMENT_FILTERS: Dict[str, str] = {
    "all": "All Reviews",
    "positive": "Positive Reviews",
    "mixed": "Mixed Reviews",
    "negative": "Negative Reviews",
}

_BBCODE_BREAK_RE = re.compile(r"\[(?:hr|/?(?:h[1-6]|p|list|olist|table|tr))[^\]]*\]", re.IGNORECASE)
_BBCODE_BULLET_RE = re.compile(r"\[\*\]", re.IGNORECASE)
_BBCODE_URL_RE = re.compile(r"\[url=[^\]]*\](.*?)\[/url\]", re.IGNORECASE | re.DOTALL)
_BBCODE_SPOILER_RE = re.compile(r"\[spoiler\](.*?)\[/spoiler\]", re.IGNORECASE | re.DOTALL)
_BBCODE_TAG_RE = re.compile(r"\[/?[a-z][a-z0-9]*(?:=[^\]]*)?\]", re.IGNORECASE)
_EXCESS_BLANKS_RE = re.compile(r"\n{3,}")
_LINE_SPACES_RE = re.compile(r"[ \t]+\n")
_NUXT_DATA_RE = re.compile(
    r"""<script\b[^>]*\bid=["']__NUXT_DATA__["'][^>]*>(.*?)</script>""",
    re.IGNORECASE | re.DOTALL,
)
_MC_SLUG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,160}$")
_MC_WRAPPERS = frozenset({"Reactive", "ShallowReactive", "Ref", "ShallowRef"})


def clean_steam_bbcode(raw: Optional[str], max_chars: int = 4000) -> str:
    """Strip Steam BBCode markup while preserving readable paragraph breaks."""
    if not raw:
        return ""
    text = html.unescape(str(raw)).replace("\r\n", "\n").replace("\r", "\n")
    text = _BBCODE_URL_RE.sub(r"\1", text)
    text = _BBCODE_SPOILER_RE.sub(lambda m: f"[Spoiler: {m.group(1).strip()}]" if m.group(1).strip() else "", text)
    text = _BBCODE_BULLET_RE.sub("\n• ", text)
    text = _BBCODE_BREAK_RE.sub("\n", text)
    text = _BBCODE_TAG_RE.sub("", text)
    text = _LINE_SPACES_RE.sub("\n", text)
    text = _EXCESS_BLANKS_RE.sub("\n\n", text).strip()
    if len(text) > max_chars:
        text = text[: max_chars - 1].rstrip() + "…"
    return text


def parse_steam_reviews(data: Any, *, previous_cursor: str = "") -> Dict[str, Any]:
    """Normalize Steam IUserReviewsService/GetAppReviews/v1 JSON response."""
    root = data.get("response") if isinstance(data, dict) and isinstance(data.get("response"), dict) else data
    if not isinstance(root, dict):
        return {"summary": None, "reviews": [], "cursor": None, "hasMore": False}

    raw_summary = root.get("query_summary") if isinstance(root.get("query_summary"), dict) else {}
    total_pos = max(0, to_int(raw_summary.get("total_positive"), 0) or 0)
    total_neg = max(0, to_int(raw_summary.get("total_negative"), 0) or 0)
    total_rev = max(0, to_int(raw_summary.get("total_reviews"), total_pos + total_neg) or 0)
    label = str(raw_summary.get("review_score_desc") or "").strip() or None
    pct = round((total_pos * 100) / total_rev) if total_rev > 0 else None

    summary: Optional[Dict[str, Any]] = None
    if total_rev > 0 or label:
        summary = {
            "label": label,
            "totalPositive": total_pos,
            "totalNegative": total_neg,
            "totalReviews": total_rev,
            "percentPositive": pct,
        }

    reviews: List[Dict[str, Any]] = []
    seen_ids: set[str] = set()
    for entry in root.get("reviews") or []:
        if not isinstance(entry, dict):
            continue
        rid = str(entry.get("recommendationid") or "").strip()
        if not rid or rid in seen_ids:
            continue
        text = clean_steam_bbcode(entry.get("review"))
        if not text:
            continue
        seen_ids.add(rid)
        author = entry.get("author") if isinstance(entry.get("author"), dict) else {}
        mins_forever = max(0, to_int(author.get("playtime_forever"), 0) or 0)
        mins_at_review = to_int(author.get("playtime_at_review"))
        hours_forever = round(mins_forever / 60.0, 1)
        hours_at_review = (
            round(max(0, mins_at_review) / 60.0, 1)
            if mins_at_review is not None and mins_at_review >= 0
            else None
        )
        reviews.append(
            {
                "id": rid,
                "recommended": bool(entry.get("voted_up", True)),
                "text": text,
                "createdAt": max(0, to_int(entry.get("timestamp_created"), 0) or 0),
                "playtimeHours": hours_forever,
                "playtimeAtReviewHours": hours_at_review,
                "votesUp": max(0, to_int(entry.get("votes_up"), 0) or 0),
                "votesFunny": max(0, to_int(entry.get("votes_funny"), 0) or 0),
                "earlyAccess": bool(entry.get("written_during_early_access", False)),
                "receivedFree": bool(entry.get("received_for_free", False)),
                "steamDeck": bool(entry.get("primarily_steam_deck", False)),
            }
        )

    raw_cursor = str(root.get("cursor") or "").strip()
    next_cursor = raw_cursor if (raw_cursor and reviews and raw_cursor != previous_cursor) else None
    return {
        "summary": summary,
        "reviews": reviews,
        "cursor": next_cursor,
        "hasMore": bool(next_cursor),
    }


def fetch_steam_reviews_sync(
    app_id: int,
    *,
    sort: str = "helpful",
    sentiment: str = "all",
    deck_only: bool = False,
    cursor: str = "",
    num_per_page: int = 15,
    http_get_json: Callable[[str], Any],
) -> Dict[str, Any]:
    """Fetch a page of Steam user reviews from IUserReviewsService/GetAppReviews/v1."""
    filter_id = STEAM_REVIEW_FILTERS.get(sort, 0)
    review_type_id = STEAM_REVIEW_TYPES.get(sentiment, 0)
    limit = max(1, min(30, int(num_per_page)))
    params: Dict[str, Any] = {
        "appid": app_id,
        "filter": filter_id,
        "review_type": review_type_id,
        "language": "english",
        "purchase_type": "all",
        "num_per_page": limit,
    }
    if deck_only:
        params["primarily_steam_deck"] = 1
    clean_cursor = str(cursor or "").strip()
    if clean_cursor:
        params["cursor"] = clean_cursor
    url = (
        "https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/?"
        + urllib.parse.urlencode(params)
    )
    data = http_get_json(url)
    return parse_steam_reviews(data, previous_cursor=clean_cursor)


def extract_metacritic_slug(mc_url: Optional[str]) -> Optional[str]:
    """Extract a validated game slug from a Steam-provided Metacritic URL."""
    if not isinstance(mc_url, str) or not mc_url.strip():
        return None
    try:
        parsed = urllib.parse.urlsplit(mc_url.strip())
    except ValueError:
        return None
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or host not in ("www.metacritic.com", "metacritic.com"):
        return None
    if parsed.username or parsed.password:
        return None
    parts = [p for p in parsed.path.split("/") if p]
    if len(parts) < 2 or parts[0].lower() != "game":
        return None
    # Handle both legacy /game/pc/<slug> and modern /game/<slug>[/critic-reviews]
    if len(parts) >= 3 and parts[2].lower() not in ("critic-reviews", "user-reviews", "details"):
        slug = parts[2]
    else:
        slug = parts[1]
    slug = slug.strip()
    if not _MC_SLUG_RE.fullmatch(slug):
        return None
    return slug


def _safe_external_url(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    try:
        parsed = urllib.parse.urlsplit(text)
    except ValueError:
        return None
    if parsed.scheme in ("http", "https") and parsed.hostname and not parsed.username and not parsed.password:
        return text
    return None


def _resolve_nuxt_scalar(arr: List[Any], idx: Any, depth: int = 0) -> Any:
    if depth > 6 or not isinstance(idx, int) or isinstance(idx, bool) or not 0 <= idx < len(arr):
        return idx
    val = arr[idx]
    if isinstance(val, list) and len(val) >= 2 and isinstance(val[0], str) and val[0] in _MC_WRAPPERS:
        return _resolve_nuxt_scalar(arr, val[1], depth + 1)
    return val


def parse_metacritic_page(html_text: str, kind: str = "critic") -> Dict[str, Any]:
    """Parse Metacritic critic or user reviews and score breakdown from SSR __NUXT_DATA__."""
    clean_kind = "user" if kind == "user" else "critic"
    match = _NUXT_DATA_RE.search(html_text or "")
    if not match:
        return {"summary": None, "reviews": []}
    try:
        arr = json.loads(match.group(1))
    except Exception:
        return {"summary": None, "reviews": []}
    if not isinstance(arr, list):
        return {"summary": None, "reviews": []}

    expected_max = 10 if clean_kind == "user" else 100
    expected_path = "/user-reviews/" if clean_kind == "user" else "/critic-reviews/"
    best_summary: Optional[Dict[str, Any]] = None
    best_summary_rank = (-1, -1)

    reviews: List[Dict[str, Any]] = []
    seen: set[tuple[str, str, str]] = set()

    for item in arr:
        if not isinstance(item, dict):
            continue

        # Score summary object
        if "positiveCount" in item and "negativeCount" in item and "score" in item:
            max_score = to_int(_resolve_nuxt_scalar(arr, item.get("max")))
            raw_url = str(_resolve_nuxt_scalar(arr, item.get("url")) or "")
            if max_score == expected_max or expected_path in raw_url:
                rev_count = max(0, to_int(_resolve_nuxt_scalar(arr, item.get("reviewCount")), 0) or 0)
                is_pc = 2 if "platform=pc" in raw_url.lower() else (1 if expected_path in raw_url and "?" not in raw_url else 0)
                rank = (is_pc, rev_count)
                if rank > best_summary_rank:
                    raw_score = _resolve_nuxt_scalar(arr, item.get("score"))
                    score_val = to_float(raw_score) if clean_kind == "user" else to_int(raw_score)
                    if score_val is not None and clean_kind == "user":
                        score_val = round(score_val, 1)
                    sentiment = str(_resolve_nuxt_scalar(arr, item.get("sentiment")) or "").strip() or None
                    best_summary = {
                        "score": score_val,
                        "sentiment": sentiment,
                        "positiveCount": max(0, to_int(_resolve_nuxt_scalar(arr, item.get("positiveCount")), 0) or 0),
                        "mixedCount": max(0, to_int(_resolve_nuxt_scalar(arr, item.get("neutralCount")), 0) or 0),
                        "negativeCount": max(0, to_int(_resolve_nuxt_scalar(arr, item.get("negativeCount")), 0) or 0),
                        "reviewCount": rev_count,
                    }
                    best_summary_rank = rank
            continue

        # Review card object
        if "quote" not in item or "score" not in item:
            continue
        is_critic_item = "publicationName" in item
        if clean_kind == "critic" and not is_critic_item:
            continue
        if clean_kind == "user" and (is_critic_item or "author" not in item):
            continue

        quote_raw = _resolve_nuxt_scalar(arr, item.get("quote"))
        quote = html.unescape(str(quote_raw or "")).strip()
        if not quote:
            continue
        if len(quote) > 3000:
            quote = quote[:2999].rstrip() + "…"

        raw_score = _resolve_nuxt_scalar(arr, item.get("score"))
        if clean_kind == "critic":
            score: Any = to_int(raw_score)
            if score is not None and not 0 <= score <= 100:
                score = None
            source_name = html.unescape(str(_resolve_nuxt_scalar(arr, item.get("publicationName")) or "")).strip()
            author_name = html.unescape(str(_resolve_nuxt_scalar(arr, item.get("author")) or "")).strip() or None
            if not source_name:
                source_name = author_name or "Critic"
        else:
            score = to_float(raw_score)
            if score is not None:
                if not 0 <= score <= 10:
                    score = None
                elif float(score).is_integer():
                    score = int(score)
                else:
                    score = round(score, 1)
            source_name = html.unescape(str(_resolve_nuxt_scalar(arr, item.get("author")) or "")).strip() or "Metacritic User"
            author_name = None

        date_str = str(_resolve_nuxt_scalar(arr, item.get("date")) or "").strip() or None
        dedupe_key = (source_name.lower(), date_str or "", quote[:80])
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)

        reviews.append(
            {
                "id": f"{clean_kind}-{len(reviews)}-{source_name[:24]}-{date_str or ''}",
                "source": source_name,
                "author": author_name if author_name and author_name != source_name else None,
                "score": score,
                "quote": quote,
                "date": date_str,
                "url": _safe_external_url(_resolve_nuxt_scalar(arr, item.get("url"))) if clean_kind == "critic" else None,
                "spoiler": bool(_resolve_nuxt_scalar(arr, item.get("spoiler"))) if clean_kind == "user" else False,
                "platform": str(_resolve_nuxt_scalar(arr, item.get("platform")) or "").strip() or None,
            }
        )

    return {"summary": best_summary, "reviews": reviews}


def fetch_metacritic_reviews_sync(
    mc_url: Optional[str],
    *,
    kind: str = "critic",
    sentiment: str = "all",
    http_get_text: Callable[[str], str],
) -> Dict[str, Any]:
    """Fetch and parse Metacritic critic or user reviews for a game's Metacritic page."""
    clean_kind = "user" if kind == "user" else "critic"
    slug = extract_metacritic_slug(mc_url)
    if not slug:
        return {
            "status": "unavailable",
            "kind": clean_kind,
            "pageUrl": None,
            "summary": None,
            "reviews": [],
            "message": "No Metacritic page is listed on Steam for this game.",
        }

    section = "user-reviews" if clean_kind == "user" else "critic-reviews"
    filter_label = METACRITIC_SENTIMENT_FILTERS.get(sentiment, "All Reviews")
    params: Dict[str, str] = {"platform": "pc"}
    if filter_label != "All Reviews":
        params["filter"] = filter_label
    page_url = f"https://www.metacritic.com/game/{slug}/{section}/?{urllib.parse.urlencode(params)}"

    try:
        body = http_get_text(page_url)
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return {
                "status": "unavailable",
                "kind": clean_kind,
                "pageUrl": f"https://www.metacritic.com/game/{slug}/",
                "summary": None,
                "reviews": [],
                "message": "Metacritic reviews were not found for this game.",
            }
        return {
            "status": "error",
            "kind": clean_kind,
            "pageUrl": page_url,
            "summary": None,
            "reviews": [],
            "message": f"Metacritic is temporarily unavailable (HTTP {exc.code}).",
            "failure": describe_error(exc, page_url),
        }
    except Exception as exc:
        return {
            "status": "error",
            "kind": clean_kind,
            "pageUrl": page_url,
            "summary": None,
            "reviews": [],
            "message": "Could not load Metacritic reviews. Try again later.",
            "failure": describe_error(exc, page_url),
        }

    if not _NUXT_DATA_RE.search(body or ""):
        return {
            "status": "error",
            "kind": clean_kind,
            "pageUrl": page_url,
            "summary": None,
            "reviews": [],
            "message": "Could not read Metacritic's page. The site may have changed.",
            "failure": "No review data in the page. The site may have changed",
        }

    parsed = parse_metacritic_page(body, kind=clean_kind)
    return {
        "status": "ok",
        "kind": clean_kind,
        "pageUrl": page_url,
        "summary": parsed["summary"],
        "reviews": parsed["reviews"],
        "message": None,
    }
