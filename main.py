from __future__ import annotations

import asyncio
import concurrent.futures
import difflib
import html
import http.server
import json
import math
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
OWNED_META_TTL_SECONDS = 30 * 24 * 3600        # 30 days
COLLECTION_CATALOG_TTL_SECONDS = 6 * 3600      # 6 hours
MORE_LIKE_CACHE_TTL_SECONDS = 24 * 3600        # 24 hours
MAX_OWNED_SCAN_PER_CALL = 800
OWNED_SCAN_BATCH_SIZE = 80
RECOMMENDATIONS_MAX_CANDIDATES = 140
RECOMMENDATIONS_MAX_RESULTS = 80
GENERIC_STEAM_TAG_IDS = frozenset(
    {
        4182,  # Singleplayer
        3859,  # Multiplayer
        492,   # Indie
        19,    # Action
        21,    # Adventure
        597,   # Casual
        599,   # Simulation
        9,     # Strategy
        122,   # RPG
        4191,  # 3D
        3871,  # 2D
        4166,  # Atmospheric
        1742,  # Story Rich
        7481,  # Controller
        1756,  # Great Soundtrack
        493,   # Early Access
        113,   # Free to Play
        4106,  # Action-Adventure
        3834,  # Exploration
        4305,  # Colorful
        4726,  # Cute
        1684,  # Fantasy
        3942,  # Sci-fi
        4136,  # Funny
        1719,  # Comedy
        4175,  # Realistic
        4085,  # Anime
        7208,  # Female Protagonist
        3964,  # Pixel Graphics
        4004,  # Retro
        3839,  # First-Person
        1697,  # Third Person
        4026,  # Difficult
        6730,  # PvE
        1775,  # PvP
        1685,  # Co-op
        3843,  # Online Co-Op
    }
)
HLTB_CONFIG_TTL_SECONDS = 3600             # 1 hour
HLTB_TOKEN_TTL_SECONDS = 600               # 10 minutes
RATE_LIMIT_COOLDOWN_SECONDS = 120          # 2 minutes
REQUEST_TIMEOUT_SECONDS = 10
HLTB_SCHEMA_VERSION = 2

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
STEAM_SEARCH_ANCHOR_RE = re.compile(r"<a\b[^>]*>", re.IGNORECASE)
STEAM_SEARCH_APP_HREF_RE = re.compile(
    r"""href=["']https?://store\.steampowered\.com/app/(\d+)/""",
    re.IGNORECASE,
)
STEAM_SEARCH_DS_APPID_RE = re.compile(r"""data-ds-appid=["']([^"']+)["']""", re.IGNORECASE)
COMPANY_PUNCT_RE = re.compile(r"[,.\-_:/&+()]+")
LOW_SIGNAL_COLLECTION_TITLE_RE = re.compile(
    r"\b(?:"
    r"playtest|demo|prologue|benchmark|dedicated\s+server|sdk|editor|"
    r"mod\s+tools?|authoring\s+tools?|soundtrack|original\s+soundtrack|ost|"
    r"art\s*book|digital\s+art|final\s+hours|making\s+of|documentary|"
    r"steamvr|vr\s+runtime|development\s+kit|beta\s+test|test\s+server|"
    r"public\s+test|pts|demo\s+version|trial\s+version|friend'?s?\s+pass|"
    r"character\s+creator|companion\s+app"
    r")\b",
    re.IGNORECASE,
)
LOW_SIGNAL_COLLECTION_TAGS = frozenset(
    {
        "utilities",
        "software",
        "video production",
        "audio production",
        "web publishing",
        "game development",
        "benchmark",
        "documentary",
        "animation & modeling",
        "design & illustration",
        "photo editing",
        "education",
    }
)
COMPANY_SUFFIX_TOKENS = frozenset(
    {
        "ltd",
        "limited",
        "inc",
        "incorporated",
        "llc",
        "llp",
        "corp",
        "corporation",
        "co",
        "gmbh",
        "sa",
        "srl",
        "bv",
        "ag",
        "ab",
        "oy",
        "as",
        "plc",
        "pty",
        "kg",
        "publishing",
        "publishers",
        "publisher",
        "entertainment",
        "interactive",
        "digital",
        "studios",
        "studio",
        "games",
        "game",
        "software",
        "pc",
        "europe",
        "america",
        "americas",
        "us",
        "usa",
        "uk",
        "japan",
        "asia",
        "worldwide",
        "global",
        "holdings",
        "group",
        "online",
        "media",
        "works",
        "productions",
        "distribution",
        "originals",
        "presents",
    }
)
PUBLISHER_FRANCHISE_BLOCKLIST = frozenset(
    {
        "ea",
        "ea originals",
        "electronic arts",
        "playstation",
        "playstation studios",
        "playstation pc",
        "xbox",
        "xbox game studios",
        "microsoft",
        "sega",
        "ubisoft",
        "2k",
        "2k games",
        "capcom",
        "bandai namco",
        "square enix",
        "humble",
        "humble games",
        "humble bundle",
        "devolver",
        "devolver digital",
        "annapurna",
        "annapurna interactive",
        "focus",
        "focus entertainment",
        "focus home interactive",
        "hooded horse",
        "team17",
        "raw fury",
        "tinybuild",
        "thq nordic",
        "505",
        "505 games",
        "paradox",
        "paradox interactive",
        "nacon",
        "private division",
        "kalypso",
        "koei tecmo",
        "daedalic",
        "daedalic entertainment",
        "rebellion",
        "bethesda",
        "bethesda softworks",
        "atari",
        "konami",
        "atlus",
        "nis america",
        "xseed",
        "xseed games",
        "marvelous",
        "spike chunsoft",
        "arc system works",
        "deep silver",
        "embracer",
        "plaion",
        "gearbox",
        "gearbox publishing",
        "astragon",
        "fellow traveller",
        "chucklefish",
        "finji",
        "coffee stain",
        "ghost ship",
        "no more robots",
        "super rare",
        "super rare originals",
        "akupara",
        "whitethorn",
        "curve",
        "curve games",
        "curve digital",
        "wired productions",
        "merge games",
        "headup",
        "modus games",
        "maximum entertainment",
        "fireshine",
        "kepler interactive",
        "microids",
        "playway",
        "indie.io",
        "freedom games",
        "dreadxp",
        "new blood",
        "nightdive",
        "dotemu",
        "klei",
        "supergiant",
        "valve",
        "cd projekt",
        "cd projekt red",
        "fromsoftware",
        "rockstar",
        "blizzard",
        "activision",
        "warner bros",
        "wb games",
        "sony",
        "epic games",
        "riot games",
        "netflix",
    }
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
    franchises = [
        str(f.get("name")).strip()
        for f in (basic.get("franchises") or [])
        if isinstance(f, dict) and f.get("name") and str(f.get("name")).strip()
    ][:3]

    tags: List[str] = []
    tag_ids: List[int] = []
    for tag in (item.get("tags") or [])[:10]:
        if isinstance(tag, dict):
            if tag.get("name") and len(tags) < 5:
                tags.append(str(tag["name"]).strip())
            tid = _to_int(tag.get("tagid"))
            if tid and tid > 0 and tid not in tag_ids:
                tag_ids.append(tid)
        elif isinstance(tag, str) and tag.strip() and len(tags) < 5:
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
        "franchises": franchises,
        "tags": tags,
        "tagIds": tag_ids,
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


def normalize_collection_id(kind: str, name: str) -> str:
    """Build a canonical lowercase collection identifier like 'franchise:resident evil'."""
    clean_kind = "developer" if str(kind or "").strip().lower() == "developer" else "franchise"
    clean_name = WHITESPACE_RE.sub(" ", str(name or "").strip()).lower()
    return f"{clean_kind}:{clean_name}"


def _normalize_company_stem(name: str) -> str:
    """Strip punctuation and trailing corporate/publisher suffixes for company comparison."""
    cleaned = TRADEMARK_RE.sub("", str(name or "")).lower()
    cleaned = COMPANY_PUNCT_RE.sub(" ", cleaned)
    tokens = [t for t in WHITESPACE_RE.sub(" ", cleaned).strip().split(" ") if t]
    while len(tokens) > 1 and tokens[-1] in COMPANY_SUFFIX_TOKENS:
        tokens.pop()
    return " ".join(tokens)


def is_publisher_or_studio_franchise(
    franchise_name: str,
    publishers: Optional[List[str]] = None,
    developers: Optional[List[str]] = None,
) -> bool:
    """Return True if a Steam franchise tag is actually a publisher/developer umbrella name."""
    norm_full = WHITESPACE_RE.sub(" ", TRADEMARK_RE.sub("", str(franchise_name or "")).strip()).lower()
    if not norm_full or len(norm_full) <= 1:
        return True
    stem = _normalize_company_stem(franchise_name)
    if norm_full in PUBLISHER_FRANCHISE_BLOCKLIST or stem in PUBLISHER_FRANCHISE_BLOCKLIST:
        return True

    for company in [*(publishers or []), *(developers or [])]:
        comp_full = WHITESPACE_RE.sub(" ", TRADEMARK_RE.sub("", str(company or "")).strip()).lower()
        if not comp_full:
            continue
        if norm_full == comp_full:
            return True
        comp_stem = _normalize_company_stem(company)
        if stem and comp_stem and len(stem) >= 2 and stem == comp_stem:
            return True

    return False


def parse_steam_search_app_ids(results_html: str) -> List[int]:
    """Extract unique single-app Steam AppIDs from Steam store search HTML, ignoring bundles/packages."""
    if not isinstance(results_html, str) or not results_html:
        return []
    out: List[int] = []
    seen: set[int] = set()
    for match in STEAM_SEARCH_ANCHOR_RE.finditer(results_html):
        tag = match.group(0)
        low_tag = tag.lower()
        if "data-ds-bundleid=" in low_tag or "data-ds-packageid=" in low_tag:
            continue
        href_match = STEAM_SEARCH_APP_HREF_RE.search(tag)
        if not href_match:
            continue
        aid = _to_int(href_match.group(1))
        if not aid or aid <= 0 or aid >= 2147483648:
            continue
        ds_match = STEAM_SEARCH_DS_APPID_RE.search(tag)
        if ds_match:
            ds_val = ds_match.group(1).strip()
            if "," in ds_val:
                continue
        if aid not in seen:
            seen.add(aid)
            out.append(aid)
    return out


def is_released_collection_game(
    store: Optional[Dict[str, Any]],
    app_id: int,
    now_ts: Optional[float] = None,
    collection_kind: Optional[str] = None,
    collection_name: Optional[str] = None,
) -> bool:
    """Return True if a store item is a high-signal, visible, released base game suitable for Collections."""
    if not isinstance(store, dict):
        return False
    app_type = store.get("appType")
    if store.get("isDlc") or (app_type is not None and app_type != 0):
        return False
    if store.get("isVisible", True) is False:
        return False
    if not _store_has_real_name(store, app_id):
        return False
    if store.get("isComingSoon"):
        return False

    # Must be purchasable or Free-to-Play (skip delisted / bundle-only / unpurchasable stubs)
    is_free = bool(store.get("isFree"))
    if store.get("priceCents") is None and not is_free:
        return False

    # Filter out demos, playtests, tools, servers, soundtracks, artbooks, documentaries, etc.
    name_str = str(store.get("name") or "")
    if LOW_SIGNAL_COLLECTION_TITLE_RE.search(name_str):
        return False
    raw_tags = store.get("tags") or []
    if isinstance(raw_tags, list):
        for tag in raw_tags:
            if str(tag or "").strip().lower() in LOW_SIGNAL_COLLECTION_TAGS:
                return False

    # Verify the candidate actually belongs to the requested franchise/developer when metadata is present
    if collection_kind and collection_name:
        target_norm = WHITESPACE_RE.sub(" ", str(collection_name).strip()).lower()
        if collection_kind == "franchise":
            item_franchises = store.get("franchises")
            if isinstance(item_franchises, list) and item_franchises:
                norm_set = {
                    WHITESPACE_RE.sub(" ", str(f or "").strip()).lower()
                    for f in item_franchises
                    if f
                }
                if target_norm not in norm_set:
                    return False
        elif collection_kind == "developer":
            item_devs = store.get("developers")
            if isinstance(item_devs, list) and item_devs:
                norm_set = {
                    WHITESPACE_RE.sub(" ", str(d or "").strip()).lower()
                    for d in item_devs
                    if d
                }
                if target_norm not in norm_set:
                    return False

    now = time.time() if now_ts is None else float(now_ts)
    rd = store.get("releaseDate")
    if isinstance(rd, (int, float)) and rd > now:
        return False

    # Filter out low-signal / obscure shovelware / flip-phone ports / test apps by review threshold
    review_count = max(0, _to_int(store.get("reviewCount"), 0) or 0)
    age_sec = (now - float(rd)) if isinstance(rd, (int, float)) and rd > 0 else None
    is_brand_new = age_sec is not None and age_sec <= 14 * 86400
    is_recent = age_sec is not None and age_sec <= 90 * 86400

    if is_free:
        min_reviews = 50 if is_recent else 250
        if review_count < min_reviews:
            return False
    else:
        if not is_brand_new:
            min_reviews = 10 if is_recent else 50
            if review_count < min_reviews:
                return False

    return True


def build_collections_from_owned_meta(
    owned_meta_list: List[Dict[str, Any]],
    min_franchise_owned: int = 1,
    min_developer_owned: int = 2,
) -> List[Dict[str, Any]]:
    """Group owned base games into Franchise (1+ owned) and Developer (2+ owned) collections."""
    buckets: Dict[str, Dict[str, Any]] = {}
    all_known_companies: List[str] = []
    seen_companies: set[str] = set()

    for meta in owned_meta_list:
        if not isinstance(meta, dict):
            continue
        for field in ("publishers", "developers"):
            for comp in (meta.get(field) or []):
                c_str = str(comp or "").strip()
                if c_str and c_str.lower() not in seen_companies:
                    seen_companies.add(c_str.lower())
                    all_known_companies.append(c_str)

    for meta in owned_meta_list:
        if not isinstance(meta, dict):
            continue
        aid = _to_int(meta.get("appId"))
        if not aid or aid <= 0:
            continue
        app_type = meta.get("appType")
        if meta.get("isDlc") or (app_type is not None and app_type != 0):
            continue

        header_img = str(meta.get("headerImage") or "").strip() or build_steam_asset_url(None, aid)
        app_publishers = meta.get("publishers") or []
        app_developers = meta.get("developers") or []

        for kind, field in (("franchise", "franchises"), ("developer", "developers")):
            raw_names = meta.get(field) or []
            if not isinstance(raw_names, list):
                continue
            seen_in_app: set[str] = set()
            for raw_name in raw_names:
                clean_name = WHITESPACE_RE.sub(" ", str(raw_name or "").strip())
                if not clean_name:
                    continue
                if kind == "franchise" and is_publisher_or_studio_franchise(
                    clean_name, app_publishers, app_developers
                ):
                    continue
                cid = normalize_collection_id(kind, clean_name)
                if cid in seen_in_app:
                    continue
                seen_in_app.add(cid)

                bucket = buckets.get(cid)
                if bucket is None:
                    bucket = {
                        "id": cid,
                        "kind": kind,
                        "name": clean_name,
                        "ownedAppIds": [],
                        "ownedAppIdSet": set(),
                        "ownedSampleImages": [],
                        "publishers": list(app_publishers),
                        "developers": list(app_developers),
                    }
                    buckets[cid] = bucket
                else:
                    bucket["publishers"].extend(app_publishers)
                    bucket["developers"].extend(app_developers)
                if aid not in bucket["ownedAppIdSet"]:
                    bucket["ownedAppIdSet"].add(aid)
                    bucket["ownedAppIds"].append(aid)
                    if len(bucket["ownedSampleImages"]) < 4:
                        bucket["ownedSampleImages"].append(header_img)

    collections: List[Dict[str, Any]] = []
    for bucket in buckets.values():
        owned_count = len(bucket["ownedAppIds"])
        min_req = min_franchise_owned if bucket["kind"] == "franchise" else min_developer_owned
        if owned_count < min_req:
            continue
        # Secondary check across all library publishers/developers in case one owned game lacked the publisher tag
        if bucket["kind"] == "franchise" and is_publisher_or_studio_franchise(
            bucket["name"], all_known_companies, bucket["developers"]
        ):
            continue
        collections.append(
            {
                "id": bucket["id"],
                "kind": bucket["kind"],
                "name": bucket["name"],
                "ownedCount": owned_count,
                "ownedAppIds": bucket["ownedAppIds"],
                "ownedSampleImages": bucket["ownedSampleImages"],
                "totalKnownCount": None,
                "missingCount": None,
                "onSaleCount": None,
                "bestDiscountPct": None,
                "wishlistedCount": 0,
                "catalogLoaded": False,
            }
        )

    collections.sort(
        key=lambda c: (
            0 if c["kind"] == "franchise" else 1,
            -int(c["ownedCount"]),
            str(c["name"]).lower(),
        )
    )
    return collections


def compute_owned_game_weight(
    playtime_minutes: int,
    last_played: int = 0,
    now_ts: Optional[float] = None,
) -> float:
    """Compute a taste-profile weight for an owned game based on playtime and recency."""
    now = time.time() if now_ts is None else float(now_ts)
    mins = max(0, _to_int(playtime_minutes, 0) or 0)
    hours = mins / 60.0
    if hours <= 0:
        weight = 0.2
    else:
        weight = 0.5 + math.log1p(hours) * 1.6

    lp = _to_int(last_played, 0) or 0
    if lp > 0 and now >= lp:
        age_days = (now - lp) / 86400.0
        if age_days <= 30:
            weight += 1.5
        elif age_days <= 180:
            weight += 0.75

    return round(weight, 3)


def build_taste_profile(
    owned_signals: List[Dict[str, Any]],
    meta_map: Dict[int, Dict[str, Any]],
    now_ts: Optional[float] = None,
) -> Dict[str, Any]:
    """Derive playtime-weighted anchor games, franchises, developers, and specific tag weights."""
    now = time.time() if now_ts is None else float(now_ts)

    all_known_companies: List[str] = []
    seen_companies: set[str] = set()
    for meta in meta_map.values():
        if not isinstance(meta, dict):
            continue
        for field in ("publishers", "developers"):
            for comp in (meta.get(field) or []):
                c_str = str(comp or "").strip()
                if c_str and c_str.lower() not in seen_companies:
                    seen_companies.add(c_str.lower())
                    all_known_companies.append(c_str)

    weighted_games: List[Dict[str, Any]] = []
    franchise_buckets: Dict[str, Dict[str, Any]] = {}
    developer_buckets: Dict[str, Dict[str, Any]] = {}
    tag_weights_raw: Dict[int, float] = {}
    played_count = 0

    for sig in owned_signals:
        aid = _to_int(sig.get("appId"))
        if not aid or aid <= 0:
            continue
        meta = meta_map.get(aid)
        if not isinstance(meta, dict):
            continue
        app_type = meta.get("appType")
        if meta.get("isDlc") or (app_type is not None and app_type != 0):
            continue
        name = str(meta.get("name") or "").strip()
        if not name or name == f"App {aid}":
            continue

        mins = max(0, _to_int(sig.get("playtimeMinutes"), 0) or 0)
        lp = max(0, _to_int(sig.get("lastPlayed"), 0) or 0)
        if mins > 0:
            played_count += 1
        w = compute_owned_game_weight(mins, lp, now)

        weighted_games.append(
            {
                "appId": aid,
                "name": name,
                "playtimeMinutes": mins,
                "lastPlayed": lp,
                "weight": w,
            }
        )

        app_publishers = meta.get("publishers") or []
        app_developers = meta.get("developers") or []

        # Franchises (excluding publisher/studio umbrella tags)
        seen_f: set[str] = set()
        for raw_f in (meta.get("franchises") or []):
            clean_f = WHITESPACE_RE.sub(" ", str(raw_f or "").strip())
            if not clean_f:
                continue
            if is_publisher_or_studio_franchise(clean_f, app_publishers, app_developers):
                continue
            if is_publisher_or_studio_franchise(clean_f, all_known_companies, app_developers):
                continue
            key = clean_f.lower()
            if key in seen_f:
                continue
            seen_f.add(key)
            fb = franchise_buckets.get(key)
            if fb is None:
                fb = {"name": clean_f, "weight": 0.0, "ownedCount": 0}
                franchise_buckets[key] = fb
            fb["weight"] += w
            fb["ownedCount"] += 1

        # Developers
        seen_d: set[str] = set()
        for raw_d in app_developers:
            clean_d = WHITESPACE_RE.sub(" ", str(raw_d or "").strip())
            if not clean_d:
                continue
            key = clean_d.lower()
            if key in seen_d:
                continue
            seen_d.add(key)
            db = developer_buckets.get(key)
            if db is None:
                db = {"name": clean_d, "weight": 0.0, "ownedCount": 0, "playtimeMinutes": 0}
                developer_buckets[key] = db
            db["weight"] += w
            db["ownedCount"] += 1
            db["playtimeMinutes"] += mins

        # Specific Steam Tag IDs (only weight games with playtime, or lightly if library has no playtime)
        tag_ids = meta.get("tagIds") or []
        if isinstance(tag_ids, list) and tag_ids:
            tag_game_w = w if mins >= 30 else 0.12
            for rank_idx, raw_tid in enumerate(tag_ids[:10]):
                tid = _to_int(raw_tid)
                if not tid or tid <= 0 or tid in GENERIC_STEAM_TAG_IDS:
                    continue
                pos_decay = max(0.35, 1.0 - rank_idx * 0.07)
                tag_weights_raw[tid] = tag_weights_raw.get(tid, 0.0) + tag_game_w * pos_decay

    weighted_games.sort(key=lambda g: (-g["weight"], -g["playtimeMinutes"], g["appId"]))
    played_anchors = [g for g in weighted_games if g["playtimeMinutes"] >= 60][:8]
    anchor_games = played_anchors if played_anchors else weighted_games[:5]

    top_franchises = sorted(
        franchise_buckets.values(),
        key=lambda f: (-f["weight"], -f["ownedCount"], f["name"].lower()),
    )[:8]

    top_developers = sorted(
        [
            d
            for d in developer_buckets.values()
            if d["ownedCount"] >= 2 or d["playtimeMinutes"] >= 600
        ],
        key=lambda d: (-d["weight"], -d["ownedCount"], d["name"].lower()),
    )[:6]

    max_tag_w = max(tag_weights_raw.values()) if tag_weights_raw else 1.0
    tag_weights = {
        tid: round(val / max_tag_w, 4) for tid, val in tag_weights_raw.items() if val > 0
    }
    top_tag_ids = [
        tid
        for tid, _ in sorted(tag_weights.items(), key=lambda kv: (-kv[1], kv[0]))[:6]
    ]

    top_tag_queries: List[List[int]] = []
    if len(top_tag_ids) >= 2:
        top_tag_queries.append([top_tag_ids[0], top_tag_ids[1]])
    if len(top_tag_ids) >= 3:
        top_tag_queries.append([top_tag_ids[0], top_tag_ids[2]])
    if len(top_tag_ids) >= 1:
        top_tag_queries.append([top_tag_ids[0]])

    return {
        "anchorGames": anchor_games,
        "topFranchises": top_franchises,
        "topDevelopers": top_developers,
        "tagWeights": tag_weights,
        "topTagQueries": top_tag_queries,
        "playedCount": played_count,
    }


def score_recommendation_candidate(
    store: Dict[str, Any],
    provenance: Dict[str, Any],
    tag_weights: Dict[int, float],
) -> Tuple[float, str, str]:
    """Compute a transparent multi-signal recommendation score and human-readable reason."""
    score = 0.0
    distinct_sources = 0

    franchises: List[Tuple[str, float]] = provenance.get("franchises") or []
    developers: List[Tuple[str, float]] = provenance.get("developers") or []
    similar_anchors: List[Tuple[str, float, int]] = provenance.get("similar") or []
    tag_hits: int = int(provenance.get("tagHits") or 0)

    if franchises:
        distinct_sources += 1
        best_f_w = max(w for _, w in franchises)
        score += 28.0 + min(18.0, best_f_w * 2.4)

    if developers:
        distinct_sources += 1
        best_d_w = max(w for _, w in developers)
        score += 20.0 + min(15.0, best_d_w * 1.8)

    if similar_anchors:
        distinct_sources += 1
        sim_total = 0.0
        for _, anchor_w, rank_idx in similar_anchors:
            rank_pts = max(5.0, 18.0 - rank_idx * 0.45)
            mult = min(1.8, 0.75 + anchor_w / 7.0)
            sim_total += rank_pts * mult
        score += min(56.0, sim_total)
        if len(similar_anchors) >= 2:
            score += min(16.0, (len(similar_anchors) - 1) * 7.5)

    if tag_hits > 0:
        distinct_sources += 1
        score += min(14.0, 7.0 + tag_hits * 3.5)

    # Multi-source synergy bonus (e.g., missing from franchise AND similar to a favorite game)
    if distinct_sources >= 2:
        score += (distinct_sources - 1) * 14.0

    # Tag affinity bonus from candidate's Steam tags
    cand_tag_ids = store.get("tagIds") or []
    if isinstance(cand_tag_ids, list) and cand_tag_ids and tag_weights:
        tag_sum = 0.0
        for idx, raw_tid in enumerate(cand_tag_ids[:10]):
            tid = _to_int(raw_tid)
            if tid and tid in tag_weights:
                tag_sum += tag_weights[tid] * max(0.4, 1.0 - idx * 0.06)
        score += min(18.0, tag_sum * 5.5)

    # Steam review quality & confidence
    review_pct = _to_int(store.get("reviewPercent"))
    review_cnt = max(0, _to_int(store.get("reviewCount"), 0) or 0)
    if review_pct is not None and review_cnt > 0:
        score += ((review_pct - 72.0) / 28.0) * 12.0
    if review_cnt > 0:
        score += min(6.0, math.log10(max(10, review_cnt)))

    # Steam Deck compatibility nudge
    deck_cat = _to_int(store.get("deckCategory"), 0) or 0
    if deck_cat == 3:
        score += 5.0
    elif deck_cat == 2:
        score += 2.5
    elif deck_cat == 1:
        score -= 6.0

    # Build a crisp, honest human-readable reason label
    if franchises:
        top_f = max(franchises, key=lambda x: x[1])[0]
        reason = f"Missing from {top_f}"
        primary_source = "franchise"
    elif len(similar_anchors) >= 2:
        ordered = sorted(similar_anchors, key=lambda x: (-x[1], x[2]))
        reason = f"Like {ordered[0][0]} & {ordered[1][0]}"
        primary_source = "similar"
    elif developers:
        top_d = max(developers, key=lambda x: x[1])[0]
        reason = f"More from {top_d}"
        primary_source = "developer"
    elif similar_anchors:
        ordered = sorted(similar_anchors, key=lambda x: (-x[1], x[2]))
        reason = f"Similar to {ordered[0][0]}"
        primary_source = "similar"
    else:
        reason = "Matches your top genres"
        primary_source = "genre"

    return round(score, 2), reason, primary_source


def _build_ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


class Plugin:
    """Decky Loader backend for Wishlist Browser."""

    def __init__(self) -> None:
        self._settings_lock = threading.Lock()
        self._db_lock = threading.Lock()
        self._db_conn: Optional[sqlite3.Connection] = None
        self._ssl_ctx = _build_ssl_context()
        self._hltb_config: Optional[Tuple[str, Optional[str], float]] = None
        self._hltb_token: Optional[Tuple[str, Optional[str], Optional[Any], float]] = None
        self._itad_shops_cache: Dict[str, Tuple[List[Dict[str, Any]], float]] = {}
        self._itad_hot_deals_cache: Dict[str, Tuple[Dict[str, Any], float]] = {}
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
            try:
                conn.execute(
                    "ALTER TABLE ignored_apps ADD COLUMN reason TEXT NOT NULL DEFAULT 'not_interested'"
                )
            except sqlite3.OperationalError:
                pass
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS owned_app_meta (
                    app_id INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    app_type INTEGER,
                    is_dlc INTEGER NOT NULL DEFAULT 0,
                    header_image TEXT NOT NULL,
                    franchises TEXT NOT NULL,
                    developers TEXT NOT NULL,
                    publishers TEXT NOT NULL DEFAULT '',
                    tag_ids TEXT NOT NULL DEFAULT '',
                    fetched_at REAL NOT NULL
                )
                """
            )
            try:
                conn.execute(
                    "ALTER TABLE owned_app_meta ADD COLUMN publishers TEXT NOT NULL DEFAULT ''"
                )
            except sqlite3.OperationalError:
                pass
            try:
                conn.execute(
                    "ALTER TABLE owned_app_meta ADD COLUMN tag_ids TEXT NOT NULL DEFAULT ''"
                )
            except sqlite3.OperationalError:
                pass
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS collection_catalog_cache (
                    collection_id TEXT NOT NULL,
                    country TEXT NOT NULL,
                    app_ids TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    PRIMARY KEY (collection_id, country)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS more_like_cache (
                    app_id INTEGER NOT NULL,
                    country TEXT NOT NULL,
                    similar_ids TEXT NOT NULL,
                    fetched_at REAL NOT NULL,
                    PRIMARY KEY (app_id, country)
                )
                """
            )
            conn.commit()
            self._db_conn = conn

    async def _main(self) -> None:
        self._ensure_initialized()
        decky.logger.info("Wishlist Browser backend initialized.")

    async def _unload(self) -> None:
        await self.stop_key_setup_server()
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
        req = urllib.request.Request(
            url,
            method="GET",
            headers={
                "User-Agent": BROWSER_USER_AGENT,
                "Accept": "*/*",
                **(headers or {}),
            },
        )
        with urllib.request.urlopen(
            req,
            timeout=REQUEST_TIMEOUT_SECONDS,
            context=self._ssl_ctx,
        ) as resp:
            return resp.read().decode("utf-8", errors="replace")

    def _http_get_json(self, url: str, headers: Optional[Dict[str, str]] = None) -> Any:
        raw = self._http_get_text(
            url,
            headers={"Accept": "application/json", **(headers or {})},
        )
        return json.loads(raw)

    def _http_post_json(
        self, url: str, body: Any, headers: Optional[Dict[str, str]] = None
    ) -> Any:
        encoded = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=encoded,
            method="POST",
            headers={
                "User-Agent": BROWSER_USER_AGENT,
                "Content-Type": "application/json",
                "Accept": "application/json",
                **(headers or {}),
            },
        )
        with urllib.request.urlopen(
            req,
            timeout=REQUEST_TIMEOUT_SECONDS,
            context=self._ssl_ctx,
        ) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return json.loads(raw)

    # ------------------------------------------------------------------
    # SQLite Cache Helpers
    # ------------------------------------------------------------------

    def _read_store_cache(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            placeholders = ",".join("?" for _ in app_ids)
            rows = self._db_conn.execute(
                f"SELECT app_id, payload, fetched_at FROM store_items "
                f"WHERE country = ? AND app_id IN ({placeholders})",
                [country, *app_ids],
            ).fetchall()
            for app_id, payload_str, fetched_at in rows:
                if (now - float(fetched_at)) <= STORE_CACHE_TTL_SECONDS:
                    try:
                        parsed = json.loads(payload_str)
                        if (
                            isinstance(parsed, dict)
                            and "controllerSupport" in parsed
                            and "franchises" in parsed
                        ):
                            found[int(app_id)] = parsed
                    except Exception:
                        pass
        return found

    def _write_store_cache(self, items: List[Dict[str, Any]], country: str) -> None:
        if not items:
            return
        now = time.time()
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
                [(int(item["appId"]), country, json.dumps(item), now) for item in items],
            )
            self._db_conn.commit()

    def _read_itad_id_cache(self, app_ids: List[int]) -> Dict[int, Optional[str]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Optional[str]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            placeholders = ",".join("?" for _ in app_ids)
            rows = self._db_conn.execute(
                f"SELECT app_id, itad_id, fetched_at FROM itad_ids WHERE app_id IN ({placeholders})",
                app_ids,
            ).fetchall()
            for app_id, itad_id, fetched_at in rows:
                ttl = ITAD_ID_CACHE_TTL_SECONDS if itad_id else ITAD_MISS_TTL_SECONDS
                if (now - float(fetched_at)) <= ttl:
                    found[int(app_id)] = itad_id or None
        return found

    def _write_itad_id_cache(self, mapping: Dict[int, Optional[str]]) -> None:
        if not mapping:
            return
        now = time.time()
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

    def _read_itad_overview_cache(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            placeholders = ",".join("?" for _ in app_ids)
            rows = self._db_conn.execute(
                f"SELECT app_id, payload, fetched_at FROM itad_overview "
                f"WHERE country = ? AND app_id IN ({placeholders})",
                [country, *app_ids],
            ).fetchall()
            for app_id, payload_str, fetched_at in rows:
                if (now - float(fetched_at)) <= ITAD_OVERVIEW_TTL_SECONDS:
                    try:
                        found[int(app_id)] = json.loads(payload_str)
                    except Exception:
                        pass
        return found

    def _write_itad_overview_cache(
        self, items: Dict[int, Dict[str, Any]], country: str
    ) -> None:
        if not items:
            return
        now = time.time()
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
                [(int(aid), country, json.dumps(payload), now) for aid, payload in items.items()],
            )
            self._db_conn.commit()

    def _read_hltb_cache_batch(
        self, app_ids: List[int]
    ) -> Dict[int, Tuple[Dict[str, Any], bool]]:
        if not app_ids:
            return {}
        now = time.time()
        result: Dict[int, Tuple[Dict[str, Any], bool]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return result
            placeholders = ",".join("?" for _ in app_ids)
            rows = self._db_conn.execute(
                f"SELECT app_id, payload, fetched_at, schema_version FROM hltb_cache "
                f"WHERE app_id IN ({placeholders})",
                app_ids,
            ).fetchall()
            for app_id, payload_str, fetched_at, schema_ver in rows:
                if int(schema_ver or 0) != HLTB_SCHEMA_VERSION:
                    continue
                try:
                    parsed = json.loads(payload_str)
                except Exception:
                    continue
                ttl = (
                    HLTB_CACHE_TTL_SECONDS
                    if parsed.get("status") == "ok"
                    else HLTB_ERROR_TTL_SECONDS
                )
                is_fresh = (now - float(fetched_at)) <= ttl
                parsed["cached"] = True
                result[int(app_id)] = (parsed, is_fresh)
        return result

    def _write_hltb_cache(
        self, app_id: int, game_name: str, payload: Dict[str, Any]
    ) -> None:
        if app_id <= 0:
            return
        now = time.time()
        to_store = dict(payload)
        to_store["cached"] = True
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.execute(
                """
                INSERT INTO hltb_cache(app_id, game_name, payload, fetched_at, schema_version)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(app_id) DO UPDATE SET
                    game_name = excluded.game_name,
                    payload = excluded.payload,
                    fetched_at = excluded.fetched_at,
                    schema_version = excluded.schema_version
                """,
                (app_id, game_name, json.dumps(to_store), now, HLTB_SCHEMA_VERSION),
            )
            self._db_conn.commit()

    def _read_metacritic_cache_batch(
        self, app_ids: List[int]
    ) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            placeholders = ",".join("?" for _ in app_ids)
            rows = self._db_conn.execute(
                f"SELECT app_id, score, url, fetched_at FROM metacritic_cache "
                f"WHERE app_id IN ({placeholders})",
                app_ids,
            ).fetchall()
            for app_id, score, url, fetched_at in rows:
                ttl = (
                    METACRITIC_CACHE_TTL_SECONDS
                    if score is not None
                    else METACRITIC_MISS_TTL_SECONDS
                )
                if (now - float(fetched_at)) <= ttl:
                    found[int(app_id)] = {
                        "score": int(score) if score is not None else None,
                        "url": str(url) if url else None,
                        "loaded": True,
                    }
        return found

    def _write_metacritic_cache(
        self, app_id: int, score: Optional[int], url: Optional[str]
    ) -> None:
        if app_id <= 0:
            return
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.execute(
                """
                INSERT INTO metacritic_cache(app_id, score, url, fetched_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(app_id) DO UPDATE SET
                    score = excluded.score,
                    url = excluded.url,
                    fetched_at = excluded.fetched_at
                """,
                (app_id, score, url, now),
            )
            self._db_conn.commit()

    def _fetch_metacritic_sync(self, app_id: int) -> Dict[str, Any]:
        if app_id <= 0 or time.time() < self._steam_rate_limit_until:
            return {"score": None, "url": None, "loaded": False}
        url = (
            f"https://store.steampowered.com/api/appdetails"
            f"?appids={app_id}&filters=metacritic"
        )
        try:
            data = self._http_get_json(url)
            parsed = parse_metacritic_response(app_id, data)
            self._write_metacritic_cache(app_id, parsed["score"], parsed["url"])
            return parsed
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                self._steam_rate_limit_until = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
                return {"score": None, "url": None, "loaded": False}
            if exc.code in (400, 404):
                self._write_metacritic_cache(app_id, None, None)
                return {"score": None, "url": None, "loaded": True}
            return {"score": None, "url": None, "loaded": False}
        except Exception as exc:
            decky.logger.info(f"Metacritic lookup failed for app {app_id}: {exc}")
            return {"score": None, "url": None, "loaded": False}

    def _read_owned_meta_cache(self, app_ids: List[int]) -> Dict[int, Dict[str, Any]]:
        if not app_ids:
            return {}
        now = time.time()
        found: Dict[int, Dict[str, Any]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            for idx in range(0, len(app_ids), 400):
                chunk = app_ids[idx : idx + 400]
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT app_id, name, app_type, is_dlc, header_image, franchises, developers, publishers, tag_ids, fetched_at "
                    f"FROM owned_app_meta WHERE app_id IN ({placeholders})",
                    chunk,
                ).fetchall()
                for app_id, name, app_type, is_dlc, header_img, franchises_str, developers_str, publishers_str, tag_ids_str, fetched_at in rows:
                    if not publishers_str or not tag_ids_str:
                        continue
                    if (now - float(fetched_at)) <= OWNED_META_TTL_SECONDS:
                        try:
                            franchises = json.loads(franchises_str)
                            developers = json.loads(developers_str)
                            publishers = json.loads(publishers_str)
                            tag_ids = json.loads(tag_ids_str)
                            found[int(app_id)] = {
                                "appId": int(app_id),
                                "name": str(name or ""),
                                "appType": _to_int(app_type),
                                "isDlc": bool(is_dlc),
                                "headerImage": str(header_img or ""),
                                "franchises": franchises if isinstance(franchises, list) else [],
                                "developers": developers if isinstance(developers, list) else [],
                                "publishers": publishers if isinstance(publishers, list) else [],
                                "tagIds": [int(t) for t in tag_ids if _to_int(t)] if isinstance(tag_ids, list) else [],
                            }
                        except Exception:
                            pass
        return found

    def _write_owned_meta_cache(self, items: List[Dict[str, Any]]) -> None:
        if not items:
            return
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.executemany(
                """
                INSERT INTO owned_app_meta(app_id, name, app_type, is_dlc, header_image, franchises, developers, publishers, tag_ids, fetched_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(app_id) DO UPDATE SET
                    name = excluded.name,
                    app_type = excluded.app_type,
                    is_dlc = excluded.is_dlc,
                    header_image = excluded.header_image,
                    franchises = excluded.franchises,
                    developers = excluded.developers,
                    publishers = excluded.publishers,
                    tag_ids = excluded.tag_ids,
                    fetched_at = excluded.fetched_at
                """,
                [
                    (
                        int(item["appId"]),
                        str(item.get("name") or ""),
                        _to_int(item.get("appType")),
                        1 if item.get("isDlc") else 0,
                        str(item.get("headerImage") or ""),
                        json.dumps(item.get("franchises") or []),
                        json.dumps(item.get("developers") or []),
                        json.dumps(item.get("publishers") or []),
                        json.dumps(item.get("tagIds") or []),
                        now,
                    )
                    for item in items
                    if _to_int(item.get("appId"))
                ],
            )
            self._db_conn.commit()

    def _read_collection_catalog_cache(
        self, collection_ids: List[str], country: str
    ) -> Dict[str, List[int]]:
        if not collection_ids:
            return {}
        now = time.time()
        found: Dict[str, List[int]] = {}
        with self._db_lock:
            if self._db_conn is None:
                return found
            for idx in range(0, len(collection_ids), 200):
                chunk = collection_ids[idx : idx + 200]
                placeholders = ",".join("?" for _ in chunk)
                rows = self._db_conn.execute(
                    f"SELECT collection_id, app_ids, fetched_at FROM collection_catalog_cache "
                    f"WHERE country = ? AND collection_id IN ({placeholders})",
                    [country, *chunk],
                ).fetchall()
                for cid, app_ids_str, fetched_at in rows:
                    if (now - float(fetched_at)) <= COLLECTION_CATALOG_TTL_SECONDS:
                        try:
                            parsed = json.loads(app_ids_str)
                            if isinstance(parsed, list):
                                found[str(cid)] = [int(a) for a in parsed if _to_int(a)]
                        except Exception:
                            pass
        return found

    def _write_collection_catalog_cache(
        self, collection_id: str, country: str, app_ids: List[int]
    ) -> None:
        if not collection_id:
            return
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.execute(
                """
                INSERT INTO collection_catalog_cache(collection_id, country, app_ids, fetched_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(collection_id, country) DO UPDATE SET
                    app_ids = excluded.app_ids,
                    fetched_at = excluded.fetched_at
                """,
                (collection_id, country, json.dumps(app_ids), now),
            )
            self._db_conn.commit()

    def _fetch_owned_meta_batch_sync(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        results: Dict[int, Dict[str, Any]] = {}
        capped = app_ids[:MAX_OWNED_SCAN_PER_CALL]
        for idx in range(0, len(capped), OWNED_SCAN_BATCH_SIZE):
            chunk = capped[idx : idx + OWNED_SCAN_BATCH_SIZE]
            input_payload = {
                "ids": [{"appid": int(aid)} for aid in chunk],
                "context": {
                    "language": "english",
                    "country_code": country,
                },
                "data_request": {
                    "include_assets": True,
                    "include_basic_info": True,
                    "include_tag_count": 10,
                },
            }
            encoded = urllib.parse.quote(json.dumps(input_payload, separators=(",", ":")))
            url = f"https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json={encoded}"
            try:
                resp = self._http_get_json(url)
                raw_items = (resp.get("response") or {}).get("store_items") or []
                parsed_chunk: List[Dict[str, Any]] = []
                returned_ids: set[int] = set()
                for raw_item in raw_items:
                    if not isinstance(raw_item, dict):
                        continue
                    parsed = parse_store_browse_item(raw_item, country)
                    aid = parsed["appId"]
                    if aid > 0:
                        returned_ids.add(aid)
                        entry = {
                            "appId": aid,
                            "name": parsed["name"],
                            "appType": parsed.get("appType"),
                            "isDlc": bool(parsed.get("isDlc")),
                            "headerImage": parsed["headerImage"],
                            "franchises": parsed.get("franchises") or [],
                            "developers": parsed.get("developers") or [],
                            "publishers": parsed.get("publishers") or [],
                            "tagIds": parsed.get("tagIds") or [],
                        }
                        results[aid] = entry
                        parsed_chunk.append(entry)
                # Cache missing/delisted IDs as empty stubs so we don't re-query them every open
                for aid in chunk:
                    if aid not in returned_ids:
                        stub = {
                            "appId": aid,
                            "name": f"App {aid}",
                            "appType": None,
                            "isDlc": False,
                            "headerImage": build_steam_asset_url(None, aid),
                            "franchises": [],
                            "developers": [],
                            "publishers": [],
                            "tagIds": [],
                        }
                        results[aid] = stub
                        parsed_chunk.append(stub)
                self._write_owned_meta_cache(parsed_chunk)
            except Exception as exc:
                decky.logger.warning(f"Owned metadata batch failed: {exc}")
        return results

    def _fetch_collection_app_ids_sync(
        self, kind: str, name: str, country: str, force_refresh: bool = False
    ) -> List[int]:
        cid = normalize_collection_id(kind, name)
        if not force_refresh:
            cached = self._read_collection_catalog_cache([cid], country)
            if cid in cached:
                return cached[cid]

        param_name = "developer" if kind == "developer" else "franchise"
        all_ids: List[int] = []
        seen: set[int] = set()

        for start in (0, 50):
            url = (
                "https://store.steampowered.com/search/results/"
                f"?query=&start={start}&count=50&category1=998"
                f"&{param_name}={urllib.parse.quote(name)}"
                f"&cc={urllib.parse.quote(country)}&infinite=1"
            )
            try:
                resp = self._http_get_json(url)
                if not isinstance(resp, dict):
                    break
                page_ids = parse_steam_search_app_ids(str(resp.get("results_html") or ""))
                for aid in page_ids:
                    if aid not in seen:
                        seen.add(aid)
                        all_ids.append(aid)
                total_count = _to_int(resp.get("total_count"), 0) or 0
                if total_count <= start + 50 or not page_ids:
                    break
            except Exception as exc:
                decky.logger.info(f"Collection catalog fetch failed for {cid}: {exc}")
                break

        self._write_collection_catalog_cache(cid, country, all_ids)
        return all_ids

    def _read_more_like_cache(self, app_id: int, country: str) -> Optional[List[int]]:
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return None
            row = self._db_conn.execute(
                "SELECT similar_ids, fetched_at FROM more_like_cache WHERE app_id = ? AND country = ?",
                (app_id, country),
            ).fetchone()
            if row is not None and (now - float(row[1])) <= MORE_LIKE_CACHE_TTL_SECONDS:
                try:
                    parsed = json.loads(row[0])
                    if isinstance(parsed, list):
                        return [int(a) for a in parsed if _to_int(a)]
                except Exception:
                    pass
        return None

    def _write_more_like_cache(self, app_id: int, country: str, similar_ids: List[int]) -> None:
        now = time.time()
        with self._db_lock:
            if self._db_conn is None:
                return
            self._db_conn.execute(
                """
                INSERT INTO more_like_cache(app_id, country, similar_ids, fetched_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(app_id, country) DO UPDATE SET
                    similar_ids = excluded.similar_ids,
                    fetched_at = excluded.fetched_at
                """,
                (app_id, country, json.dumps(similar_ids), now),
            )
            self._db_conn.commit()

    def _fetch_more_like_app_ids_sync(
        self, app_id: int, country: str, force_refresh: bool = False
    ) -> List[int]:
        if app_id <= 0:
            return []
        if not force_refresh:
            cached = self._read_more_like_cache(app_id, country)
            if cached is not None:
                return cached

        url = f"https://store.steampowered.com/recommended/morelike/app/{app_id}/?cc={urllib.parse.quote(country)}"
        similar_ids: List[int] = []
        try:
            page_html = self._http_get_text(
                url,
                headers={"Cookie": "birthtime=568022401; mature_content=1"},
            )
            similar_ids = [aid for aid in parse_steam_search_app_ids(page_html) if aid != app_id][:24]
        except Exception as exc:
            decky.logger.info(f"More Like This fetch failed for app {app_id}: {exc}")

        self._write_more_like_cache(app_id, country, similar_ids)
        return similar_ids

    def _fetch_tag_search_app_ids_sync(
        self, tag_ids: List[int], country: str, force_refresh: bool = False
    ) -> List[int]:
        clean_tags = [int(t) for t in tag_ids if _to_int(t) and int(t) > 0]
        if not clean_tags:
            return []
        csv_tags = ",".join(str(t) for t in clean_tags)
        cid = f"tag:{csv_tags}"
        if not force_refresh:
            cached = self._read_collection_catalog_cache([cid], country)
            if cid in cached:
                return cached[cid]

        url = (
            "https://store.steampowered.com/search/results/"
            f"?query=&start=0&count=30&category1=998"
            f"&tags={urllib.parse.quote(csv_tags)}&sort_by=Reviews_DESC"
            f"&cc={urllib.parse.quote(country)}&infinite=1"
        )
        found_ids: List[int] = []
        try:
            resp = self._http_get_json(url)
            if isinstance(resp, dict):
                found_ids = parse_steam_search_app_ids(str(resp.get("results_html") or ""))[:30]
        except Exception as exc:
            decky.logger.info(f"Tag search fetch failed for {cid}: {exc}")

        self._write_collection_catalog_cache(cid, country, found_ids)
        return found_ids

    def _compute_collection_metrics(
        self,
        collection: Dict[str, Any],
        catalog_app_ids: List[int],
        owned_set: set[int],
        wishlist_set: set[int],
        ignored_set: set[int],
        store_map: Dict[int, Dict[str, Any]],
        itad_overview_map: Dict[int, Dict[str, Any]],
        now_ts: float,
    ) -> Dict[str, Any]:
        missing_count = 0
        on_sale_count = 0
        best_discount = 0
        wishlisted_count = 0

        col_kind = str(collection.get("kind") or "franchise")
        col_name = str(collection.get("name") or "")

        for aid in catalog_app_ids:
            if aid in owned_set or aid in ignored_set:
                continue
            store = store_map.get(aid)
            if not is_released_collection_game(store, aid, now_ts, col_kind, col_name):
                continue
            missing_count += 1
            if aid in wishlist_set:
                wishlisted_count += 1
            steam_disc = max(0, _to_int(store.get("discountPct"), 0) or 0) if store else 0
            itad_ov = itad_overview_map.get(aid)
            itad_cur = itad_ov.get("current") if isinstance(itad_ov, dict) else None
            itad_disc = max(0, _to_int(itad_cur.get("cut"), 0) or 0) if isinstance(itad_cur, dict) else 0
            disc = max(steam_disc, itad_disc)
            if disc > 0:
                on_sale_count += 1
                if disc > best_discount:
                    best_discount = disc

        owned_count = int(collection.get("ownedCount") or 0)
        return {
            **collection,
            "totalKnownCount": owned_count + missing_count,
            "missingCount": missing_count,
            "onSaleCount": on_sale_count,
            "bestDiscountPct": best_discount,
            "wishlistedCount": wishlisted_count,
            "catalogLoaded": True,
        }

    # ------------------------------------------------------------------
    # Steam Wishlist & StoreBrowse Fetchers
    # ------------------------------------------------------------------

    def _fetch_steam_wishlist_sync(self, steam_id: str) -> Tuple[List[Dict[str, Any]], Optional[str]]:
        if not STEAMID64_RE.match(steam_id):
            return [], "Invalid or missing SteamID64"
        url = (
            "https://api.steampowered.com/IWishlistService/GetWishlist/v1/"
            f"?steamid={urllib.parse.quote(steam_id)}"
        )
        try:
            data = self._http_get_json(url)
            return parse_wishlist_response(data), None
        except urllib.error.HTTPError as exc:
            return [], f"Steam wishlist HTTP {exc.code}"
        except Exception as exc:
            return [], f"Steam wishlist fetch failed: {exc}"

    def _fetch_store_browse_batch_sync(
        self, app_ids: List[int], country: str
    ) -> Dict[int, Dict[str, Any]]:
        results: Dict[int, Dict[str, Any]] = {}
        for idx in range(0, len(app_ids), 50):
            chunk = app_ids[idx : idx + 50]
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
                    "include_tag_count": 10,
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
                        results[parsed["appId"]] = parsed
                        parsed_chunk.append(parsed)
                self._write_store_cache(parsed_chunk, country)
            except Exception as exc:
                decky.logger.warning(f"IStoreBrowseService batch failed: {exc}")
        return results

    # ------------------------------------------------------------------
    # IsThereAnyDeal Fetchers
    # ------------------------------------------------------------------

    def _lookup_itad_ids_sync(self, app_ids: List[int]) -> Dict[int, Optional[str]]:
        if not app_ids:
            return {}
        cached = self._read_itad_id_cache(app_ids)
        missing = [aid for aid in app_ids if aid not in cached]
        resolved = dict(cached)

        for idx in range(0, len(missing), 200):
            chunk = missing[idx : idx + 200]
            body = [f"app/{aid}" for aid in chunk]
            try:
                resp = self._http_post_json(
                    "https://api.isthereanydeal.com/lookup/id/shop/61/v1",
                    body,
                )
                chunk_map: Dict[int, Optional[str]] = {}
                if isinstance(resp, dict):
                    for aid in chunk:
                        val = resp.get(f"app/{aid}")
                        gid = str(val).strip() if val else None
                        chunk_map[aid] = gid
                        resolved[aid] = gid
                    self._write_itad_id_cache(chunk_map)
            except Exception as exc:
                decky.logger.info(f"ITAD lookup failed: {exc}")

        return resolved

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

        resolved: Dict[str, List[int]] = {}
        reverse_cache: Dict[int, Optional[str]] = {}
        for idx in range(0, len(clean_ids), 200):
            chunk = clean_ids[idx : idx + 200]
            try:
                resp = self._http_post_json(
                    "https://api.isthereanydeal.com/lookup/shop/61/id/v1",
                    chunk,
                )
                if isinstance(resp, dict):
                    for gid in chunk:
                        aids = extract_steam_app_ids_from_shop_ids(resp.get(gid))
                        resolved[gid] = aids
                        for aid in aids:
                            reverse_cache[aid] = gid
            except Exception as exc:
                decky.logger.info(f"ITAD reverse Steam ID lookup failed: {exc}")

        if reverse_cache:
            self._write_itad_id_cache(reverse_cache)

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
        itad_to_app = {gid: aid for aid, gid in missing_pairs if gid}

        itad_error: Optional[str] = None
        for idx in range(0, len(missing_pairs), 200):
            chunk = missing_pairs[idx : idx + 200]
            gids = [gid for _, gid in chunk if gid]
            shops_qs = (
                f"&shops={urllib.parse.quote(','.join(str(s) for s in clean_shops))}"
                if clean_shops
                else ""
            )
            url = (
                "https://api.isthereanydeal.com/games/overview/v2"
                f"?country={urllib.parse.quote(country)}{shops_qs}&key={urllib.parse.quote(api_key)}"
            )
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
                        results[aid] = parsed
                # Ensure games returned with no active overview still don't thrash lookups
                for aid, gid in chunk:
                    if aid not in chunk_parsed:
                        empty_entry = {
                            "itadId": gid,
                            "itadUrl": None,
                            "bundledCount": 0,
                            "current": None,
                            "lowest": None,
                        }
                        chunk_parsed[aid] = empty_entry
                        results[aid] = empty_entry
                self._write_itad_overview_cache(chunk_parsed, cache_scope)
            except urllib.error.HTTPError as exc:
                if exc.code in (401, 403):
                    itad_error = "Invalid IsThereAnyDeal API key (HTTP 401/403)."
                    break
                if exc.code == 429:
                    itad_error = "IsThereAnyDeal rate limit reached; try again shortly."
                    break
                itad_error = f"IsThereAnyDeal error (HTTP {exc.code})."
            except Exception as exc:
                itad_error = f"IsThereAnyDeal request failed: {exc}"

        return results, itad_error

    # ------------------------------------------------------------------
    # HowLongToBeat Fetcher (Dynamic Next.js Endpoint Discovery + Token)
    # ------------------------------------------------------------------

    def _discover_hltb_config_sync(self, force_refresh: bool = False) -> Tuple[str, Optional[str]]:
        if not force_refresh and self._hltb_config is not None:
            search_url, init_url, fetched_at = self._hltb_config
            if (time.time() - fetched_at) < HLTB_CONFIG_TTL_SECONDS:
                return search_url, init_url

        discovered_search: Optional[str] = None
        discovered_init: Optional[str] = None

        try:
            homepage = self._http_get_text("https://howlongtobeat.com/")
            chunk_paths = NEXT_SCRIPT_RE.findall(homepage)
            prioritized = sorted(
                dict.fromkeys(chunk_paths),
                key=lambda p: 0 if ("_app" in p or "layout" in p) else 1,
            )[:25]

            for chunk in prioritized:
                chunk_url = chunk if chunk.startswith("http") else f"https://howlongtobeat.com{chunk}"
                try:
                    js = self._http_get_text(
                        chunk_url,
                        headers={"Referer": "https://howlongtobeat.com/"},
                    )
                except Exception:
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
        except Exception as exc:
            decky.logger.info(f"HLTB config discovery fallback to default: {exc}")

        search_path = discovered_search or "/api/search/site"
        init_path = discovered_init or f"{search_path}/init"
        search_url = f"https://howlongtobeat.com{search_path}"
        init_url = f"https://howlongtobeat.com{init_path}"

        self._hltb_config = (search_url, init_url, time.time())
        return search_url, init_url

    def _get_hltb_auth_sync(
        self, init_url: str, force_refresh: bool = False
    ) -> Optional[Tuple[str, Optional[str], Optional[Any]]]:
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

        # 1. Fetch wishlist entries (public Steam Web API + optional client DynamicStore list)
        wishlist_entries, steam_err = await asyncio.to_thread(
            self._fetch_steam_wishlist_sync,
            effective_steam_id,
        )

        clean_client_ids: List[int] = []
        if isinstance(client_app_ids, list):
            for raw_id in client_app_ids:
                aid = _to_int(raw_id)
                if aid is not None and aid > 0:
                    clean_client_ids.append(aid)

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
            }

        app_ids = list(merged_map.keys())

        # 2. Fetch Steam store metadata (cache + batched IStoreBrowseService)
        store_map = (
            {}
            if force_refresh
            else await asyncio.to_thread(self._read_store_cache, app_ids, effective_country)
        )
        missing_store_ids = [aid for aid in app_ids if aid not in store_map]
        if missing_store_ids:
            fetched_store = await asyncio.to_thread(
                self._fetch_store_browse_batch_sync,
                missing_store_ids,
                effective_country,
            )
            store_map.update(fetched_store)

        itad_shops = settings.get("itadShops") or []
        itad_drm_filter = str(settings.get("itadDrmFilter") or "all")

        # 3. Map AppIDs -> ITAD UUIDs (keyless) & optionally fetch ITAD Overview (keyed)
        itad_id_map: Dict[int, Optional[str]] = {}
        itad_overview_map: Dict[int, Dict[str, Any]] = {}
        itad_error: Optional[str] = None
        try:
            itad_id_map = await asyncio.to_thread(self._lookup_itad_ids_sync, app_ids)
            if itad_key and itad_id_map:
                itad_overview_map, itad_error = await asyncio.to_thread(
                    self._fetch_itad_overview_sync,
                    itad_id_map,
                    effective_country,
                    itad_key,
                    force_refresh,
                    itad_shops,
                    itad_drm_filter,
                )
        except Exception as exc:
            itad_error = f"ITAD integration warning: {exc}"

        # 4. Attach cached HLTB and Metacritic rows immediately without network delay
        hltb_cached = await asyncio.to_thread(self._read_hltb_cache_batch, app_ids)
        mc_cached = await asyncio.to_thread(self._read_metacritic_cache_batch, app_ids)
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
        }

    def _fetch_hltb_batch_sync(self, games: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
        capped = games[:10]
        clean_games: List[Tuple[int, str]] = []
        for g in capped:
            if not isinstance(g, dict):
                continue
            aid = _to_int(g.get("appId"))
            name = str(g.get("name") or "").strip()
            if aid and aid > 0 and name:
                clean_games.append((aid, name))

        if not clean_games:
            return {}

        cached_map = self._read_hltb_cache_batch([aid for aid, _ in clean_games])
        out: Dict[str, Dict[str, Any]] = {}
        live_count = 0

        for aid, name in clean_games:
            cached = cached_map.get(aid)
            if cached is not None and cached[1]:
                out[str(aid)] = cached[0]
                continue

            if live_count > 0:
                time.sleep(0.25)
            live_count += 1

            try:
                parsed = self._query_hltb_sync(aid, name)
                self._write_hltb_cache(aid, name, parsed)
                out[str(aid)] = parsed
            except Exception as exc:
                decky.logger.info(f"HLTB lookup failed for '{name}': {exc}")
                if cached is not None:
                    out[str(aid)] = cached[0]
                else:
                    err_entry = {
                        "status": "error",
                        "gameName": None,
                        "mainHours": None,
                        "mainExtraHours": None,
                        "completionistHours": None,
                        "allStylesHours": None,
                        "cached": False,
                    }
                    self._write_hltb_cache(aid, name, err_entry)
                    out[str(aid)] = err_entry

        return out

    async def fetch_hltb_batch(self, games: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        if not isinstance(games, list) or not games:
            return {"results": {}}
        results = await asyncio.to_thread(self._fetch_hltb_batch_sync, games)
        return {"results": results}

    def _fetch_metacritic_batch_sync(self, app_ids: List[int]) -> Dict[str, Dict[str, Any]]:
        clean_ids: List[int] = []
        seen: set[int] = set()
        for raw_id in app_ids[:10]:
            aid = _to_int(raw_id)
            if aid and aid > 0 and aid not in seen:
                seen.add(aid)
                clean_ids.append(aid)
        if not clean_ids:
            return {}

        cached = self._read_metacritic_cache_batch(clean_ids)
        out: Dict[str, Dict[str, Any]] = {}
        live_count = 0

        for aid in clean_ids:
            if aid in cached:
                out[str(aid)] = cached[aid]
                continue
            if live_count > 0:
                time.sleep(0.15)
            live_count += 1
            out[str(aid)] = self._fetch_metacritic_sync(aid)

        return out

    async def fetch_metacritic_batch(
        self, app_ids: Optional[List[int]] = None
    ) -> Dict[str, Any]:
        if not isinstance(app_ids, list) or not app_ids:
            return {"results": {}}
        results = await asyncio.to_thread(self._fetch_metacritic_batch_sync, app_ids)
        return {"results": results}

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

        itad_id: Optional[str] = None
        itad_url: Optional[str] = None
        deals: List[Dict[str, Any]] = []
        itad_error: Optional[str] = None

        if aid > 0:
            id_map = await asyncio.to_thread(self._lookup_itad_ids_sync, [aid])
            itad_id = id_map.get(aid)
            cached_ov = await asyncio.to_thread(
                self._read_itad_overview_cache, [aid], cache_scope
            )
            if aid in cached_ov:
                itad_url = cached_ov[aid].get("itadUrl")

        if itad_key and itad_id:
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
                raw_prices = await asyncio.to_thread(self._http_post_json, url, [itad_id])
                deals = parse_itad_prices_response(raw_prices)
                if drm_filter != "all":
                    deals = [d for d in deals if matches_itad_drm_filter(d, drm_filter)]
            except urllib.error.HTTPError as exc:
                if exc.code in (401, 403):
                    itad_error = "Invalid IsThereAnyDeal API key (HTTP 401/403)."
                else:
                    itad_error = f"ITAD prices request failed (HTTP {exc.code})."
            except Exception as exc:
                itad_error = f"ITAD prices request failed: {exc}"

        hltb_entry: Optional[Dict[str, Any]] = None
        if aid > 0 and game_name:
            batch_res = await self.fetch_hltb_batch([{"appId": aid, "name": game_name}])
            hltb_entry = (batch_res.get("results") or {}).get(str(aid))

        mc_entry: Dict[str, Any] = {"score": None, "url": None, "loaded": False}
        if aid > 0:
            mc_res = await self.fetch_metacritic_batch([aid])
            mc_entry = (mc_res.get("results") or {}).get(str(aid)) or mc_entry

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
        hltb_cached = await asyncio.to_thread(self._read_hltb_cache_batch, app_ids)
        mc_cached = await asyncio.to_thread(self._read_metacritic_cache_batch, app_ids)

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

    async def get_collections_overview(
        self,
        owned_app_ids: Optional[List[int]] = None,
        wishlist_app_ids: Optional[List[int]] = None,
        ignored_app_ids: Optional[List[int]] = None,
        country: str = "US",
        force_refresh: bool = False,
    ) -> Dict[str, Any]:
        with self._settings_lock:
            settings = dict(self._settings)

        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_shops = sorted(
            {int(s) for s in (settings.get("itadShops") or []) if isinstance(s, int) and s > 0}
        )
        drm_filter = str(settings.get("itadDrmFilter") or "all")
        itad_cache_scope = build_itad_cache_scope(effective_country, itad_shops, drm_filter)

        clean_owned: List[int] = []
        owned_set: set[int] = set()
        if isinstance(owned_app_ids, list):
            for raw_id in owned_app_ids:
                aid = _to_int(raw_id)
                if aid and 0 < aid < 2147483648 and aid not in owned_set:
                    owned_set.add(aid)
                    clean_owned.append(aid)

        if not clean_owned:
            return {
                "status": "empty",
                "collections": [],
                "ownedCount": 0,
                "scannedOwnedCount": 0,
                "country": effective_country,
                "fetchedAt": time.time(),
                "message": "No owned Steam games were detected in the local Steam client.",
            }

        wishlist_set: set[int] = set()
        if isinstance(wishlist_app_ids, list):
            for raw_id in wishlist_app_ids:
                aid = _to_int(raw_id)
                if aid and aid > 0:
                    wishlist_set.add(aid)

        ignored_set: set[int] = set()
        if isinstance(ignored_app_ids, list):
            for raw_id in ignored_app_ids:
                aid = _to_int(raw_id)
                if aid and aid > 0:
                    ignored_set.add(aid)
        local_ignored = await asyncio.to_thread(self._read_ignored_app_ids_sync)
        ignored_set.update(local_ignored)

        meta_map = (
            {}
            if force_refresh
            else await asyncio.to_thread(self._read_owned_meta_cache, clean_owned)
        )
        missing_meta_ids = [aid for aid in clean_owned if aid not in meta_map]
        if missing_meta_ids:
            fetched_meta = await asyncio.to_thread(
                self._fetch_owned_meta_batch_sync,
                missing_meta_ids,
                effective_country,
            )
            meta_map.update(fetched_meta)

        ordered_meta = [meta_map[aid] for aid in clean_owned if aid in meta_map]
        collections = build_collections_from_owned_meta(ordered_meta)

        # Hydrate any collections that already have fresh catalog + store caches without blocking on network
        collection_ids = [c["id"] for c in collections]
        cached_catalogs = (
            {}
            if force_refresh
            else await asyncio.to_thread(
                self._read_collection_catalog_cache, collection_ids, effective_country
            )
        )
        if cached_catalogs:
            candidate_ids: List[int] = []
            seen_cands: set[int] = set()
            for app_list in cached_catalogs.values():
                for aid in app_list:
                    if aid not in owned_set and aid not in ignored_set and aid not in seen_cands:
                        seen_cands.add(aid)
                        candidate_ids.append(aid)

            store_map = await asyncio.to_thread(
                self._read_store_cache, candidate_ids, effective_country
            )
            itad_ov_map = await asyncio.to_thread(
                self._read_itad_overview_cache, candidate_ids, itad_cache_scope
            )
            now_ts = time.time()

            hydrated: List[Dict[str, Any]] = []
            for col in collections:
                cat_ids = cached_catalogs.get(col["id"])
                if cat_ids is not None:
                    unowned_ids = [a for a in cat_ids if a not in owned_set and a not in ignored_set]
                    # Only mark catalogLoaded if every unowned candidate already has store cache
                    if all(a in store_map for a in unowned_ids):
                        metrics = self._compute_collection_metrics(
                            col,
                            cat_ids,
                            owned_set,
                            wishlist_set,
                            ignored_set,
                            store_map,
                            itad_ov_map,
                            now_ts,
                        )
                        # Drop single-game franchises (only 1 game total on Steam)
                        if (metrics.get("totalKnownCount") or 0) < 2:
                            continue
                        hydrated.append(metrics)
                        continue
                hydrated.append(col)
            collections = hydrated

        return {
            "status": "ok",
            "collections": collections,
            "ownedCount": len(clean_owned),
            "scannedOwnedCount": len(ordered_meta),
            "country": effective_country,
            "fetchedAt": time.time(),
            "message": None,
        }

    async def enrich_collections_batch(
        self,
        collections_batch: Optional[List[Dict[str, Any]]] = None,
        owned_app_ids: Optional[List[int]] = None,
        wishlist_app_ids: Optional[List[int]] = None,
        ignored_app_ids: Optional[List[int]] = None,
        country: str = "US",
    ) -> Dict[str, Any]:
        if not isinstance(collections_batch, list) or not collections_batch:
            return {"results": {}}

        with self._settings_lock:
            settings = dict(self._settings)

        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_key = settings["itadApiKey"]
        itad_shops = sorted(
            {int(s) for s in (settings.get("itadShops") or []) if isinstance(s, int) and s > 0}
        )
        drm_filter = str(settings.get("itadDrmFilter") or "all")
        itad_cache_scope = build_itad_cache_scope(effective_country, itad_shops, drm_filter)

        owned_set = {
            aid for raw in (owned_app_ids or []) if (aid := _to_int(raw)) and aid > 0
        }
        wishlist_set = {
            aid for raw in (wishlist_app_ids or []) if (aid := _to_int(raw)) and aid > 0
        }
        ignored_set = {
            aid for raw in (ignored_app_ids or []) if (aid := _to_int(raw)) and aid > 0
        }
        local_ignored = await asyncio.to_thread(self._read_ignored_app_ids_sync)
        ignored_set.update(local_ignored)

        capped = collections_batch[:6]
        catalog_by_cid: Dict[str, Tuple[Dict[str, Any], List[int]]] = {}
        all_unowned_ids: List[int] = []
        seen_unowned: set[int] = set()

        def _fetch_catalogs() -> Dict[str, Tuple[Dict[str, Any], List[int]]]:
            out_map: Dict[str, Tuple[Dict[str, Any], List[int]]] = {}
            for idx, raw_col in enumerate(capped):
                if not isinstance(raw_col, dict):
                    continue
                kind = "developer" if raw_col.get("kind") == "developer" else "franchise"
                name = str(raw_col.get("name") or "").strip()
                if not name:
                    continue
                cid = str(raw_col.get("id") or normalize_collection_id(kind, name))
                if idx > 0:
                    time.sleep(0.1)
                cat_ids = self._fetch_collection_app_ids_sync(kind, name, effective_country)
                out_map[cid] = (raw_col, cat_ids)
            return out_map

        catalog_by_cid = await asyncio.to_thread(_fetch_catalogs)
        for _, (_, cat_ids) in catalog_by_cid.items():
            for aid in cat_ids:
                if aid not in owned_set and aid not in ignored_set and aid not in seen_unowned:
                    seen_unowned.add(aid)
                    all_unowned_ids.append(aid)

        store_map = await asyncio.to_thread(
            self._read_store_cache, all_unowned_ids, effective_country
        )
        missing_store_ids = [aid for aid in all_unowned_ids if aid not in store_map]
        if missing_store_ids:
            fetched_store = await asyncio.to_thread(
                self._fetch_store_browse_batch_sync,
                missing_store_ids,
                effective_country,
            )
            store_map.update(fetched_store)

        itad_ov_map: Dict[int, Dict[str, Any]] = {}
        if itad_key and all_unowned_ids:
            itad_ov_map = await asyncio.to_thread(
                self._read_itad_overview_cache, all_unowned_ids, itad_cache_scope
            )

        now_ts = time.time()
        results: Dict[str, Dict[str, Any]] = {}
        for cid, (raw_col, cat_ids) in catalog_by_cid.items():
            metrics = self._compute_collection_metrics(
                raw_col,
                cat_ids,
                owned_set,
                wishlist_set,
                ignored_set,
                store_map,
                itad_ov_map,
                now_ts,
            )
            results[cid] = {
                "totalKnownCount": metrics["totalKnownCount"],
                "missingCount": metrics["missingCount"],
                "onSaleCount": metrics["onSaleCount"],
                "bestDiscountPct": metrics["bestDiscountPct"],
                "wishlistedCount": metrics["wishlistedCount"],
                "catalogLoaded": True,
            }

        return {"results": results}

    async def get_collection_games(
        self,
        kind: str = "franchise",
        name: str = "",
        owned_app_ids: Optional[List[int]] = None,
        wishlist_app_ids: Optional[List[int]] = None,
        ignored_app_ids: Optional[List[int]] = None,
        country: str = "US",
        force_refresh: bool = False,
        collection_owned_app_ids: Optional[List[int]] = None,
    ) -> Dict[str, Any]:
        clean_kind = "developer" if str(kind or "").strip().lower() == "developer" else "franchise"
        clean_name = WHITESPACE_RE.sub(" ", str(name or "").strip())
        cid = normalize_collection_id(clean_kind, clean_name)

        with self._settings_lock:
            settings = dict(self._settings)

        effective_country = normalize_country(settings["country"], fallback=country or "US")
        itad_key = settings["itadApiKey"]
        itad_shops = sorted(
            {int(s) for s in (settings.get("itadShops") or []) if isinstance(s, int) and s > 0}
        )
        drm_filter = str(settings.get("itadDrmFilter") or "all")

        if not clean_name:
            return {
                "status": "error",
                "collectionId": cid,
                "kind": clean_kind,
                "name": clean_name,
                "ownedCount": 0,
                "ownedAppIds": [],
                "totalGamesCount": 0,
                "items": [],
                "ownedItems": [],
                "country": effective_country,
                "itadConfigured": bool(itad_key),
                "itadError": None,
                "fetchedAt": time.time(),
                "message": "Missing collection name.",
            }

        owned_set = {
            aid for raw in (owned_app_ids or []) if (aid := _to_int(raw)) and aid > 0
        }
        ignored_set = {
            aid for raw in (ignored_app_ids or []) if (aid := _to_int(raw)) and aid > 0
        }
        local_ignored = await asyncio.to_thread(self._read_ignored_app_ids_sync)
        ignored_set.update(local_ignored)

        catalog_app_ids = await asyncio.to_thread(
            self._fetch_collection_app_ids_sync,
            clean_kind,
            clean_name,
            effective_country,
            force_refresh,
        )

        owned_in_collection: List[int] = []
        seen_owned_in_col: set[int] = set()
        for aid in catalog_app_ids:
            if aid in owned_set and aid not in seen_owned_in_col:
                seen_owned_in_col.add(aid)
                owned_in_collection.append(aid)
        for raw in (collection_owned_app_ids or []):
            aid = _to_int(raw)
            if aid and aid > 0 and aid not in seen_owned_in_col:
                seen_owned_in_col.add(aid)
                owned_in_collection.append(aid)

        unowned_candidates = [
            aid for aid in catalog_app_ids if aid not in owned_set and aid not in ignored_set
        ]

        all_store_ids: List[int] = []
        seen_store_ids: set[int] = set()
        for aid in [*unowned_candidates, *owned_in_collection]:
            if aid not in seen_store_ids:
                seen_store_ids.add(aid)
                all_store_ids.append(aid)

        store_map = (
            {}
            if force_refresh
            else await asyncio.to_thread(self._read_store_cache, all_store_ids, effective_country)
        )
        missing_store_ids = [aid for aid in all_store_ids if aid not in store_map]
        if missing_store_ids:
            fetched_store = await asyncio.to_thread(
                self._fetch_store_browse_batch_sync,
                missing_store_ids,
                effective_country,
            )
            store_map.update(fetched_store)

        owned_meta_map = (
            await asyncio.to_thread(self._read_owned_meta_cache, owned_in_collection)
            if owned_in_collection
            else {}
        )

        now_ts = time.time()
        released_unowned_ids = [
            aid
            for aid in unowned_candidates
            if is_released_collection_game(store_map.get(aid), aid, now_ts, clean_kind, clean_name)
        ]

        itad_id_map: Dict[int, Optional[str]] = {}
        itad_overview_map: Dict[int, Dict[str, Any]] = {}
        itad_error: Optional[str] = None
        if released_unowned_ids:
            try:
                itad_id_map = await asyncio.to_thread(
                    self._lookup_itad_ids_sync, released_unowned_ids
                )
                if itad_key and itad_id_map:
                    itad_overview_map, itad_error = await asyncio.to_thread(
                        self._fetch_itad_overview_sync,
                        itad_id_map,
                        effective_country,
                        itad_key,
                        force_refresh,
                        itad_shops,
                        drm_filter,
                    )
            except Exception as exc:
                itad_error = f"ITAD integration warning: {exc}"

        all_enrich_ids = list(dict.fromkeys([*released_unowned_ids, *owned_in_collection]))
        hltb_cached = await asyncio.to_thread(self._read_hltb_cache_batch, all_enrich_ids)
        mc_cached = await asyncio.to_thread(self._read_metacritic_cache_batch, all_enrich_ids)

        items: List[Dict[str, Any]] = []
        for idx, aid in enumerate(released_unowned_ids):
            store = store_map[aid]
            hltb_entry: Optional[Dict[str, Any]] = None
            if aid in hltb_cached:
                hltb_entry, _ = hltb_cached[aid]
            mc_entry = mc_cached.get(aid)
            items.append(
                {
                    **store,
                    "wishlistOrder": idx,
                    "priority": 0,
                    "dateAdded": 0,
                    "itadId": itad_id_map.get(aid),
                    "itad": itad_overview_map.get(aid),
                    "hltb": hltb_entry,
                    "metacriticScore": mc_entry["score"] if mc_entry else None,
                    "metacriticUrl": mc_entry["url"] if mc_entry else None,
                    "metacriticLoaded": bool(mc_entry and mc_entry.get("loaded")),
                }
            )

        owned_items: List[Dict[str, Any]] = []
        for idx, aid in enumerate(owned_in_collection):
            raw_store = store_map.get(aid)
            meta_fb = owned_meta_map.get(aid)
            if isinstance(raw_store, dict):
                app_type = raw_store.get("appType")
                if raw_store.get("isDlc") or (app_type is not None and app_type != 0):
                    continue
            store = raw_store if _store_has_real_name(raw_store, aid) else None
            if store is None:
                fb_name = str((meta_fb or {}).get("name") or "").strip()
                if not fb_name or fb_name == f"App {aid}":
                    continue
                store = {
                    "appId": aid,
                    "country": effective_country,
                    "name": fb_name,
                    "shortDescription": "",
                    "headerImage": str((meta_fb or {}).get("headerImage") or "")
                    or build_steam_asset_url(None, aid),
                    "developers": (meta_fb or {}).get("developers") or [],
                    "publishers": [],
                    "franchises": (meta_fb or {}).get("franchises") or [],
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
            hltb_entry = None
            if aid in hltb_cached:
                hltb_entry, _ = hltb_cached[aid]
            mc_entry = mc_cached.get(aid)
            owned_items.append(
                {
                    **store,
                    "wishlistOrder": idx,
                    "priority": 0,
                    "dateAdded": 0,
                    "itadId": None,
                    "itad": None,
                    "hltb": hltb_entry,
                    "metacriticScore": mc_entry["score"] if mc_entry else None,
                    "metacriticUrl": mc_entry["url"] if mc_entry else None,
                    "metacriticLoaded": bool(mc_entry and mc_entry.get("loaded")),
                }
            )

        return {
            "status": "ok",
            "collectionId": cid,
            "kind": clean_kind,
            "name": clean_name,
            "ownedCount": len(owned_items),
            "ownedAppIds": [g["appId"] for g in owned_items],
            "totalGamesCount": len(owned_items) + len(items),
            "items": items,
            "ownedItems": owned_items,
            "country": effective_country,
            "itadConfigured": bool(itad_key),
            "itadError": itad_error,
            "fetchedAt": time.time(),
            "message": None,
        }

    async def get_recommendations(
        self,
        owned_games: Optional[List[Dict[str, Any]]] = None,
        excluded_app_ids: Optional[List[int]] = None,
        country: str = "US",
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

        # Parse owned_games signals (accepts dicts {appId, playtimeMinutes, lastPlayed} or raw ints)
        clean_signals: List[Dict[str, Any]] = []
        owned_set: set[int] = set()
        if isinstance(owned_games, list):
            for entry in owned_games:
                if isinstance(entry, dict):
                    aid = _to_int(entry.get("appId") or entry.get("appid"))
                    mins = max(0, _to_int(entry.get("playtimeMinutes"), 0) or 0)
                    lp = max(0, _to_int(entry.get("lastPlayed"), 0) or 0)
                else:
                    aid = _to_int(entry)
                    mins = 0
                    lp = 0
                if aid and 0 < aid < 2147483648 and aid not in owned_set:
                    owned_set.add(aid)
                    clean_signals.append(
                        {"appId": aid, "playtimeMinutes": mins, "lastPlayed": lp}
                    )

        if not clean_signals:
            return {
                "status": "empty",
                "items": [],
                "profileSummary": {
                    "ownedCount": 0,
                    "playedCount": 0,
                    "anchorCount": 0,
                    "franchiseCount": 0,
                    "developerCount": 0,
                },
                "excludedCount": 0,
                "country": effective_country,
                "itadConfigured": bool(itad_key),
                "itadError": None,
                "fetchedAt": time.time(),
                "message": "No owned Steam games were detected in your local Steam client.",
            }

        excluded_set: set[int] = set(owned_set)
        if isinstance(excluded_app_ids, list):
            for raw_id in excluded_app_ids:
                aid = _to_int(raw_id)
                if aid and aid > 0:
                    excluded_set.add(aid)
        local_ignored = await asyncio.to_thread(self._read_ignored_app_ids_sync)
        excluded_set.update(local_ignored)

        # 1. Load/scan owned game metadata (franchises, developers, publishers, tagIds)
        clean_owned_ids = [s["appId"] for s in clean_signals]
        meta_map = (
            {}
            if force_refresh
            else await asyncio.to_thread(self._read_owned_meta_cache, clean_owned_ids)
        )
        missing_meta_ids = [aid for aid in clean_owned_ids if aid not in meta_map]
        if missing_meta_ids:
            fetched_meta = await asyncio.to_thread(
                self._fetch_owned_meta_batch_sync,
                missing_meta_ids,
                effective_country,
            )
            meta_map.update(fetched_meta)

        now_ts = time.time()
        profile = build_taste_profile(clean_signals, meta_map, now_ts)

        # 2. Gather candidate AppIDs concurrently from Franchises, Developers, More Like This, and Top Tags
        def _gather_candidates_sync() -> Tuple[Dict[int, Dict[str, Any]], int]:
            provenance_by_id: Dict[int, Dict[str, Any]] = {}
            hidden_count = 0

            def _ensure_prov(aid: int) -> Dict[str, Any]:
                prov = provenance_by_id.get(aid)
                if prov is None:
                    prov = {
                        "franchises": [],
                        "developers": [],
                        "similar": [],
                        "tagHits": 0,
                        "rawWeight": 0.0,
                    }
                    provenance_by_id[aid] = prov
                return prov

            tasks: List[Tuple[str, Any, Any]] = []
            for f in profile["topFranchises"]:
                tasks.append(("franchise", f, lambda n=f["name"]: self._fetch_collection_app_ids_sync("franchise", n, effective_country, force_refresh)))
            for d in profile["topDevelopers"]:
                tasks.append(("developer", d, lambda n=d["name"]: self._fetch_collection_app_ids_sync("developer", n, effective_country, force_refresh)))
            for a in profile["anchorGames"]:
                tasks.append(("similar", a, lambda aid=a["appId"]: self._fetch_more_like_app_ids_sync(aid, effective_country, force_refresh)))
            for tq in profile["topTagQueries"]:
                tasks.append(("tag", tq, lambda tids=tq: self._fetch_tag_search_app_ids_sync(tids, effective_country, force_refresh)))

            fetched_results: List[Tuple[str, Any, List[int]]] = []
            if tasks:
                with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
                    future_map = {
                        pool.submit(fn): (kind, meta) for kind, meta, fn in tasks
                    }
                    for fut in concurrent.futures.as_completed(future_map):
                        kind, meta = future_map[fut]
                        try:
                            ids = fut.result() or []
                        except Exception:
                            ids = []
                        fetched_results.append((kind, meta, ids))

            excluded_seen: set[int] = set()
            for kind, meta, app_ids in fetched_results:
                for rank_idx, aid in enumerate(app_ids):
                    if aid in excluded_set:
                        if aid not in owned_set and aid not in excluded_seen:
                            excluded_seen.add(aid)
                            hidden_count += 1
                        continue
                    prov = _ensure_prov(aid)
                    if kind == "franchise":
                        prov["franchises"].append((meta["name"], float(meta["weight"])))
                        prov["rawWeight"] += 30.0 + min(18.0, float(meta["weight"]) * 2.0)
                    elif kind == "developer":
                        prov["developers"].append((meta["name"], float(meta["weight"])))
                        prov["rawWeight"] += 22.0 + min(14.0, float(meta["weight"]) * 1.5)
                    elif kind == "similar":
                        prov["similar"].append((meta["name"], float(meta["weight"]), rank_idx))
                        prov["rawWeight"] += max(6.0, 20.0 - rank_idx * 0.5)
                    elif kind == "tag":
                        prov["tagHits"] += 1
                        prov["rawWeight"] += max(4.0, 10.0 - rank_idx * 0.2)

            return provenance_by_id, hidden_count

        provenance_by_id, excluded_count = await asyncio.to_thread(_gather_candidates_sync)

        if not provenance_by_id:
            return {
                "status": "ok",
                "items": [],
                "profileSummary": {
                    "ownedCount": len(clean_signals),
                    "playedCount": profile["playedCount"],
                    "anchorCount": len(profile["anchorGames"]),
                    "franchiseCount": len(profile["topFranchises"]),
                    "developerCount": len(profile["topDevelopers"]),
                },
                "excludedCount": excluded_count,
                "country": effective_country,
                "itadConfigured": bool(itad_key),
                "itadError": None,
                "fetchedAt": time.time(),
                "message": None,
            }

        # 3. Take top candidates by raw provenance weight and fetch full Steam StoreBrowse metadata
        ranked_cand_ids = [
            aid
            for aid, _ in sorted(
                provenance_by_id.items(),
                key=lambda kv: (-float(kv[1]["rawWeight"]), kv[0]),
            )[:RECOMMENDATIONS_MAX_CANDIDATES]
        ]

        store_map = (
            {}
            if force_refresh
            else await asyncio.to_thread(self._read_store_cache, ranked_cand_ids, effective_country)
        )
        missing_store_ids = [aid for aid in ranked_cand_ids if aid not in store_map]
        if missing_store_ids:
            fetched_store = await asyncio.to_thread(
                self._fetch_store_browse_batch_sync,
                missing_store_ids,
                effective_country,
            )
            store_map.update(fetched_store)

        # 4. Filter low-signal items and score remaining candidates
        scored_entries: List[Tuple[float, int, Dict[str, Any], str, str]] = []
        for aid in ranked_cand_ids:
            store = store_map.get(aid)
            prov = provenance_by_id[aid]

            # If a candidate came ONLY from franchise or developer search, verify membership
            verified_franchises: List[Tuple[str, float]] = []
            for fname, fw in prov["franchises"]:
                if is_released_collection_game(store, aid, now_ts, "franchise", fname):
                    verified_franchises.append((fname, fw))
            verified_developers: List[Tuple[str, float]] = []
            for dname, dw in prov["developers"]:
                if is_released_collection_game(store, aid, now_ts, "developer", dname):
                    verified_developers.append((dname, dw))

            has_other_source = bool(prov["similar"]) or int(prov["tagHits"]) > 0
            if not verified_franchises and not verified_developers:
                if not has_other_source or not is_released_collection_game(store, aid, now_ts):
                    continue

            clean_prov = {
                **prov,
                "franchises": verified_franchises,
                "developers": verified_developers,
            }
            score, reason, source = score_recommendation_candidate(
                store, clean_prov, profile["tagWeights"]
            )
            scored_entries.append((score, aid, store, reason, source))

        scored_entries.sort(key=lambda entry: (-entry[0], -(entry[2].get("reviewCount") or 0), entry[1]))
        top_entries = scored_entries[:RECOMMENDATIONS_MAX_RESULTS]
        final_ids = [entry[1] for entry in top_entries]

        # 5. Enrich top recommendations with ITAD prices/lows + cached HLTB & Metacritic
        itad_id_map: Dict[int, Optional[str]] = {}
        itad_overview_map: Dict[int, Dict[str, Any]] = {}
        itad_error: Optional[str] = None
        if final_ids:
            try:
                itad_id_map = await asyncio.to_thread(self._lookup_itad_ids_sync, final_ids)
                if itad_key and itad_id_map:
                    itad_overview_map, itad_error = await asyncio.to_thread(
                        self._fetch_itad_overview_sync,
                        itad_id_map,
                        effective_country,
                        itad_key,
                        force_refresh,
                        itad_shops,
                        drm_filter,
                    )
            except Exception as exc:
                itad_error = f"ITAD integration warning: {exc}"

        hltb_cached = await asyncio.to_thread(self._read_hltb_cache_batch, final_ids)
        mc_cached = await asyncio.to_thread(self._read_metacritic_cache_batch, final_ids)

        items: List[Dict[str, Any]] = []
        for idx, (score, aid, store, reason, source) in enumerate(top_entries):
            hltb_entry: Optional[Dict[str, Any]] = None
            if aid in hltb_cached:
                hltb_entry, _ = hltb_cached[aid]
            mc_entry = mc_cached.get(aid)
            items.append(
                {
                    **store,
                    "wishlistOrder": idx,
                    "priority": 0,
                    "dateAdded": 0,
                    "itadId": itad_id_map.get(aid),
                    "itad": itad_overview_map.get(aid),
                    "hltb": hltb_entry,
                    "metacriticScore": mc_entry["score"] if mc_entry else None,
                    "metacriticUrl": mc_entry["url"] if mc_entry else None,
                    "metacriticLoaded": bool(mc_entry and mc_entry.get("loaded")),
                    "recommendationScore": score,
                    "recommendationReason": reason,
                    "recommendationSource": source,
                }
            )

        return {
            "status": "ok",
            "items": items,
            "profileSummary": {
                "ownedCount": len(clean_signals),
                "playedCount": profile["playedCount"],
                "anchorCount": len(profile["anchorGames"]),
                "franchiseCount": len(profile["topFranchises"]),
                "developerCount": len(profile["topDevelopers"]),
            },
            "excludedCount": excluded_count,
            "country": effective_country,
            "itadConfigured": bool(itad_key),
            "itadError": itad_error,
            "fetchedAt": time.time(),
            "message": None,
        }

    def _read_ignored_app_ids_sync(self) -> set[int]:
        out: set[int] = set()
        with self._db_lock:
            if self._db_conn is None:
                return out
            rows = self._db_conn.execute("SELECT app_id FROM ignored_apps").fetchall()
            for (aid,) in rows:
                parsed = _to_int(aid)
                if parsed and parsed > 0:
                    out.add(parsed)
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
        return {"ok": True, "appId": aid, "reason": clean_reason}

    async def unignore_app(self, app_id: int) -> Dict[str, Any]:
        aid = _to_int(app_id, 0) or 0
        if aid <= 0:
            return {"ok": False, "appId": aid}
        with self._db_lock:
            if self._db_conn is not None:
                self._db_conn.execute("DELETE FROM ignored_apps WHERE app_id = ?", (aid,))
                self._db_conn.commit()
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
                    self._db_conn.execute("DELETE FROM itad_overview")
                    self._db_conn.execute("DELETE FROM hltb_cache")
                    self._db_conn.execute("DELETE FROM metacritic_cache")
                    self._db_conn.execute("DELETE FROM owned_app_meta")
                    self._db_conn.execute("DELETE FROM collection_catalog_cache")
                    self._db_conn.execute("DELETE FROM more_like_cache")
                    self._db_conn.commit()
            self._itad_hot_deals_cache.clear()
            return {"ok": True, "message": "Cleared wishlist, recommendations, ITAD, HLTB, and Metacritic caches."}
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
                    store_count = int(
                        (self._db_conn.execute("SELECT COUNT(*) FROM store_items").fetchone() or [0])[0]
                    )
                    itad_id_count = int(
                        (self._db_conn.execute("SELECT COUNT(*) FROM itad_ids").fetchone() or [0])[0]
                    )
                    itad_overview_count = int(
                        (self._db_conn.execute("SELECT COUNT(*) FROM itad_overview").fetchone() or [0])[0]
                    )
                    hltb_count = int(
                        (self._db_conn.execute("SELECT COUNT(*) FROM hltb_cache").fetchone() or [0])[0]
                    )
                    mc_count = int(
                        (self._db_conn.execute("SELECT COUNT(*) FROM metacritic_cache").fetchone() or [0])[0]
                    )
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
