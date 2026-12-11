from __future__ import annotations

import asyncio
import collections
import concurrent.futures
import difflib
import gzip
import html
import http.client
import http.server
import io
import json
import re
import secrets
import socket
import sqlite3
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import decky

STORE_CACHE_TTL_SECONDS = 30 * 60          # 30 minutes
ITAD_ID_CACHE_TTL_SECONDS = 30 * 24 * 3600 # 30 days
ITAD_MISS_TTL_SECONDS = 24 * 3600          # 24 hours
ITAD_OVERVIEW_TTL_SECONDS = 60 * 60        # 60 minutes
ITAD_SHOPS_TTL_SECONDS = 24 * 3600         # 24 hours
HLTB_CACHE_TTL_SECONDS = 14 * 24 * 3600    # 14 days
HLTB_ERROR_TTL_SECONDS = 6 * 3600          # 6 hours
METACRITIC_CACHE_TTL_SECONDS = 14 * 24 * 3600  # 14 days
METACRITIC_MISS_TTL_SECONDS = 7 * 24 * 3600    # 7 days
HLTB_CONFIG_TTL_SECONDS = 24 * 3600        # 24 hours (persisted in SQLite)
HLTB_TOKEN_TTL_SECONDS = 600               # 10 minutes
WISHLIST_MEM_TTL_SECONDS = 60              # 1 minute (short warm-reopen cache)
GAME_PRICES_TTL_SECONDS = 5 * 60           # 5 minutes
RATE_LIMIT_COOLDOWN_SECONDS = 120          # 2 minutes
REQUEST_TIMEOUT_SECONDS = 10
HLTB_SCHEMA_VERSION = 2
SQLITE_IN_CHUNK_SIZE = 500
STORE_BROWSE_WORKERS = 6
ITAD_CHUNK_WORKERS = 4
HLTB_BATCH_WORKERS = 4
MC_BATCH_WORKERS = 5
HTTP_POOL_MAX_PER_HOST = 8
HTTP_POOL_IDLE_TTL_SECONDS = 45.0

ALLOWED_HLTB_MODES = ("off", "main", "main_extra", "completionist", "all")
ALLOWED_ITAD_DRM_FILTERS = ("all", "steam", "steam_gog")
ALLOWED_SORTS = (
    "priority",
    "discount",
    "savings",
    "price_asc",
    "deal_score",
    "reviews",
    "metacritic",
    "hltb_asc",
    "date_added",
    "release_date",
    "release_date_asc",
)

POPULAR_ITAD_SHOP_IDS = (61, 6, 37, 36, 35, 16, 27, 24, 42, 48, 62, 52)
DEFAULT_ITAD_SHOPS: List[Dict[str, Any]] = [
    {"id": 61, "title": "Steam"},
    {"id": 6, "title": "Fanatical"},
    {"id": 37, "title": "Humble Store"},
    {"id": 36, "title": "GreenManGaming"},
    {"id": 35, "title": "GOG"},
    {"id": 16, "title": "Epic Games Store"},
    {"id": 27, "title": "Gamesplanet"},
    {"id": 24, "title": "GamersGate"},
    {"id": 42, "title": "IndieGala"},
    {"id": 48, "title": "Microsoft Store"},
    {"id": 62, "title": "Ubisoft Store"},
    {"id": 52, "title": "EA App"},
]

DEFAULT_SETTINGS: Dict[str, Any] = {
    "itadApiKey": "",
    "country": "AUTO",
    "steamIdOverride": "",
    "hltbDisplay": "main",
    "autoFetchHltb": True,
    "cardsPerRow": 3,
    "defaultSort": "discount",
    "itadShops": [],
    "itadDrmFilter": "all",
}

BLOCK_TAG_RE = re.compile(r"<(?:br\s*/?|/?(?:p|div|li|ul|ol|h[1-6]|tr)[^>]*)>", re.IGNORECASE)
TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")
TRADEMARK_RE = re.compile(r"[®™©]")
NON_ALNUM_RE = re.compile(r"[^\w\s]", re.UNICODE)
COUNTRY_RE = re.compile(r"^[A-Z]{2}$")
STEAMID64_RE = re.compile(r"^\d{17}$")
NEXT_SCRIPT_RE = re.compile(r'src=["\']([^"\']*\/_next\/static\/chunks\/[^"\']+\.js)["\']')
HLTB_API_RE = re.compile(
    r"""fetch\s*\(\s*["'](/api/[a-zA-Z0-9_/-]+)["']\s*,\s*\{\s*method\s*:\s*["']POST["']"""
)
HLTB_INIT_RE = re.compile(
    r"""[`"'](/api/[a-zA-Z0-9_/-]+/init)(?:\?[^`"']*)?[`"']"""
)

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def _to_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    if value is None or isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _to_float(value: Any, default: Optional[float] = None) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def clean_html_text(raw: Optional[str]) -> str:
    """Decode HTML entities, strip tags, and normalize whitespace."""
    if not raw:
        return ""
    unescaped = html.unescape(str(raw))
    with_breaks = BLOCK_TAG_RE.sub(" ", unescaped)
    stripped = TAG_RE.sub("", with_breaks)
    return WHITESPACE_RE.sub(" ", stripped).strip()


def extract_api_key_from_text(text: str) -> Optional[str]:
    """Extract a single-line printable API key from plain text or KEY=value file contents."""
    if not isinstance(text, str):
        return None
    for raw_line in text.splitlines():
        candidate = raw_line.strip()
        if not candidate or candidate.startswith("#"):
            continue
        if "=" in candidate:
            prefix, rhs = candidate.split("=", 1)
            if re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", prefix.strip()):
                candidate = rhs.strip()
        if len(candidate) >= 2 and (
            (candidate.startswith('"') and candidate.endswith('"'))
            or (candidate.startswith("'") and candidate.endswith("'"))
        ):
            candidate = candidate[1:-1].strip()
        if len(candidate) < 8 or len(candidate) > 200:
            return None
        if any(ch.isspace() for ch in candidate):
            return None
        if not (candidate.isascii() and candidate.isprintable()):
            return None
        return candidate
    return None


def _detect_lan_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("8.8.8.8", 80))
        ip = str(sock.getsockname()[0] or "").strip()
        if ip and not ip.startswith("127."):
            return ip
    except Exception:
        pass
    finally:
        try:
            sock.close()
        except Exception:
            pass
    try:
        hostname_ip = socket.gethostbyname(socket.gethostname())
        if hostname_ip and not hostname_ip.startswith("127."):
            return hostname_ip
    except Exception:
        pass
    return "127.0.0.1"


def normalize_country(country: Optional[str], fallback: str = "US") -> str:
    """Normalize a Steam/ITAD 2-letter country code, resolving AUTO via fallback."""
    fb = (fallback or "US").strip().upper()
    if not COUNTRY_RE.match(fb):
        fb = "US"
    candidate = (country or "").strip().upper()
    if not candidate or candidate == "AUTO":
        return fb
    if COUNTRY_RE.match(candidate):
        return candidate
    return fb


def matches_itad_drm_filter(offer: Optional[Dict[str, Any]], drm_filter: str) -> bool:
    """Return True if an ITAD price offer satisfies the configured key/DRM filter."""
    if drm_filter == "all":
        return True
    if not isinstance(offer, dict):
        return False

    shop_id = _to_int(offer.get("shopId"))
    drm_list = [str(d).lower() for d in (offer.get("drm") or []) if d]

    if drm_filter == "steam":
        return shop_id == 61 or any("steam" in d for d in drm_list)

    if drm_filter == "steam_gog":
        return shop_id in (61, 35) or any(
            ("steam" in d or "gog" in d or "drm free" in d or "drm-free" in d)
            for d in drm_list
        )

    return True


def build_itad_cache_scope(country: str, shops: Optional[List[int]], drm_filter: str) -> str:
    """Build SQLite overview cache key encoding country, selected ITAD shops, and DRM filter."""
    clean_shops = sorted({int(s) for s in (shops or []) if isinstance(s, int) and s > 0})
    clean_drm = drm_filter if drm_filter in ALLOWED_ITAD_DRM_FILTERS else "all"
    if not clean_shops and clean_drm == "all":
        return country
    shops_str = ",".join(str(s) for s in clean_shops)
    return f"{country}|s:{shops_str}|d:{clean_drm}"


def validate_settings(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Sanitize and clamp persisted settings against DEFAULT_SETTINGS."""
    merged = dict(DEFAULT_SETTINGS)
    if isinstance(raw, dict):
        merged.update(raw)

    itad_key = str(merged.get("itadApiKey") or "").strip()
    country_raw = str(merged.get("country") or "AUTO").strip().upper()
    country = "AUTO" if country_raw == "AUTO" else (
        country_raw if COUNTRY_RE.match(country_raw) else "AUTO"
    )

    steam_override_raw = str(merged.get("steamIdOverride") or "").strip()
    steam_override = steam_override_raw if STEAMID64_RE.match(steam_override_raw) else ""

    hltb_display = str(merged.get("hltbDisplay") or "main")
    if hltb_display not in ALLOWED_HLTB_MODES:
        hltb_display = "main"

    cards_per_row = _to_int(merged.get("cardsPerRow"), 3) or 3
    cards_per_row = max(2, min(4, cards_per_row))

    default_sort = str(merged.get("defaultSort") or "discount")
    if default_sort not in ALLOWED_SORTS:
        default_sort = "discount"

    raw_shops = merged.get("itadShops")
    clean_shop_set = set()
    if isinstance(raw_shops, list):
        for entry in raw_shops:
            sid = _to_int(entry)
            if sid is not None and 1 <= sid <= 9999:
                clean_shop_set.add(sid)
    clean_shops = sorted(clean_shop_set)[:100]

    drm_filter = str(merged.get("itadDrmFilter") or "all").strip().lower()
    if drm_filter not in ALLOWED_ITAD_DRM_FILTERS:
        drm_filter = "all"

    return {
        "itadApiKey": itad_key,
        "country": country,
        "steamIdOverride": steam_override,
        "hltbDisplay": hltb_display,
        "autoFetchHltb": bool(merged.get("autoFetchHltb", True)),
        "cardsPerRow": cards_per_row,
        "defaultSort": default_sort,
        "itadShops": clean_shops,
        "itadDrmFilter": drm_filter,
    }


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
    secs = _to_float(seconds, 0.0) or 0.0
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


def parse_wishlist_response(data: Any) -> List[Dict[str, Any]]:
    """Parse Steam's IWishlistService/GetWishlist/v1 JSON response."""
    if not isinstance(data, dict):
        return []
    resp = data.get("response")
    if not isinstance(resp, dict):
        return []
    raw_items = resp.get("items")
    if not isinstance(raw_items, list):
        return []

    parsed: List[Dict[str, Any]] = []
    seen: set[int] = set()
    for entry in raw_items:
        if not isinstance(entry, dict):
            continue
        app_id = _to_int(entry.get("appid"))
        if app_id is None or app_id <= 0 or app_id in seen:
            continue
        seen.add(app_id)
        parsed.append(
            {
                "appId": app_id,
                "priority": _to_int(entry.get("priority"), 0) or 0,
                "dateAdded": _to_int(entry.get("date_added"), 0) or 0,
            }
        )
    return parsed


def build_steam_asset_url(assets: Any, app_id: int) -> str:
    """Resolve the best store header artwork URL from Steam StoreBrowse assets."""
    fallback = (
        f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{app_id}/header.jpg"
    )
    if not isinstance(assets, dict):
        return fallback

    fmt = str(assets.get("asset_url_format") or "").strip()
    filename = (
        assets.get("header")
        or assets.get("main_capsule")
        or assets.get("library_capsule_2x")
        or assets.get("library_capsule")
    )
    if fmt and filename:
        rel_path = fmt.replace("${FILENAME}", str(filename)).lstrip("/")
        return f"https://shared.fastly.steamstatic.com/store_item_assets/{rel_path}"
    return fallback


def parse_store_browse_item(item: Dict[str, Any], country: str) -> Dict[str, Any]:
    """Normalize a single IStoreBrowseService/GetItems/v1 item into frontend-ready fields."""
    app_id = _to_int(item.get("appid") or item.get("id"), 0) or 0
    raw_name = str(item.get("name") or "").strip()
    has_real_name = bool(raw_name)
    name = raw_name or f"App {app_id}"
    is_visible = item.get("visible", True) is not False
    basic = item.get("basic_info") if isinstance(item.get("basic_info"), dict) else {}
    short_desc = clean_html_text(basic.get("short_description"))

    developers = [
        str(d.get("name")).strip()
        for d in (basic.get("developers") or [])
        if isinstance(d, dict) and d.get("name")
    ][:3]
    publishers = [
        str(p.get("name")).strip()
        for p in (basic.get("publishers") or [])
        if isinstance(p, dict) and p.get("name")
    ][:2]

    tags: List[str] = []
    for tag in (item.get("tags") or [])[:5]:
        if isinstance(tag, dict) and tag.get("name"):
            tags.append(str(tag["name"]).strip())
        elif isinstance(tag, str) and tag.strip():
            tags.append(tag.strip())

    is_free = bool(item.get("is_free", False))
    bpo = (
        item.get("best_purchase_option")
        if isinstance(item.get("best_purchase_option"), dict)
        else None
    )

    price_cents: Optional[int] = None
    original_cents: Optional[int] = None
    formatted_price = ""
    formatted_original: Optional[str] = None
    discount_pct = 0
    discount_end: Optional[int] = None

    if bpo is not None:
        price_cents = _to_int(bpo.get("final_price_in_cents"))
        original_cents = _to_int(bpo.get("original_price_in_cents"))
        formatted_price = str(bpo.get("formatted_final_price") or "").strip()
        formatted_original = str(bpo.get("formatted_original_price") or "").strip() or None
        discount_pct = max(0, min(100, _to_int(bpo.get("discount_pct"), 0) or 0))
        if original_cents is None and price_cents is not None:
            original_cents = price_cents

        active_discounts = bpo.get("active_discounts")
        if isinstance(active_discounts, list) and active_discounts:
            first_disc = active_discounts[0]
            if isinstance(first_disc, dict):
                discount_end = _to_int(first_disc.get("discount_end_date"))
        if price_cents == 0 and not formatted_price:
            formatted_price = "Free"
            is_free = True
    elif is_free:
        price_cents = 0
        original_cents = 0
        formatted_price = "Free"

    release = item.get("release") if isinstance(item.get("release"), dict) else {}
    release_date = _to_int(release.get("steam_release_date") or release.get("original_release_date"))
    is_coming_soon = bool(release.get("is_coming_soon", False))
    is_early_access = bool(release.get("is_early_access", False))
    release_text = str(
        release.get("custom_release_date_message") or ""
    ).strip() or None
    if is_coming_soon and not formatted_price and price_cents is None:
        formatted_price = "Coming Soon"

    platforms = item.get("platforms") if isinstance(item.get("platforms"), dict) else {}
    deck_category = _to_int(platforms.get("steam_deck_compat_category"), 0) or 0

    categories = item.get("categories")
    if isinstance(categories, dict):
        cat_ids: set[int] = set()
        for cat_key in ("controller_categoryids", "feature_categoryids"):
            raw_ids = categories.get(cat_key)
            if isinstance(raw_ids, list):
                for raw_cid in raw_ids:
                    cid = _to_int(raw_cid)
                    if cid is not None:
                        cat_ids.add(cid)
        if cat_ids.intersection({28, 55, 57, 59}):
            controller_support = "full"
        elif cat_ids.intersection({18, 56, 58, 60}):
            controller_support = "partial"
        else:
            controller_support = "none"
    else:
        controller_support = "unknown"

    reviews_obj = item.get("reviews") if isinstance(item.get("reviews"), dict) else {}
    summary: Dict[str, Any] = {}
    for key in ("summary_filtered", "summary_language_specific", "summary_unfiltered"):
        cand = reviews_obj.get(key)
        if isinstance(cand, dict):
            cand_count = max(0, _to_int(cand.get("review_count"), 0) or 0)
            if cand_count > 0 or not summary:
                summary = cand
            if cand_count > 0:
                break

    review_count = max(0, _to_int(summary.get("review_count"), 0) or 0)
    review_percent = _to_int(summary.get("percent_positive"))
    if review_count <= 0:
        review_percent = None
    review_score = _to_int(summary.get("review_score"))
    review_label = str(summary.get("review_score_label") or "").strip() or None
    app_type = _to_int(item.get("type"))
    related_items = item.get("related_items") if isinstance(item.get("related_items"), dict) else {}
    has_parent_app = bool(_to_int(related_items.get("parent_appid")))
    is_dlc = bool(app_type == 4 or has_parent_app)

    return {
        "appId": app_id,
        "country": country,
        "name": name,
        "hasRealName": has_real_name,
        "isVisible": is_visible,
        "appType": app_type,
        "isDlc": is_dlc,
        "shortDescription": short_desc,
        "headerImage": build_steam_asset_url(item.get("assets"), app_id),
        "developers": developers,
        "publishers": publishers,
        "tags": tags,
        "isFree": is_free,
        "priceCents": price_cents,
        "originalPriceCents": original_cents,
        "formattedPrice": formatted_price,
        "formattedOriginalPrice": formatted_original,
        "discountPct": discount_pct,
        "discountEndDate": discount_end,
        "deckCategory": deck_category,
        "controllerSupport": controller_support,
        "releaseDate": release_date,
        "isComingSoon": is_coming_soon,
        "isEarlyAccess": is_early_access,
        "releaseText": release_text,
        "reviewPercent": review_percent,
        "reviewCount": review_count,
        "reviewLabel": review_label,
        "reviewScore": review_score,
    }


def _parse_itad_money(money: Any) -> Tuple[Optional[float], Optional[int], Optional[str]]:
    if not isinstance(money, dict):
        return None, None, None
    amount = _to_float(money.get("amount"))
    amount_int = _to_int(money.get("amountInt"))
    if amount_int is None and amount is not None:
        amount_int = round(amount * 100)
    if amount is None and amount_int is not None:
        amount = round(amount_int / 100.0, 2)
    currency = str(money.get("currency") or "").strip() or None
    return amount, amount_int, currency


def _parse_itad_deal_summary(deal: Any, include_drm: bool = True) -> Optional[Dict[str, Any]]:
    if not isinstance(deal, dict):
        return None
    price_amount, price_cents, currency = _parse_itad_money(deal.get("price"))
    if price_cents is None:
        return None
    regular_amount, regular_cents, reg_curr = _parse_itad_money(deal.get("regular"))
    if not currency:
        currency = reg_curr

    shop = deal.get("shop") if isinstance(deal.get("shop"), dict) else {}
    shop_id = _to_int(shop.get("id"))
    shop_name = str(shop.get("name") or "").strip() or "Store"

    out: Dict[str, Any] = {
        "shopId": shop_id,
        "shopName": shop_name,
        "priceAmount": price_amount,
        "priceCents": price_cents,
        "regularAmount": regular_amount,
        "regularCents": regular_cents,
        "currency": currency or "USD",
        "cut": max(0, min(100, _to_int(deal.get("cut"), 0) or 0)),
        "url": str(deal.get("url") or "").strip() or None,
        "timestamp": str(deal.get("timestamp") or "").strip() or None,
        "expiry": str(deal.get("expiry") or "").strip() or None,
        "voucher": str(deal.get("voucher") or "").strip() or None,
    }
    if include_drm:
        drms = [
            str(d.get("name")).strip()
            for d in (deal.get("drm") or [])
            if isinstance(d, dict) and d.get("name")
        ]
        out["drm"] = drms
        store_low_amt, _, _ = _parse_itad_money(deal.get("storeLow"))
        out["storeLowAmount"] = store_low_amt
        out["flag"] = str(deal.get("flag") or "").strip() or None
    return out


def parse_itad_overview_item(entry: Any) -> Dict[str, Any]:
    """Normalize a single entry from IsThereAnyDeal POST /games/overview/v2."""
    if not isinstance(entry, dict):
        return {
            "itadId": None,
            "itadUrl": None,
            "bundledCount": 0,
            "current": None,
            "lowest": None,
        }

    urls = entry.get("urls") if isinstance(entry.get("urls"), dict) else {}
    return {
        "itadId": str(entry.get("id") or "").strip() or None,
        "itadUrl": str(urls.get("game") or "").strip() or None,
        "bundledCount": max(0, _to_int(entry.get("bundled"), 0) or 0),
        "current": _parse_itad_deal_summary(entry.get("current"), include_drm=True),
        "lowest": _parse_itad_deal_summary(entry.get("lowest"), include_drm=False),
    }


def parse_itad_prices_response(data: Any) -> List[Dict[str, Any]]:
    """Normalize IsThereAnyDeal POST /games/prices/v3 response into sorted deal offers."""
    entries: List[Any] = []
    if isinstance(data, list):
        entries = data
    elif isinstance(data, dict) and isinstance(data.get("deals"), list):
        entries = [data]

    offers: List[Dict[str, Any]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        for raw_deal in entry.get("deals") or []:
            parsed = _parse_itad_deal_summary(raw_deal, include_drm=True)
            if parsed is not None:
                offers.append(parsed)

    offers.sort(key=lambda o: (o.get("priceCents") or 10**9, -(o.get("cut") or 0)))
    return offers


ITAD_HOT_DEALS_TTL_SECONDS = 5 * 60


def extract_steam_app_ids_from_shop_ids(raw_ids: Any) -> List[int]:
    """Extract all unique positive Steam AppIDs from ITAD shop ID strings like 'app/413150'."""
    if not isinstance(raw_ids, list):
        return []
    out: List[int] = []
    seen: set[int] = set()
    for entry in raw_ids:
        if not isinstance(entry, str):
            continue
        text = entry.strip().lower()
        if text.startswith("app/"):
            aid = _to_int(text[4:])
            if aid and aid > 0 and aid not in seen:
                seen.add(aid)
                out.append(aid)
    return out


def extract_steam_app_id_from_shop_ids(raw_ids: Any) -> Optional[int]:
    """Extract the first positive Steam AppID from ITAD shop ID strings like 'app/413150'."""
    ids = extract_steam_app_ids_from_shop_ids(raw_ids)
    return ids[0] if ids else None


def _store_has_real_name(store: Optional[Dict[str, Any]], app_id: int) -> bool:
    if not isinstance(store, dict):
        return False
    if store.get("hasRealName") is False:
        return False
    name = str(store.get("name") or "").strip()
    return bool(name) and name != f"App {app_id}"


def select_best_steam_candidate(
    candidate_ids: List[int],
    store_map: Dict[int, Dict[str, Any]],
) -> Optional[Tuple[int, Optional[Dict[str, Any]]]]:
    """
    Choose the best visible base-game Steam AppID among ITAD candidates (e.g. preferring
    worldwide App 49520 'Borderlands 2' over regional App 217490 'Borderlands 2 RU').
    Returns None if every candidate with Steam metadata is DLC or a non-game app type.
    """
    scored: List[Tuple[Tuple[int, int, int, int, int], int, Optional[Dict[str, Any]]]] = []
    saw_non_game_only = False

    for aid in candidate_ids:
        store = store_map.get(aid)
        if isinstance(store, dict):
            app_type = store.get("appType")
            if store.get("isDlc") or (app_type is not None and app_type != 0):
                saw_non_game_only = True
                continue
            is_visible = 1 if store.get("isVisible", True) is not False else 0
            has_real_name = 1 if _store_has_real_name(store, aid) else 0
            has_price = 1 if (store.get("priceCents") is not None or store.get("isFree")) else 0
            reviews = max(0, _to_int(store.get("reviewCount"), 0) or 0)
            scored.append(((is_visible, has_real_name, has_price, reviews, -aid), aid, store))
        else:
            scored.append(((0, 0, 0, 0, -aid), aid, None))

    if not scored:
        return None if saw_non_game_only else None

    scored.sort(key=lambda entry: entry[0], reverse=True)
    _, best_aid, best_store = scored[0]
    return best_aid, best_store


HOT_DEALS_SORT_MAP: Dict[str, str] = {
    "hot": "-hot",
    "popular": "rank",
    "waitlisted": "-waitlisted",
    "cut": "-cut",
    "price": "price",
}


def build_itad_hot_deals_request(
    country: str = "US",
    offset: int = 0,
    limit: int = 100,
    sort_mode: str = "hot",
    shops: Optional[List[int]] = None,
    drm_filter: str = "all",
) -> Dict[str, Any]:
    """Build JSON body for IsThereAnyDeal POST /deals/v2."""
    clean_country = normalize_country(country, fallback="US")
    clean_offset = max(0, _to_int(offset, 0) or 0)
    clean_limit = max(1, min(200, _to_int(limit, 100) or 100))
    clean_shops = sorted({int(s) for s in (shops or []) if isinstance(s, int) and s > 0})
    itad_sort = HOT_DEALS_SORT_MAP.get(sort_mode, "-hot")

    game_filter: Dict[str, Any] = {"type": [1]}  # Games only (exclude DLC/packages/software)
    if drm_filter == "steam":
        game_filter["drm"] = [61]
    elif drm_filter == "steam_gog":
        game_filter["drm"] = [61, 1000]

    payload: Dict[str, Any] = {
        "country": clean_country,
        "offset": clean_offset,
        "limit": clean_limit,
        "sort": itad_sort,
        "nondeals": False,
        "mature": False,
        "filter": game_filter,
    }
    if clean_shops:
        payload["shops"] = clean_shops
    return payload


def parse_itad_deals_response(data: Any) -> Dict[str, Any]:
    """Normalize IsThereAnyDeal POST/GET /deals/v2 response."""
    if not isinstance(data, dict):
        return {"nextOffset": 0, "hasMore": False, "items": []}

    raw_list = data.get("list")
    if not isinstance(raw_list, list):
        raw_list = []

    items: List[Dict[str, Any]] = []
    for entry in raw_list:
        if not isinstance(entry, dict):
            continue
        gid = str(entry.get("id") or "").strip()
        title = str(entry.get("title") or "").strip()
        raw_deal = entry.get("deal")
        deal_summary = _parse_itad_deal_summary(raw_deal, include_drm=True)
        if not gid or not title or deal_summary is None:
            continue

        assets = entry.get("assets") if isinstance(entry.get("assets"), dict) else {}
        header_img = (
            str(
                assets.get("banner600")
                or assets.get("banner400")
                or assets.get("banner300")
                or assets.get("boxart")
                or ""
            ).strip()
            or None
        )

        history_low: Optional[Dict[str, Any]] = None
        if isinstance(raw_deal, dict):
            hl_amount, hl_cents, hl_curr = _parse_itad_money(raw_deal.get("historyLow"))
            if hl_cents is not None:
                history_low = {
                    "priceAmount": hl_amount,
                    "priceCents": hl_cents,
                    "currency": hl_curr or deal_summary.get("currency") or "USD",
                }

        items.append(
            {
                "itadId": gid,
                "slug": str(entry.get("slug") or "").strip() or None,
                "title": title,
                "type": str(entry.get("type") or "").strip() or None,
                "headerImage": header_img,
                "deal": deal_summary,
                "historyLow": history_low,
            }
        )

    next_offset = max(0, _to_int(data.get("nextOffset"), len(raw_list)) or 0)
    has_more = bool(data.get("hasMore"))
    return {
        "nextOffset": next_offset,
        "hasMore": has_more,
        "items": items,
    }


def parse_metacritic_response(app_id: int, data: Any) -> Dict[str, Any]:
    """Extract Metacritic score and URL from Steam appdetails filters=metacritic payload."""
    if not isinstance(data, dict):
        return {"score": None, "url": None, "loaded": True}
    entry = data.get(str(app_id))
    if not isinstance(entry, dict) or not entry.get("success"):
        return {"score": None, "url": None, "loaded": True}
    app_data = entry.get("data")
    if not isinstance(app_data, dict):
        return {"score": None, "url": None, "loaded": True}
    mc = app_data.get("metacritic")
    if not isinstance(mc, dict):
        return {"score": None, "url": None, "loaded": True}
    score = _to_int(mc.get("score"))
    if score is not None and (score < 0 or score > 100):
        score = None
    url = str(mc.get("url") or "").strip() or None
    return {"score": score, "url": url, "loaded": True}


def _build_ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _decompress_http_body(raw: bytes, content_encoding: str) -> bytes:
    if not raw or not content_encoding:
        return raw
    enc = content_encoding.strip().lower()
    if "gzip" in enc:
        try:
            return gzip.decompress(raw)
        except Exception:
            return raw
    if "deflate" in enc:
        try:
            return zlib.decompress(raw)
        except zlib.error:
            try:
                return zlib.decompress(raw, -zlib.MAX_WBITS)
            except Exception:
                return raw
    return raw


class _HttpConnectionPool:
    """Thread-safe HTTP/HTTPS keep-alive connection pool with transparent gzip/deflate."""

    def __init__(
        self,
        ssl_ctx: ssl.SSLContext,
        timeout: float = REQUEST_TIMEOUT_SECONDS,
        max_per_host: int = HTTP_POOL_MAX_PER_HOST,
        idle_ttl: float = HTTP_POOL_IDLE_TTL_SECONDS,
    ) -> None:
        self._ssl_ctx = ssl_ctx
        self._timeout = timeout
        self._max_per_host = max_per_host
        self._idle_ttl = idle_ttl
        self._lock = threading.Lock()
        self._pools: Dict[
            Tuple[str, str, int],
            collections.deque[Tuple[http.client.HTTPConnection, float]],
        ] = {}

    def _borrow(self, key: Tuple[str, str, int]) -> Tuple[http.client.HTTPConnection, bool]:
        now = time.monotonic()
        with self._lock:
            bucket = self._pools.get(key)
            while bucket:
                conn, last_used = bucket.pop()
                if (now - last_used) <= self._idle_ttl and conn.sock is not None:
                    return conn, True
                try:
                    conn.close()
                except Exception:
                    pass
        scheme, host, port = key
        if scheme == "https":
            return (
                http.client.HTTPSConnection(
                    host, port, timeout=self._timeout, context=self._ssl_ctx
                ),
                False,
            )
        return http.client.HTTPConnection(host, port, timeout=self._timeout), False

    def _release(self, key: Tuple[str, str, int], conn: http.client.HTTPConnection) -> None:
        if conn.sock is None:
            try:
                conn.close()
            except Exception:
                pass
            return
        now = time.monotonic()
        evicted: Optional[http.client.HTTPConnection] = None
        with self._lock:
            bucket = self._pools.setdefault(key, collections.deque())
            if len(bucket) >= self._max_per_host:
                evicted, _ = bucket.popleft()
            bucket.append((conn, now))
        if evicted is not None:
            try:
                evicted.close()
            except Exception:
                pass

    def close_all(self) -> None:
        with self._lock:
            all_buckets = list(self._pools.values())
            self._pools.clear()
        for bucket in all_buckets:
            while bucket:
                conn, _ = bucket.popleft()
                try:
                    conn.close()
                except Exception:
                    pass

    def request(
        self,
        method: str,
        url: str,
        body: Optional[bytes] = None,
        headers: Optional[Dict[str, str]] = None,
        max_redirects: int = 5,
    ) -> bytes:
        current_url = url
        current_method = method.upper()
        current_body = body

        for _ in range(max_redirects + 1):
            parsed = urllib.parse.urlsplit(current_url)
            scheme = (parsed.scheme or "https").lower()
            host = parsed.hostname or ""
            if not host:
                raise urllib.error.URLError(f"Invalid URL: {current_url}")
            port = parsed.port or (443 if scheme == "https" else 80)
            target = parsed.path or "/"
            if parsed.query:
                target = f"{target}?{parsed.query}"

            req_headers: Dict[str, str] = {
                "User-Agent": BROWSER_USER_AGENT,
                "Accept-Encoding": "gzip, deflate",
                "Connection": "keep-alive",
            }
            if headers:
                req_headers.update(headers)
            if current_body is not None and not any(
                k.lower() == "content-length" for k in req_headers
            ):
                req_headers["Content-Length"] = str(len(current_body))

            key = (scheme, host, port)
            last_exc: Optional[Exception] = None
            resp: Optional[http.client.HTTPResponse] = None
            raw = b""
            conn: Optional[http.client.HTTPConnection] = None

            for attempt in range(2):
                conn, reused = self._borrow(key)
                try:
                    conn.request(
                        current_method,
                        target,
                        body=current_body,
                        headers=req_headers,
                    )
                    resp = conn.getresponse()
                    raw = resp.read()
                    last_exc = None
                    break
                except (
                    http.client.RemoteDisconnected,
                    http.client.BadStatusLine,
                    http.client.CannotSendRequest,
                    ConnectionResetError,
                    BrokenPipeError,
                    OSError,
                ) as exc:
                    last_exc = exc
                    try:
                        conn.close()
                    except Exception:
                        pass
                    conn = None
                    if reused and attempt == 0:
                        continue
                    raise

            if last_exc is not None or resp is None or conn is None:
                raise last_exc or urllib.error.URLError(f"Request failed for {current_url}")

            status = resp.status
            reason = resp.reason
            resp_headers = resp.headers
            should_close = bool(
                resp.will_close
                or str(resp_headers.get("Connection") or "").lower() == "close"
            )
            if should_close:
                try:
                    conn.close()
                except Exception:
                    pass
            else:
                self._release(key, conn)

            if status in (301, 302, 303, 307, 308):
                location = resp_headers.get("Location")
                if location:
                    current_url = urllib.parse.urljoin(current_url, location)
                    if status == 303 or (status in (301, 302) and current_method == "POST"):
                        current_method = "GET"
                        current_body = None
                    continue

            raw = _decompress_http_body(raw, str(resp_headers.get("Content-Encoding") or ""))
            if status >= 400:
                raise urllib.error.HTTPError(
                    current_url,
                    status,
                    reason,
                    resp_headers,
                    io.BytesIO(raw),
                )
            return raw

        raise urllib.error.URLError(f"Too many redirects for {url}")


class Plugin:
    """Decky Loader backend for Wishlist Browser."""

    def __init__(self) -> None:
        self._settings_lock = threading.Lock()
        self._db_lock = threading.Lock()
        self._mem_lock = threading.Lock()
        self._hltb_init_lock = threading.Lock()
        self._db_conn: Optional[sqlite3.Connection] = None
        self._ssl_ctx = _build_ssl_context()
        self._http_pool = _HttpConnectionPool(self._ssl_ctx)
        self._io_pool = concurrent.futures.ThreadPoolExecutor(
            max_workers=12, thread_name_prefix="dwb-io"
        )
        self._hltb_config: Optional[Tuple[str, Optional[str], float]] = None
        self._hltb_token: Optional[Tuple[str, Optional[str], Optional[Any], float]] = None
        self._itad_shops_cache: Dict[str, Tuple[List[Dict[str, Any]], float]] = {}
        self._itad_hot_deals_cache: Dict[str, Tuple[Dict[str, Any], float]] = {}
        self._store_mem: Dict[Tuple[int, str], Tuple[Dict[str, Any], float]] = {}
        self._itad_id_mem: Dict[int, Tuple[Optional[str], float]] = {}
        self._itad_rev_mem: Dict[str, Tuple[List[int], float]] = {}
        self._itad_ov_mem: Dict[Tuple[int, str], Tuple[Dict[str, Any], float]] = {}
        self._hltb_mem: Dict[int, Tuple[Dict[str, Any], float]] = {}
        self._mc_mem: Dict[int, Tuple[Dict[str, Any], float]] = {}
        self._game_prices_mem: Dict[Tuple[int, str], Tuple[List[Dict[str, Any]], float]] = {}
        self._wishlist_mem: Dict[str, Tuple[List[Dict[str, Any]], float]] = {}
        self._ignored_mem: Optional[set[int]] = None
        self._inflight_wishlist: Dict[Tuple[Any, ...], asyncio.Task[Dict[str, Any]]] = {}
        self._hltb_rate_limit_until = 0.0
        self._steam_rate_limit_until = 0.0
        self._last_error: Optional[str] = None
        self._settings: Dict[str, Any] = dict(DEFAULT_SETTINGS)
        self._key_setup_lock = threading.Lock()
        self._key_setup_server: Optional[http.server.ThreadingHTTPServer] = None
        self._key_setup_url: Optional[str] = None
        self._key_setup_token: Optional[str] = None
        self._key_setup_expires_at: float = 0.0
        self._key_setup_saved = False
        self._key_setup_error: Optional[str] = None

        settings_dir = Path(getattr(decky, "DECKY_PLUGIN_SETTINGS_DIR", "."))
        runtime_dir = Path(getattr(decky, "DECKY_PLUGIN_RUNTIME_DIR", "."))
        self.settings_path = settings_dir / "settings.json"
        self.db_path = runtime_dir / "wishlist_cache.db"

        self._ensure_initialized()

    def _ensure_initialized(self) -> None:
        self.settings_path.parent.mkdir(parents=True, exist_ok=True)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._load_settings_from_disk()
        self._init_db()

    def _load_settings_from_disk(self) -> None:
        if self.settings_path.exists():
            try:
                raw = json.loads(self.settings_path.read_text(encoding="utf-8"))
                self._settings = validate_settings(raw)
                return
            except Exception as exc:
                decky.logger.warning(f"Failed to load settings.json, using defaults: {exc}")
        self._settings = dict(DEFAULT_SETTINGS)

    def _save_settings_to_disk(self) -> None:
        self.settings_path.parent.mkdir(parents=True, exist_ok=True)
        self.settings_path.write_text(
            json.dumps(self._settings, indent=2),
            encoding="utf-8",
        )

    def _init_db(self) -> None:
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
            conn.commit()
            self._db_conn = conn

    def _preload_l1_cache_sync(self) -> None:
        """Warm L1 in-memory caches from SQLite on startup so first RPC avoids disk I/O."""
        now = time.time()
        store_rows: List[Tuple[int, str, str, float]] = []
        itad_id_rows: List[Tuple[int, str, float]] = []
        itad_rev_rows: List[Tuple[str, str, float]] = []
        itad_ov_rows: List[Tuple[int, str, str, float]] = []
        hltb_rows: List[Tuple[int, str, float, int]] = []
        mc_rows: List[Tuple[int, Optional[int], Optional[str], float]] = []
        ignored_rows: List[Tuple[int]] = []
        hltb_cfg_row: Optional[Tuple[str, float]] = None

        with self._db_lock:
            if self._db_conn is None:
                return
            try:
                store_rows = self._db_conn.execute(
                    "SELECT app_id, country, payload, fetched_at FROM store_items WHERE fetched_at >= ?",
                    (now - STORE_CACHE_TTL_SECONDS,),
                ).fetchall()
                itad_id_rows = self._db_conn.execute(
                    "SELECT app_id, itad_id, fetched_at FROM itad_ids WHERE fetched_at >= ?",
                    (now - ITAD_ID_CACHE_TTL_SECONDS,),
                ).fetchall()
                itad_rev_rows = self._db_conn.execute(
                    "SELECT itad_id, app_ids, fetched_at FROM itad_reverse_ids WHERE fetched_at >= ?",
                    (now - ITAD_ID_CACHE_TTL_SECONDS,),
                ).fetchall()
                itad_ov_rows = self._db_conn.execute(
                    "SELECT app_id, country, payload, fetched_at FROM itad_overview WHERE fetched_at >= ?",
                    (now - ITAD_OVERVIEW_TTL_SECONDS,),
                ).fetchall()
                hltb_rows = self._db_conn.execute(
                    "SELECT app_id, payload, fetched_at, schema_version FROM hltb_cache WHERE schema_version = ?",
                    (HLTB_SCHEMA_VERSION,),
                ).fetchall()
                mc_rows = self._db_conn.execute(
                    "SELECT app_id, score, url, fetched_at FROM metacritic_cache WHERE fetched_at >= ?",
                    (now - METACRITIC_CACHE_TTL_SECONDS,),
                ).fetchall()
                ignored_rows = self._db_conn.execute("SELECT app_id FROM ignored_apps").fetchall()
                hltb_cfg_row = self._db_conn.execute(
                    "SELECT value, fetched_at FROM kv_cache WHERE key = 'hltb_config'",
                ).fetchone()
            except Exception as exc:
                decky.logger.warning(f"L1 cache preload skipped: {exc}")
                return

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

        with self._mem_lock:
            for k, v in store_mem.items():
                self._store_mem.setdefault(k, v)
            for k, v in itad_id_mem.items():
                self._itad_id_mem.setdefault(k, v)
            for k, v in itad_rev_mem.items():
                self._itad_rev_mem.setdefault(k, v)
            for k, v in itad_ov_mem.items():
                self._itad_ov_mem.setdefault(k, v)
            for k, v in hltb_mem.items():
                self._hltb_mem.setdefault(k, v)
            for k, v in mc_mem.items():
                self._mc_mem.setdefault(k, v)
            if self._ignored_mem is None:
                self._ignored_mem = ignored_set

        if hltb_cfg_row is not None and (now - float(hltb_cfg_row[1])) <= HLTB_CONFIG_TTL_SECONDS:
            try:
                cfg = json.loads(str(hltb_cfg_row[0]))
                s_url = str(cfg.get("searchUrl") or "")
                i_url = str(cfg.get("initUrl") or "") or None
                if s_url.startswith("https://") and self._hltb_config is None:
                    self._hltb_config = (s_url, i_url, float(hltb_cfg_row[1]))
            except Exception:
                pass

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
        with self._db_lock:
            if self._db_conn is not None:
                try:
                    self._db_conn.close()
                except Exception:
                    pass
                self._db_conn = None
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
            self._settings = validate_settings(merged)
            self._save_settings_to_disk()
            return dict(self._settings)

    async def reset_settings(self) -> Dict[str, Any]:
        with self._settings_lock:
            self._settings = dict(DEFAULT_SETTINGS)
            self._save_settings_to_disk()
            return dict(self._settings)

    # ------------------------------------------------------------------
    # Low-level HTTP helpers (overridable/mockable in tests)
    # ------------------------------------------------------------------

    def _http_get_text(
        self, url: str, headers: Optional[Dict[str, str]] = None
    ) -> str:
        raw = self._http_pool.request(
            "GET",
            url,
            headers={"Accept": "*/*", **(headers or {})},
        )
        return raw.decode("utf-8", errors="replace")

    def _http_get_json(self, url: str, headers: Optional[Dict[str, str]] = None) -> Any:
        raw = self._http_get_text(
            url,
            headers={"Accept": "application/json", **(headers or {})},
        )
        return json.loads(raw)

    def _http_post_json(
        self, url: str, body: Any, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        encoded = json.dumps(body, separators=(",", ":")).encode("utf-8")
        raw = self._http_pool.request(
            "POST",
            url,
            body=encoded,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                **(headers or {}),
            },
        )
        return json.loads(raw.decode("utf-8", errors="replace"))

    # ------------------------------------------------------------------
    # SQLite + L1 Memory Cache Helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _chunk_list(items: List[Any], size: int = SQLITE_IN_CHUNK_SIZE) -> List[List[Any]]:
        return [items[i : i + size] for i in range(0, len(items), size)]

    def _read_kv_cache(self, key: str, ttl: float) -> Optional[str]:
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

    def _write_kv_cache(self, key: str, value: str) -> None:
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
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
            self._db_conn.commit()

    def _read_store_cache(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        missing: List[int] = []

        with self._mem_lock:
            for aid in app_ids:
                entry = self._store_mem.get((aid, country))
                if entry is not None and (now - entry[1]) <= STORE_CACHE_TTL_SECONDS:
                    found[aid] = entry[0]
                else:
                    missing.append(aid)

        if not missing:
            return found

        db_hits: List[Tuple[int, Dict[str, Any], float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self._chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT app_id, payload, fetched_at FROM store_items "
                    f"WHERE country = ? AND app_id IN ({placeholders})",
                    [country, *chunk],
                ).fetchall()
                for app_id, payload_str, fetched_at in rows:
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
                for aid_int, parsed, ts in db_hits:
                    self._store_mem[(aid_int, country)] = (parsed, ts)

        return found

    def _write_store_cache(self, items: List[Dict[str, Any]], country: str) -> None:
        if not items:
            return
        now = time.time()
        with self._mem_lock:
            for item in items:
                self._store_mem[(int(item["appId"]), country)] = (item, now)
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.executemany(
                """
                INSERT INTO store_items(app_id, country, payload, fetched_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(app_id, country) DO UPDATE SET
                    payload = excluded.payload,
                    fetched_at = excluded.fetched_at
                """,
                [
                    (int(item["appId"]), country, json.dumps(item, separators=(",", ":")), now)
                    for item in items
                ],
            )
            self._db_conn.commit()

    def _read_itad_id_cache(self, app_ids: List[int]) -> Dict[int, Optional[str]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Optional[str]] = {}
        missing: List[int] = []

        with self._mem_lock:
            for aid in app_ids:
                entry = self._itad_id_mem.get(aid)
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
            for chunk in self._chunk_list(missing):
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
                for aid_int, val, ts in db_hits:
                    self._itad_id_mem[aid_int] = (val, ts)

        return found

    def _write_itad_id_cache(self, mapping: Dict[int, Optional[str]]) -> None:
        if not mapping:
            return
        now = time.time()
        with self._mem_lock:
            for aid, gid in mapping.items():
                self._itad_id_mem[int(aid)] = (gid or None, now)
        with self._db_lock:
            if self._db_conn is None:
                return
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
            self._db_conn.commit()

    def _read_itad_reverse_id_cache(self, itad_ids: List[str]) -> Dict[str, List[int]]:
        if not itad_ids:
            return {}
        now = time.time()
        found: Dict[str, List[int]] = {}
        missing: List[str] = []

        with self._mem_lock:
            for gid in itad_ids:
                entry = self._itad_rev_mem.get(gid)
                if entry is not None:
                    aids, ts = entry
                    ttl = ITAD_ID_CACHE_TTL_SECONDS if aids else ITAD_MISS_TTL_SECONDS
                    if (now - ts) <= ttl:
                        found[gid] = list(aids)
                        continue
                missing.append(gid)

        if not missing:
            return found

        db_hits: List[Tuple[str, List[int], float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self._chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT itad_id, app_ids, fetched_at FROM itad_reverse_ids "
                    f"WHERE itad_id IN ({placeholders})",
                    chunk,
                ).fetchall()
                for gid, app_ids_str, fetched_at in rows:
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
                for gid, aids, ts in db_hits:
                    self._itad_rev_mem[gid] = (list(aids), ts)

        return found

    def _write_itad_reverse_id_cache(self, mapping: Dict[str, List[int]]) -> None:
        if not mapping:
            return
        now = time.time()
        with self._mem_lock:
            for gid, aids in mapping.items():
                self._itad_rev_mem[gid] = (list(aids), now)
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.executemany(
                """
                INSERT INTO itad_reverse_ids(itad_id, app_ids, fetched_at)
                VALUES (?, ?, ?)
                ON CONFLICT(itad_id) DO UPDATE SET
                    app_ids = excluded.app_ids,
                    fetched_at = excluded.fetched_at
                """,
                [
                    (gid, json.dumps(aids, separators=(",", ":")), now)
                    for gid, aids in mapping.items()
                ],
            )
            self._db_conn.commit()

    def _read_itad_overview_cache(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        missing: List[int] = []

        with self._mem_lock:
            for aid in app_ids:
                entry = self._itad_ov_mem.get((aid, country))
                if entry is not None and (now - entry[1]) <= ITAD_OVERVIEW_TTL_SECONDS:
                    found[aid] = entry[0]
                else:
                    missing.append(aid)

        if not missing:
            return found

        db_hits: List[Tuple[int, Dict[str, Any], float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return found
            for chunk in self._chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT app_id, payload, fetched_at FROM itad_overview "
                    f"WHERE country = ? AND app_id IN ({placeholders})",
                    [country, *chunk],
                ).fetchall()
                for app_id, payload_str, fetched_at in rows:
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
                for aid_int, parsed, ts in db_hits:
                    self._itad_ov_mem[(aid_int, country)] = (parsed, ts)

        return found

    def _write_itad_overview_cache(
        self, items: Dict[int, Dict[str, Any]], country: str
    ) -> None:
        if not items:
            return
        now = time.time()
        with self._mem_lock:
            for aid, payload in items.items():
                self._itad_ov_mem[(int(aid), country)] = (payload, now)
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.executemany(
                """
                INSERT INTO itad_overview(app_id, country, payload, fetched_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(app_id, country) DO UPDATE SET
                    payload = excluded.payload,
                    fetched_at = excluded.fetched_at
                """,
                [
                    (int(aid), country, json.dumps(payload, separators=(",", ":")), now)
                    for aid, payload in items.items()
                ],
            )
            self._db_conn.commit()

    def _read_hltb_cache_batch(
        self, app_ids: List[int]
    ) -> Dict[int, Tuple[Dict[str, Any], bool]]:
        if not app_ids:
            return {}
        now = time.time()
        result: Dict[int, Tuple[Dict[str, Any], bool]] = {}
        missing: List[int] = []

        with self._mem_lock:
            for aid in app_ids:
                entry = self._hltb_mem.get(aid)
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

        db_hits: List[Tuple[int, Dict[str, Any], float]] = []
        with self._db_lock:
            if self._db_conn is None:
                return result
            for chunk in self._chunk_list(missing):
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT app_id, payload, fetched_at, schema_version FROM hltb_cache "
                    f"WHERE app_id IN ({placeholders})",
                    chunk,
                ).fetchall()
                for app_id, payload_str, fetched_at, schema_ver in rows:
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
                for aid_int, parsed, ts in db_hits:
                    self._hltb_mem[aid_int] = (parsed, ts)

        return result

    def _write_hltb_cache_batch(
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
        with self._mem_lock:
            for aid, to_store in mem_updates:
                self._hltb_mem[aid] = (to_store, now)
        with self._db_lock:
            if self._db_conn is None:
                return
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
            self._db_conn.commit()

    def _write_hltb_cache(
        self, app_id: int, game_name: str, payload: Dict[str, Any]
    ) -> None:
        self._write_hltb_cache_batch([(app_id, game_name, payload)])

    def _read_metacritic_cache_batch(
        self, app_ids: List[int]
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        missing: List[int] = []

        with self._mem_lock:
            for aid in app_ids:
                entry = self._mc_mem.get(aid)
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
            for chunk in self._chunk_list(missing):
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
                for aid_int, parsed, ts in db_hits:
                    self._mc_mem[aid_int] = (parsed, ts)

        return found

    def _write_metacritic_cache_batch(
        self, entries: List[Tuple[int, Optional[int], Optional[str]]]
    ) -> None:
        if not entries:
            return
        now = time.time()
        rows_to_insert: List[Tuple[int, Optional[int], Optional[str], float]] = []
        with self._mem_lock:
            for app_id, score, url in entries:
                if app_id <= 0:
                    continue
                self._mc_mem[app_id] = (
                    {"score": score, "url": url, "loaded": True},
                    now,
                )
                rows_to_insert.append((app_id, score, url, now))
        if not rows_to_insert:
            return
        with self._db_lock:
            if self._db_conn is None:
                return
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
            self._db_conn.commit()

    def _write_metacritic_cache(
        self, app_id: int, score: Optional[int], url: Optional[str]
    ) -> None:
        self._write_metacritic_cache_batch([(app_id, score, url)])

    def _fetch_metacritic_sync(
        self, app_id: int, write_cache: bool = True
    ) -> Tuple[Dict[str, Any], bool]:
        if app_id <= 0 or time.time() < self._steam_rate_limit_until:
            return {"score": None, "url": None, "loaded": False}, False
        url = (
            f"https://store.steampowered.com/api/appdetails"
            f"?appids={app_id}&filters=metacritic"
        )
        try:
            data = self._http_get_json(url)
            parsed = parse_metacritic_response(app_id, data)
            if write_cache:
                self._write_metacritic_cache(app_id, parsed["score"], parsed["url"])
            return parsed, True
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                self._steam_rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
                return {"score": None, "url": None, "loaded": False}, False
            if exc.code in (400, 404):
                if write_cache:
                    self._write_metacritic_cache(app_id, None, None)
                return {"score": None, "url": None, "loaded": True}, True
            return {"score": None, "url": None, "loaded": False}, False
        except Exception as exc:
            decky.logger.info(f"Metacritic lookup failed for app {app_id}: {exc}")
            return {"score": None, "url": None, "loaded": False}, False

    # ------------------------------------------------------------------
    # Steam Wishlist & StoreBrowse Fetchers
    # ------------------------------------------------------------------

    def _fetch_steam_wishlist_sync(
        self, steam_id: str, force_refresh: bool = False
    ) -> Tuple[List[Dict[str, Any]], Optional[str]]:
        if not STEAMID64_RE.match(steam_id):
            return [], "Invalid or missing SteamID64"
        now = time.time()
        if not force_refresh:
            with self._mem_lock:
                cached = self._wishlist_mem.get(steam_id)
                if cached is not None and (now - cached[1]) <= WISHLIST_MEM_TTL_SECONDS:
                    return list(cached[0]), None
        url = (
            "https://api.steampowered.com/IWishlistService/GetWishlist/v1/"
            f"?steamid={urllib.parse.quote(steam_id)}"
        )
        try:
            data = self._http_get_json(url)
            parsed = parse_wishlist_response(data)
            if parsed:
                with self._mem_lock:
                    self._wishlist_mem[steam_id] = (list(parsed), time.time())
            return parsed, None
        except urllib.error.HTTPError as exc:
            return [], f"Steam wishlist HTTP {exc.code}"
        except Exception as exc:
            return [], f"Steam wishlist fetch failed: {exc}"

    def _fetch_store_browse_chunk_sync(
        self, chunk: List[int], country: str
    ) -> List[Dict[str, Any]]:
        input_payload = {
            "ids": [{"appid": int(aid)} for aid in chunk],
            "context": {
                "language": "english",
                "country_code": country,
            },
            "data_request": {
                "include_assets": True,
                "include_release": True,
                "include_platforms": True,
                "include_reviews": True,
                "include_basic_info": True,
                "include_tag_count": 5,
            },
        }
        encoded = urllib.parse.quote(json.dumps(input_payload, separators=(",", ":")))
        url = f"https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json={encoded}"
        try:
            resp = self._http_get_json(url)
            raw_items = (resp.get("response") or {}).get("store_items") or []
            parsed_chunk: List[Dict[str, Any]] = []
            for raw_item in raw_items:
                if not isinstance(raw_item, dict):
                    continue
                parsed = parse_store_browse_item(raw_item, country)
                if parsed["appId"] > 0:
                    parsed_chunk.append(parsed)
            return parsed_chunk
        except Exception as exc:
            decky.logger.warning(f"IStoreBrowseService batch failed: {exc}")
            return []

    def _fetch_store_browse_batch_sync(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        chunks = [app_ids[idx : idx + 50] for idx in range(0, len(app_ids), 50)]
        all_parsed: List[Dict[str, Any]] = []

        if len(chunks) == 1:
            all_parsed = self._fetch_store_browse_chunk_sync(chunks[0], country)
        else:
            futures = [
                self._io_pool.submit(self._fetch_store_browse_chunk_sync, chunk, country)
                for chunk in chunks
            ]
            for fut in futures:
                try:
                    all_parsed.extend(fut.result())
                except Exception as exc:
                    decky.logger.warning(f"IStoreBrowseService worker failed: {exc}")

        if all_parsed:
            self._write_store_cache(all_parsed, country)

        return {item["appId"]: item for item in all_parsed}

    # ------------------------------------------------------------------
    # IsThereAnyDeal Fetchers
    # ------------------------------------------------------------------

    def _lookup_itad_ids_chunk_sync(self, chunk: List[int]) -> Dict[int, Optional[str]]:
        body = [f"app/{aid}" for aid in chunk]
        try:
            resp = self._http_post_json(
                "https://api.isthereanydeal.com/lookup/id/shop/61/v1",
                body,
            )
            if isinstance(resp, dict):
                chunk_map: Dict[int, Optional[str]] = {}
                for aid in chunk:
                    val = resp.get(f"app/{aid}")
                    chunk_map[aid] = str(val).strip() if val else None
                return chunk_map
        except Exception as exc:
            decky.logger.info(f"ITAD lookup failed: {exc}")
        return {}

    def _lookup_itad_ids_sync(self, app_ids: List[int]) -> Dict[int, Optional[str]]:
        if not app_ids:
            return {}
        cached = self._read_itad_id_cache(app_ids)
        missing = [aid for aid in app_ids if aid not in cached]
        resolved = dict(cached)
        if not missing:
            return resolved

        chunks = [missing[idx : idx + 200] for idx in range(0, len(missing), 200)]
        fetched_all: Dict[int, Optional[str]] = {}
        if len(chunks) == 1:
            fetched_all = self._lookup_itad_ids_chunk_sync(chunks[0])
        else:
            futures = [
                self._io_pool.submit(self._lookup_itad_ids_chunk_sync, chunk)
                for chunk in chunks
            ]
            for fut in futures:
                try:
                    fetched_all.update(fut.result())
                except Exception as exc:
                    decky.logger.info(f"ITAD lookup worker failed: {exc}")

        if fetched_all:
            self._write_itad_id_cache(fetched_all)
            resolved.update(fetched_all)

        return resolved

    def _lookup_steam_ids_chunk_sync(self, chunk: List[str]) -> Dict[str, List[int]]:
        try:
            resp = self._http_post_json(
                "https://api.isthereanydeal.com/lookup/shop/61/id/v1",
                chunk,
            )
            if isinstance(resp, dict):
                return {
                    gid: extract_steam_app_ids_from_shop_ids(resp.get(gid))
                    for gid in chunk
                }
        except Exception as exc:
            decky.logger.info(f"ITAD reverse Steam ID lookup failed: {exc}")
        return {}

    def _lookup_steam_ids_from_itad_sync(self, itad_ids: List[str]) -> Dict[str, List[int]]:
        clean_ids: List[str] = []
        seen: set[str] = set()
        for raw_gid in itad_ids:
            gid = str(raw_gid or "").strip()
            if gid and gid not in seen:
                seen.add(gid)
                clean_ids.append(gid)
        if not clean_ids:
            return {}

        cached = self._read_itad_reverse_id_cache(clean_ids)
        missing = [gid for gid in clean_ids if gid not in cached]
        resolved = dict(cached)
        if not missing:
            return resolved

        chunks = [missing[idx : idx + 200] for idx in range(0, len(missing), 200)]
        fetched_rev: Dict[str, List[int]] = {}
        if len(chunks) == 1:
            fetched_rev = self._lookup_steam_ids_chunk_sync(chunks[0])
        else:
            futures = [
                self._io_pool.submit(self._lookup_steam_ids_chunk_sync, chunk)
                for chunk in chunks
            ]
            for fut in futures:
                try:
                    fetched_rev.update(fut.result())
                except Exception as exc:
                    decky.logger.info(f"ITAD reverse Steam ID worker failed: {exc}")

        if fetched_rev:
            self._write_itad_reverse_id_cache(fetched_rev)
            forward_cache: Dict[int, Optional[str]] = {}
            for gid, aids in fetched_rev.items():
                resolved[gid] = aids
                for aid in aids:
                    forward_cache[aid] = gid
            if forward_cache:
                self._write_itad_id_cache(forward_cache)

        return resolved

    def _fetch_itad_overview_sync(
        self,
        app_to_itad: Dict[int, Optional[str]],
        country: str,
        api_key: str,
        force_refresh: bool,
        shops: Optional[List[int]] = None,
        drm_filter: str = "all",
    ) -> Tuple[Dict[int, Dict[str, Any]], Optional[str]]:
        if not api_key:
            return {}, None

        valid_pairs = [(aid, gid) for aid, gid in app_to_itad.items() if gid]
        if not valid_pairs:
            return {}, None

        clean_shops = sorted({int(s) for s in (shops or []) if isinstance(s, int) and s > 0})
        cache_scope = build_itad_cache_scope(country, clean_shops, drm_filter)

        cached = (
            {}
            if force_refresh
            else self._read_itad_overview_cache([aid for aid, _ in valid_pairs], cache_scope)
        )
        results = dict(cached)
        missing_pairs = [(aid, gid) for aid, gid in valid_pairs if aid not in cached]
        if not missing_pairs:
            return results, None

        itad_to_app = {gid: aid for aid, gid in missing_pairs if gid}
        shops_qs = (
            f"&shops={urllib.parse.quote(','.join(str(s) for s in clean_shops))}"
            if clean_shops
            else ""
        )
        url = (
            "https://api.isthereanydeal.com/games/overview/v2"
            f"?country={urllib.parse.quote(country)}{shops_qs}&key={urllib.parse.quote(api_key)}"
        )
        abort_event = threading.Event()

        def _fetch_chunk(
            chunk: List[Tuple[int, Optional[str]]],
        ) -> Tuple[Dict[int, Dict[str, Any]], Optional[str]]:
            if abort_event.is_set():
                return {}, None
            gids = [gid for _, gid in chunk if gid]
            try:
                resp = self._http_post_json(url, gids)
                chunk_parsed: Dict[int, Dict[str, Any]] = {}
                for raw_entry in (resp.get("prices") or []) if isinstance(resp, dict) else []:
                    parsed = parse_itad_overview_item(raw_entry)
                    if drm_filter != "all" and not matches_itad_drm_filter(
                        parsed.get("current"), drm_filter
                    ):
                        parsed["current"] = None
                    gid = parsed.get("itadId")
                    if gid and gid in itad_to_app:
                        aid = itad_to_app[gid]
                        chunk_parsed[aid] = parsed
                for aid, gid in chunk:
                    if aid not in chunk_parsed:
                        chunk_parsed[aid] = {
                            "itadId": gid,
                            "itadUrl": None,
                            "bundledCount": 0,
                            "current": None,
                            "lowest": None,
                        }
                return chunk_parsed, None
            except urllib.error.HTTPError as exc:
                if exc.code in (401, 403):
                    abort_event.set()
                    return {}, "Invalid IsThereAnyDeal API key (HTTP 401/403)."
                if exc.code == 429:
                    abort_event.set()
                    return {}, "IsThereAnyDeal rate limit reached; try again shortly."
                return {}, f"IsThereAnyDeal error (HTTP {exc.code})."
            except Exception as exc:
                return {}, f"IsThereAnyDeal request failed: {exc}"

        chunks = [missing_pairs[idx : idx + 200] for idx in range(0, len(missing_pairs), 200)]
        itad_error: Optional[str] = None
        new_entries: Dict[int, Dict[str, Any]] = {}

        if len(chunks) == 1:
            chunk_parsed, itad_error = _fetch_chunk(chunks[0])
            new_entries.update(chunk_parsed)
        else:
            futures = [self._io_pool.submit(_fetch_chunk, chunk) for chunk in chunks]
            for fut in futures:
                chunk_parsed, err = fut.result()
                if chunk_parsed:
                    new_entries.update(chunk_parsed)
                if err and not itad_error:
                    itad_error = err

        if new_entries:
            self._write_itad_overview_cache(new_entries, cache_scope)
            results.update(new_entries)

        return results, itad_error

    # ------------------------------------------------------------------
    # HowLongToBeat Fetcher (Dynamic Next.js Endpoint Discovery + Token)
    # ------------------------------------------------------------------

    def _discover_hltb_config_sync(self, force_refresh: bool = False) -> Tuple[str, Optional[str]]:
        if not force_refresh and self._hltb_config is not None:
            search_url, init_url, fetched_at = self._hltb_config
            if (time.time() - fetched_at) < HLTB_CONFIG_TTL_SECONDS:
                return search_url, init_url

        with self._hltb_init_lock:
            if not force_refresh and self._hltb_config is not None:
                search_url, init_url, fetched_at = self._hltb_config
                if (time.time() - fetched_at) < HLTB_CONFIG_TTL_SECONDS:
                    return search_url, init_url

            if not force_refresh:
                persisted = self._read_kv_cache("hltb_config", HLTB_CONFIG_TTL_SECONDS)
                if persisted:
                    try:
                        parsed_cfg = json.loads(persisted)
                        s_url = str(parsed_cfg.get("searchUrl") or "")
                        i_url = str(parsed_cfg.get("initUrl") or "") or None
                        if s_url.startswith("https://"):
                            self._hltb_config = (s_url, i_url, time.time())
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

                for wave_start in range(0, len(prioritized), 5):
                    wave = prioritized[wave_start : wave_start + 5]
                    futures = [self._io_pool.submit(_fetch_chunk, c) for c in wave]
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

            self._hltb_config = (search_url, init_url, time.time())
            if discovered_search or discovered_init:
                self._write_kv_cache(
                    "hltb_config",
                    json.dumps(
                        {"searchUrl": search_url, "initUrl": init_url},
                        separators=(",", ":"),
                    ),
                )
            return search_url, init_url

    def _get_hltb_auth_sync(
        self, init_url: str, force_refresh: bool = False
    ) -> Optional[Tuple[str, Optional[str], Optional[Any]]]:
        if not force_refresh and self._hltb_token is not None:
            token, hp_key, hp_val, fetched_at = self._hltb_token
            if (time.time() - fetched_at) < HLTB_TOKEN_TTL_SECONDS:
                return token, hp_key, hp_val

        with self._hltb_init_lock:
            if not force_refresh and self._hltb_token is not None:
                token, hp_key, hp_val, fetched_at = self._hltb_token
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
                    self._hltb_token = (token, hp_key, hp_val, time.time())
                    return token, hp_key, hp_val
            except Exception:
                pass
            return None

    def _query_hltb_sync(self, app_id: int, game_name: str) -> Dict[str, Any]:
        terms = [t for t in normalize_game_title(game_name).split(" ") if t]
        if not terms:
            return parse_hltb_entry(None)

        if time.time() < self._hltb_rate_limit_until:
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
            search_url, init_url = self._discover_hltb_config_sync(force_refresh=force)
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
                auth = self._get_hltb_auth_sync(init_url, force_refresh=force)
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
                if exc.code in (403, 404) and attempt == 0:
                    self._hltb_config = None
                    self._hltb_token = None
                    continue
                if exc.code == 429:
                    self._hltb_rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
                raise

        return parse_hltb_entry(None)

    # ------------------------------------------------------------------
    # Public RPCs
    # ------------------------------------------------------------------

    def _resolve_store_for_ids_sync(
        self, app_ids: List[int], country: str, force_refresh: bool
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        store_map = {} if force_refresh else self._read_store_cache(app_ids, country)
        missing_store_ids = [aid for aid in app_ids if aid not in store_map]
        if missing_store_ids:
            fetched_store = self._fetch_store_browse_batch_sync(missing_store_ids, country)
            store_map.update(fetched_store)
        return store_map

    def _resolve_itad_for_ids_sync(
        self,
        app_ids: List[int],
        country: str,
        api_key: str,
        force_refresh: bool,
        shops: List[int],
        drm_filter: str,
    ) -> Tuple[Dict[int, Optional[str]], Dict[int, Dict[str, Any]], Optional[str]]:
        if not app_ids:
            return {}, {}, None
        try:
            itad_id_map = self._lookup_itad_ids_sync(app_ids)
            if api_key and itad_id_map:
                itad_overview_map, itad_error = self._fetch_itad_overview_sync(
                    itad_id_map,
                    country,
                    api_key,
                    force_refresh,
                    shops,
                    drm_filter,
                )
                return itad_id_map, itad_overview_map, itad_error
            return itad_id_map, {}, None
        except Exception as exc:
            return {}, {}, f"ITAD integration warning: {exc}"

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
                aid = _to_int(raw_id)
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
            with self._mem_lock:
                cached_wl = self._wishlist_mem.get(effective_steam_id)
                if cached_wl is not None:
                    cached_ids = {e["appId"] for e in cached_wl[0]}
                    if cached_ids != seen_client_ids:
                        self._wishlist_mem.pop(effective_steam_id, None)

        # 1. Fetch wishlist entries; when client_app_ids are already known, overlap Store & ITAD
        #    fetches with GetWishlist so the Steam wishlist RTT is completely hidden.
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
                    self._fetch_steam_wishlist_sync,
                    effective_steam_id,
                    force_refresh,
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
                self._fetch_steam_wishlist_sync,
                effective_steam_id,
                force_refresh,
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

        # 2 & 3 & 4. Fetch any remaining Store + ITAD metadata AND read HLTB/MC caches IN PARALLEL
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
                asyncio.to_thread(self._read_hltb_cache_batch, app_ids),
                asyncio.to_thread(self._read_metacritic_cache_batch, app_ids),
            )
            store_map.update(extra_store)
            itad_id_map.update(extra_itad_ids)
            itad_overview_map.update(extra_itad_ov)
            if extra_itad_err and not itad_error:
                itad_error = extra_itad_err
        else:
            hltb_cached, mc_cached = await asyncio.gather(
                asyncio.to_thread(self._read_hltb_cache_batch, app_ids),
                asyncio.to_thread(self._read_metacritic_cache_batch, app_ids),
            )

        hltb_cached_count = 0

        combined: List[Dict[str, Any]] = []
        for idx, aid in enumerate(app_ids):
            wish_meta = merged_map[aid]
            store = store_map.get(aid) or {
                "appId": aid,
                "country": effective_country,
                "name": f"App {aid}",
                "shortDescription": "",
                "headerImage": build_steam_asset_url(None, aid),
                "developers": [],
                "publishers": [],
                "tags": [],
                "isFree": False,
                "priceCents": None,
                "originalPriceCents": None,
                "formattedPrice": "",
                "formattedOriginalPrice": None,
                "discountPct": 0,
                "discountEndDate": None,
                "deckCategory": 0,
                "controllerSupport": "unknown",
                "releaseDate": None,
                "isComingSoon": False,
                "isEarlyAccess": False,
                "releaseText": None,
                "reviewPercent": None,
                "reviewCount": 0,
                "reviewLabel": None,
                "reviewScore": None,
            }

            hltb_entry: Optional[Dict[str, Any]] = None
            if aid in hltb_cached:
                hltb_entry, _ = hltb_cached[aid]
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

    def _fetch_hltb_batch_sync(self, games: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
        capped = games[:20]
        clean_games: List[Tuple[int, str]] = []
        seen_ids: set[int] = set()
        for g in capped:
            if not isinstance(g, dict):
                continue
            aid = _to_int(g.get("appId"))
            name = str(g.get("name") or "").strip()
            if aid and aid > 0 and name and aid not in seen_ids:
                seen_ids.add(aid)
                clean_games.append((aid, name))

        if not clean_games:
            return {}

        cached_map = self._read_hltb_cache_batch([aid for aid, _ in clean_games])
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

        def _worker(
            aid: int, name: str
        ) -> Tuple[int, str, Dict[str, Any], bool]:
            cached = cached_map.get(aid)
            try:
                parsed = self._query_hltb_sync(aid, name)
                return aid, name, parsed, True
            except Exception as exc:
                decky.logger.info(f"HLTB lookup failed for '{name}': {exc}")
                if cached is not None:
                    return aid, name, cached[0], False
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
        if len(to_fetch) == 1:
            aid, name, entry, should_write = _worker(to_fetch[0][0], to_fetch[0][1])
            out[str(aid)] = entry
            if should_write:
                to_write.append((aid, name, entry))
        else:
            sem = threading.Semaphore(HLTB_BATCH_WORKERS)

            def _bounded_worker(aid: int, name: str) -> Tuple[int, str, Dict[str, Any], bool]:
                with sem:
                    return _worker(aid, name)

            futures = [
                self._io_pool.submit(_bounded_worker, aid, name) for aid, name in to_fetch
            ]
            for fut in futures:
                aid, name, entry, should_write = fut.result()
                out[str(aid)] = entry
                if should_write:
                    to_write.append((aid, name, entry))

        if to_write:
            self._write_hltb_cache_batch(to_write)

        return out

    async def fetch_hltb_batch(self, games: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        if not isinstance(games, list) or not games:
            return {"results": {}}
        results = await asyncio.to_thread(self._fetch_hltb_batch_sync, games)
        return {"results": results}

    def _fetch_metacritic_batch_sync(self, app_ids: List[int]) -> Dict[str, Dict[str, Any]]:
        clean_ids: List[int] = []
        seen: set[int] = set()
        for raw_id in app_ids[:20]:
            aid = _to_int(raw_id)
            if aid and aid > 0 and aid not in seen:
                seen.add(aid)
                clean_ids.append(aid)
        if not clean_ids:
            return {}

        cached = self._read_metacritic_cache_batch(clean_ids)
        out: Dict[str, Dict[str, Any]] = {}
        to_fetch: List[int] = []

        for aid in clean_ids:
            if aid in cached:
                out[str(aid)] = cached[aid]
            else:
                to_fetch.append(aid)

        if not to_fetch:
            return out

        to_write: List[Tuple[int, Optional[int], Optional[str]]] = []
        if len(to_fetch) == 1:
            parsed, should_write = self._fetch_metacritic_sync(to_fetch[0], write_cache=False)
            out[str(to_fetch[0])] = parsed
            if should_write:
                to_write.append((to_fetch[0], parsed["score"], parsed["url"]))
        else:
            sem = threading.Semaphore(MC_BATCH_WORKERS)

            def _bounded_mc(aid: int) -> Tuple[int, Dict[str, Any], bool]:
                with sem:
                    parsed, should_write = self._fetch_metacritic_sync(aid, write_cache=False)
                    return aid, parsed, should_write

            futures = [self._io_pool.submit(_bounded_mc, aid) for aid in to_fetch]
            for fut in futures:
                aid, parsed, should_write = fut.result()
                out[str(aid)] = parsed
                if should_write:
                    to_write.append((aid, parsed["score"], parsed["url"]))

        if to_write:
            self._write_metacritic_cache_batch(to_write)

        return out

    async def fetch_metacritic_batch(
        self, app_ids: Optional[List[int]] = None
    ) -> Dict[str, Any]:
        if not isinstance(app_ids, list) or not app_ids:
            return {"results": {}}
        results = await asyncio.to_thread(self._fetch_metacritic_batch_sync, app_ids)
        return {"results": results}

    def _fetch_game_itad_deals_sync(
        self,
        aid: int,
        effective_country: str,
        itad_key: str,
        itad_shops: List[int],
        drm_filter: str,
        cache_scope: str,
    ) -> Tuple[Optional[str], Optional[str], List[Dict[str, Any]], Optional[str]]:
        if aid <= 0:
            return None, None, [], None

        id_map = self._lookup_itad_ids_sync([aid])
        itad_id = id_map.get(aid)
        itad_url: Optional[str] = None
        cached_ov = self._read_itad_overview_cache([aid], cache_scope)
        if aid in cached_ov:
            itad_url = cached_ov[aid].get("itadUrl")

        deals: List[Dict[str, Any]] = []
        itad_error: Optional[str] = None

        if itad_key and itad_id:
            now = time.time()
            with self._mem_lock:
                cached_prices = self._game_prices_mem.get((aid, cache_scope))
            if (
                cached_prices is not None
                and (now - cached_prices[1]) <= GAME_PRICES_TTL_SECONDS
            ):
                deals = list(cached_prices[0])
            else:
                shops_qs = (
                    f"&shops={urllib.parse.quote(','.join(str(s) for s in itad_shops))}"
                    if itad_shops
                    else ""
                )
                url = (
                    "https://api.isthereanydeal.com/games/prices/v3"
                    f"?country={urllib.parse.quote(effective_country)}{shops_qs}&key={urllib.parse.quote(itad_key)}"
                )
                try:
                    raw_prices = self._http_post_json(url, [itad_id])
                    deals = parse_itad_prices_response(raw_prices)
                    if drm_filter != "all":
                        deals = [d for d in deals if matches_itad_drm_filter(d, drm_filter)]
                    with self._mem_lock:
                        self._game_prices_mem[(aid, cache_scope)] = (list(deals), time.time())
                except urllib.error.HTTPError as exc:
                    if exc.code in (401, 403):
                        itad_error = "Invalid IsThereAnyDeal API key (HTTP 401/403)."
                    else:
                        itad_error = f"ITAD prices request failed (HTTP {exc.code})."
                except Exception as exc:
                    itad_error = f"ITAD prices request failed: {exc}"

        return itad_id, itad_url, deals, itad_error

    async def get_game_deals(
        self, app_id: int, country: str = "US", game_name: str = ""
    ) -> Dict[str, Any]:
        aid = _to_int(app_id, 0) or 0
        with self._settings_lock:
            settings = dict(self._settings)
        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_key = settings["itadApiKey"]
        itad_shops = sorted({int(s) for s in (settings.get("itadShops") or []) if isinstance(s, int) and s > 0})
        drm_filter = str(settings.get("itadDrmFilter") or "all")
        cache_scope = build_itad_cache_scope(effective_country, itad_shops, drm_filter)

        # Run ITAD prices, HLTB lookup, and Metacritic lookup in parallel
        itad_task = asyncio.to_thread(
            self._fetch_game_itad_deals_sync,
            aid,
            effective_country,
            itad_key,
            itad_shops,
            drm_filter,
            cache_scope,
        )
        hltb_task = (
            self.fetch_hltb_batch([{"appId": aid, "name": game_name}])
            if (aid > 0 and game_name)
            else None
        )
        mc_task = self.fetch_metacritic_batch([aid]) if aid > 0 else None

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
        clean_offset = max(0, _to_int(offset, 0) or 0)
        clean_limit = max(1, min(200, _to_int(limit, 100) or 100))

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
                aid = _to_int(raw_id)
                if aid and aid > 0:
                    excluded_set.add(aid)
        local_ignored = await asyncio.to_thread(self._read_ignored_app_ids_sync)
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
            cached_entry = self._itad_hot_deals_cache.get(cache_key)
            if cached_entry is not None and (now - cached_entry[1]) < ITAD_HOT_DEALS_TTL_SECONDS:
                parsed_deals = cached_entry[0]

        if parsed_deals is None:
            url = (
                "https://api.isthereanydeal.com/deals/v2"
                f"?key={urllib.parse.quote(itad_key)}"
            )
            try:
                raw_resp = await asyncio.to_thread(self._http_post_json, url, req_payload)
                parsed_deals = parse_itad_deals_response(raw_resp)
                self._itad_hot_deals_cache[cache_key] = (parsed_deals, now)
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
                err_msg = f"Failed to load Discover from IsThereAnyDeal: {exc}"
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

        store_map = (
            {}
            if force_refresh
            else await asyncio.to_thread(self._read_store_cache, all_candidate_ids, effective_country)
        )
        missing_store_ids = [aid for aid in all_candidate_ids if aid not in store_map]
        if missing_store_ids:
            fetched_store = await asyncio.to_thread(
                self._fetch_store_browse_batch_sync,
                missing_store_ids,
                effective_country,
            )
            store_map.update(fetched_store)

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
            asyncio.to_thread(self._read_hltb_cache_batch, app_ids),
            asyncio.to_thread(self._read_metacritic_cache_batch, app_ids),
        )

        combined: List[Dict[str, Any]] = []
        for idx, (aid, raw_store, item) in enumerate(resolved_entries):
            deal_summary = item["deal"]
            slug = item.get("slug")
            gid = item["itadId"]
            use_store = raw_store if _store_has_real_name(raw_store, aid) else None
            store = use_store or {
                "appId": aid,
                "country": effective_country,
                "name": item["title"],
                "shortDescription": "",
                "headerImage": item.get("headerImage") or build_steam_asset_url(None, aid),
                "developers": [],
                "publishers": [],
                "tags": [],
                "isFree": False,
                "priceCents": (
                    deal_summary.get("priceCents") if deal_summary.get("shopId") == 61 else None
                ),
                "originalPriceCents": (
                    deal_summary.get("regularCents") if deal_summary.get("shopId") == 61 else None
                ),
                "formattedPrice": "",
                "formattedOriginalPrice": None,
                "discountPct": (
                    deal_summary.get("cut") or 0 if deal_summary.get("shopId") == 61 else 0
                ),
                "discountEndDate": None,
                "deckCategory": 0,
                "controllerSupport": "unknown",
                "releaseDate": None,
                "isComingSoon": False,
                "isEarlyAccess": False,
                "releaseText": None,
                "reviewPercent": None,
                "reviewCount": 0,
                "reviewLabel": None,
                "reviewScore": None,
            }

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
                hltb_entry, _ = hltb_cached[aid]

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

    def _read_ignored_app_ids_sync(self) -> set[int]:
        with self._mem_lock:
            if self._ignored_mem is not None:
                return set(self._ignored_mem)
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
            self._ignored_mem = set(out)
        return out

    async def ignore_app(
        self, app_id: int, reason: str = "not_interested"
    ) -> Dict[str, Any]:
        aid = _to_int(app_id, 0) or 0
        if aid <= 0:
            return {"ok": False, "appId": aid, "reason": "not_interested"}
        clean_reason = "owned_elsewhere" if reason == "owned_elsewhere" else "not_interested"
        with self._db_lock:
            if self._db_conn is not None:
                self._db_conn.execute(
                    "INSERT OR REPLACE INTO ignored_apps (app_id, ignored_at, reason) VALUES (?, ?, ?)",
                    (aid, time.time(), clean_reason),
                )
                self._db_conn.commit()
        with self._mem_lock:
            if self._ignored_mem is not None:
                self._ignored_mem.add(aid)
        return {"ok": True, "appId": aid, "reason": clean_reason}

    async def unignore_app(self, app_id: int) -> Dict[str, Any]:
        aid = _to_int(app_id, 0) or 0
        if aid <= 0:
            return {"ok": False, "appId": aid}
        with self._db_lock:
            if self._db_conn is not None:
                self._db_conn.execute("DELETE FROM ignored_apps WHERE app_id = ?", (aid,))
                self._db_conn.commit()
        with self._mem_lock:
            if self._ignored_mem is not None:
                self._ignored_mem.discard(aid)
        return {"ok": True, "appId": aid}

    async def get_ignored_apps(self) -> List[int]:
        ids = await asyncio.to_thread(self._read_ignored_app_ids_sync)
        return sorted(ids)

    async def get_itad_shops(self, country: str = "US") -> List[Dict[str, Any]]:
        effective_country = normalize_country(country, fallback="US")
        now = time.time()
        cached = self._itad_shops_cache.get(effective_country)
        if cached is not None and (now - cached[1]) < ITAD_SHOPS_TTL_SECONDS:
            return [dict(s) for s in cached[0]]

        url = f"https://api.isthereanydeal.com/service/shops/v1?country={urllib.parse.quote(effective_country)}"
        try:
            raw = await asyncio.to_thread(self._http_get_json, url)
            parsed: List[Dict[str, Any]] = []
            seen_ids = set()
            if isinstance(raw, list):
                for entry in raw:
                    if not isinstance(entry, dict):
                        continue
                    sid = _to_int(entry.get("id"))
                    title = str(entry.get("title") or "").strip()
                    if sid and sid > 0 and title and sid not in seen_ids:
                        seen_ids.add(sid)
                        parsed.append({"id": sid, "title": title})
            if parsed:
                priority_map = {sid: idx for idx, sid in enumerate(POPULAR_ITAD_SHOP_IDS)}
                parsed.sort(
                    key=lambda item: (
                        0 if item["id"] in priority_map else 1,
                        priority_map.get(item["id"], 999),
                        item["title"].lower(),
                    )
                )
                self._itad_shops_cache[effective_country] = (parsed, now)
                return [dict(s) for s in parsed]
        except Exception as exc:
            decky.logger.info(f"ITAD shops fetch failed, using defaults: {exc}")

        return [dict(s) for s in DEFAULT_ITAD_SHOPS]

    async def test_itad_key(self, api_key: str = "") -> Dict[str, Any]:
        key_to_test = str(api_key or "").strip()
        if not key_to_test:
            with self._settings_lock:
                key_to_test = self._settings["itadApiKey"]
        if not key_to_test:
            return {"ok": False, "message": "Enter an IsThereAnyDeal API key first."}

        def _probe() -> Dict[str, Any]:
            url = (
                "https://api.isthereanydeal.com/games/overview/v2"
                f"?country=US&key={urllib.parse.quote(key_to_test)}"
            )
            try:
                data = self._http_post_json(
                    url,
                    ["018d937e-f835-710c-b95b-928e277b187e"],
                )
                if isinstance(data, dict) and "prices" in data:
                    return {
                        "ok": True,
                        "message": "ITAD API key verified! Historical lows & multi-store deals are active.",
                    }
                return {"ok": False, "message": "Unexpected response from IsThereAnyDeal API."}
            except urllib.error.HTTPError as exc:
                if exc.code in (401, 403):
                    return {"ok": False, "message": "Invalid ITAD API key (HTTP 401/403)."}
                return {"ok": False, "message": f"ITAD returned HTTP {exc.code}."}
            except Exception as exc:
                return {"ok": False, "message": f"Connection error: {exc}"}

        return await asyncio.to_thread(_probe)

    async def clear_cache(self) -> Dict[str, Any]:
        try:
            with self._db_lock:
                if self._db_conn is not None:
                    self._db_conn.execute("DELETE FROM store_items")
                    self._db_conn.execute("DELETE FROM itad_ids")
                    self._db_conn.execute("DELETE FROM itad_reverse_ids")
                    self._db_conn.execute("DELETE FROM itad_overview")
                    self._db_conn.execute("DELETE FROM hltb_cache")
                    self._db_conn.execute("DELETE FROM metacritic_cache")
                    self._db_conn.execute("DELETE FROM kv_cache")
                    self._db_conn.commit()
            with self._mem_lock:
                self._store_mem.clear()
                self._itad_id_mem.clear()
                self._itad_rev_mem.clear()
                self._itad_ov_mem.clear()
                self._hltb_mem.clear()
                self._mc_mem.clear()
                self._game_prices_mem.clear()
                self._wishlist_mem.clear()
            self._itad_hot_deals_cache.clear()
            self._hltb_config = None
            self._hltb_token = None
            return {"ok": True, "message": "Cleared wishlist, ITAD, HLTB, and Metacritic caches."}
        except Exception as exc:
            decky.logger.error(f"Failed to clear cache: {exc}")
            return {"ok": False, "message": str(exc)}

    async def get_diagnostics(self) -> Dict[str, Any]:
        store_count = 0
        itad_id_count = 0
        itad_overview_count = 0
        hltb_count = 0
        mc_count = 0
        size_bytes = 0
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
                            (SELECT COUNT(*) FROM metacritic_cache)
                        """
                    ).fetchone()
                    if row is not None:
                        store_count = int(row[0] or 0)
                        itad_id_count = int(row[1] or 0)
                        itad_overview_count = int(row[2] or 0)
                        hltb_count = int(row[3] or 0)
                        mc_count = int(row[4] or 0)
            if self.db_path.exists():
                size_bytes = self.db_path.stat().st_size
        except Exception as exc:
            decky.logger.warning(f"Failed to read diagnostics: {exc}")

        with self._settings_lock:
            settings = dict(self._settings)

        return {
            "storeCachedCount": store_count,
            "itadIdCount": itad_id_count,
            "itadOverviewCount": itad_overview_count,
            "hltbCachedCount": hltb_count,
            "metacriticCachedCount": mc_count,
            "dbSizeBytes": size_bytes,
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

    def _stop_key_setup_server_sync(self) -> None:
        with self._key_setup_lock:
            srv = self._key_setup_server
            self._key_setup_server = None
            self._key_setup_url = None
            self._key_setup_token = None
            self._key_setup_expires_at = 0.0
        if srv is not None:
            try:
                srv.shutdown()
            except Exception:
                pass
            try:
                srv.server_close()
            except Exception:
                pass

    async def stop_key_setup_server(self) -> Dict[str, Any]:
        await asyncio.to_thread(self._stop_key_setup_server_sync)
        return {"ok": True, "running": False}

    async def get_key_setup_status(self) -> Dict[str, Any]:
        now = time.time()
        expired = False
        with self._key_setup_lock:
            if (
                self._key_setup_server is not None
                and self._key_setup_expires_at > 0
                and now > self._key_setup_expires_at
            ):
                expired = True
        if expired:
            await self.stop_key_setup_server()

        with self._key_setup_lock:
            return {
                "running": self._key_setup_server is not None,
                "url": self._key_setup_url,
                "saved": self._key_setup_saved,
                "error": self._key_setup_error,
                "expiresAt": self._key_setup_expires_at or None,
            }

    async def start_key_setup_server(self, bind_host: str = "0.0.0.0") -> Dict[str, Any]:
        await self.stop_key_setup_server()
        plugin = self
        token = secrets.token_hex(4)

        class _SetupHandler(http.server.BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: Any) -> None:
                return

            def _send_html(self, status: int, body_html: str) -> None:
                encoded = body_html.encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(encoded)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(encoded)

            def do_GET(self) -> None:
                req_path = urllib.parse.urlparse(self.path).path.rstrip("/")
                if req_path != f"/{token}":
                    self._send_html(404, "<html><body><h2>Not Found</h2></body></html>")
                    return
                page = f"""<!doctype html>
<html>
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Wishlist Browser - ITAD Key Setup</title>
  <style>
    body {{ font-family: system-ui, sans-serif; background: #131b26; color: #eef3f8; padding: 24px; max-width: 480px; margin: 0 auto; }}
    .card {{ background: #1c2838; padding: 20px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.12); }}
    input {{ width: 100%; padding: 12px; border-radius: 8px; border: 1px solid #456; background: #0e141c; color: #fff; font-size: 16px; box-sizing: border-box; margin: 12px 0; }}
    button {{ width: 100%; padding: 12px; border: 0; border-radius: 8px; background: #66c0f4; color: #09121a; font-size: 16px; font-weight: 700; cursor: pointer; }}
    a {{ color: #66c0f4; }}
  </style>
</head>
<body>
  <div class="card">
    <h2>IsThereAnyDeal API Key</h2>
    <p>1. Create a free API key at <a href="https://isthereanydeal.com/dev/app/" target="_blank" rel="noreferrer">isthereanydeal.com/dev/app/</a>.</p>
    <p>2. Paste it below to send directly to your Steam Deck:</p>
    <form method="POST" action="/{token}">
      <input name="apiKey" type="text" placeholder="Paste ITAD API key..." required autocomplete="off" />
      <button type="submit">Save to Wishlist Browser</button>
    </form>
  </div>
</body>
</html>"""
                self._send_html(200, page)

            def do_POST(self) -> None:
                req_path = urllib.parse.urlparse(self.path).path.rstrip("/")
                if req_path != f"/{token}":
                    self._send_html(404, "<html><body><h2>Not Found</h2></body></html>")
                    return
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    length = 0
                raw_body = self.rfile.read(min(max(0, length), 8192)).decode("utf-8", errors="replace")
                content_type = str(self.headers.get("Content-Type") or "").lower()
                raw_key = ""
                if "application/json" in content_type:
                    try:
                        parsed = json.loads(raw_body)
                        if isinstance(parsed, dict):
                            raw_key = str(parsed.get("apiKey") or parsed.get("api_key") or "")
                    except Exception:
                        raw_key = ""
                else:
                    form = urllib.parse.parse_qs(raw_body)
                    raw_key = str((form.get("apiKey") or form.get("api_key") or [""])[0])

                extracted = extract_api_key_from_text(raw_key)
                if not extracted:
                    with plugin._key_setup_lock:
                        plugin._key_setup_error = "Submitted key was invalid or empty."
                    self._send_html(
                        400,
                        "<html><body><h3>Invalid key format.</h3><p>Go back and paste a valid single-line ITAD API key.</p></body></html>",
                    )
                    return

                with plugin._settings_lock:
                    merged = dict(plugin._settings)
                    merged["itadApiKey"] = extracted
                    plugin._settings = validate_settings(merged)
                    plugin._save_settings_to_disk()

                with plugin._key_setup_lock:
                    plugin._key_setup_saved = True
                    plugin._key_setup_error = None

                self._send_html(
                    200,
                    "<html><body style='font-family:system-ui;background:#131b26;color:#eef3f8;padding:24px;'>"
                    "<h2>Saved!</h2><p>Your IsThereAnyDeal API key has been sent to Wishlist Browser. "
                    "You can close this page now.</p></body></html>",
                )
                threading.Timer(0.4, plugin._stop_key_setup_server_sync).start()

        class _ReusableServer(http.server.ThreadingHTTPServer):
            allow_reuse_address = True
            daemon_threads = True

        try:
            srv = _ReusableServer((bind_host, 0), _SetupHandler)
        except Exception as exc:
            with self._key_setup_lock:
                self._key_setup_error = f"Could not start setup server: {exc}"
            return {
                "ok": False,
                "running": False,
                "url": None,
                "saved": False,
                "error": f"Could not start setup server: {exc}",
            }

        port = int(srv.server_address[1])
        display_host = "127.0.0.1" if bind_host == "127.0.0.1" else _detect_lan_ip()
        setup_url = f"http://{display_host}:{port}/{token}"
        expires_at = time.time() + 300

        with self._key_setup_lock:
            self._key_setup_server = srv
            self._key_setup_url = setup_url
            self._key_setup_token = token
            self._key_setup_expires_at = expires_at
            self._key_setup_saved = False
            self._key_setup_error = None

        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()

        return {
            "ok": True,
            "running": True,
            "url": setup_url,
            "saved": False,
            "error": None,
            "expiresAt": expires_at,
        }
