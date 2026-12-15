from __future__ import annotations

import html
import json
import re
import time
import urllib.error
import urllib.parse
from typing import Any, Callable, Dict, List, Optional, Tuple

import decky

from py_modules.cache import CacheStore, WISHLIST_MEM_TTL_SECONDS
from py_modules.workers import ServicePool

RATE_LIMIT_COOLDOWN_SECONDS = 120
STORE_BROWSE_WORKERS = 6
STORE_BROWSE_CHUNK_SIZE = 25
MC_BATCH_WORKERS = 5

ALLOWED_HLTB_MODES = ("off", "main", "main_extra", "completionist", "all")
ALLOWED_ITAD_DRM_FILTERS = ("all", "steam", "steam_gog")
ALLOWED_NEW_DEALS_FILTERS = ("any", "near_low", "all_time_low")
ALLOWED_NEW_DEALS_NOTIFY_MODES = ("off", "any", "near_low", "all_time_low")
ALLOWED_SORTS = (
    "priority",
    "discount",
    "savings",
    "price_asc",
    "deal_score",
    "best_buys",
    "ending_soon",
    "reviews",
    "metacritic",
    "hltb_asc",
    "date_added",
    "release_date",
    "release_date_asc",
)

DEFAULT_SETTINGS: Dict[str, Any] = {
    "itadApiKey": "",
    "country": "AUTO",
    "steamIdOverride": "",
    "hltbDisplay": "main",
    "autoFetchHltb": True,
    "cardsPerRow": 3,
    "heroicAccount": "",
    "heroicHideRecommendations": False,
    "cardView": {"layout": "grid", "fields": ["reviews", "playtime", "family", "low"]},
    "defaultSort": "discount",
    "itadShops": [],
    "itadDrmFilter": "all",
    "newDealsFilter": "near_low",
    "newDealsNotify": "off",
}

BLOCK_TAG_RE = re.compile(r"<(?:br\s*/?|/?(?:p|div|li|ul|ol|h[1-6]|tr)[^>]*)>", re.IGNORECASE)
TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")
COUNTRY_RE = re.compile(r"^[A-Z]{2}$")
STEAMID64_RE = re.compile(r"^\d{17}$")

# Steam ECurrencyCode enum values (storefront API) -> ISO 4217 3-letter currency code
STEAM_ECURRENCY_CODES: Dict[int, str] = {
    1: "USD", 2: "GBP", 3: "EUR", 4: "CHF", 5: "RUB", 6: "PLN", 7: "BRL",
    8: "JPY", 9: "NOK", 10: "IDR", 11: "MYR", 12: "PHP", 13: "SGD", 14: "THB",
    15: "VND", 16: "KRW", 17: "TRY", 18: "UAH", 19: "MXN", 20: "CAD", 21: "AUD",
    22: "NZD", 23: "CNY", 24: "INR", 25: "CLP", 26: "PEN", 27: "COP", 28: "ZAR",
    29: "HKD", 30: "TWD", 31: "SAR", 32: "AED", 33: "SEK", 34: "ARS", 35: "ILS",
    36: "BYN", 37: "KZT", 38: "KWD", 39: "QAR", 40: "CRC", 41: "UYU",
}

STEAM_COUNTRY_CURRENCY: Dict[str, str] = {
    "US": "USD", "CA": "CAD", "AU": "AUD", "NZ": "NZD", "GB": "GBP", "UK": "GBP",
    "CH": "CHF", "LI": "CHF", "NO": "NOK", "PL": "PLN", "JP": "JPY", "KR": "KRW",
    "CN": "CNY", "HK": "HKD", "TW": "TWD", "SG": "SGD", "MY": "MYR", "TH": "THB",
    "ID": "IDR", "PH": "PHP", "VN": "VND", "IN": "INR", "BR": "BRL", "MX": "MXN",
    "CL": "CLP", "CO": "COP", "PE": "PEN", "UY": "UYU", "CR": "CRC", "ZA": "ZAR",
    "UA": "UAH", "KZ": "KZT", "RU": "RUB", "IL": "ILS", "SA": "SAR", "AE": "AED",
    "KW": "KWD", "QA": "QAR", "AR": "USD", "TR": "USD",
    "DE": "EUR", "FR": "EUR", "ES": "EUR", "IT": "EUR", "NL": "EUR", "BE": "EUR",
    "AT": "EUR", "PT": "EUR", "FI": "EUR", "IE": "EUR", "GR": "EUR", "SK": "EUR",
    "SI": "EUR", "EE": "EUR", "LV": "EUR", "LT": "EUR", "LU": "EUR", "MT": "EUR",
    "CY": "EUR", "HR": "EUR", "SE": "EUR", "DK": "EUR", "CZ": "EUR", "HU": "EUR",
    "RO": "EUR", "BG": "EUR", "IS": "EUR",
}


def resolve_steam_currency(bpo: Optional[Dict[str, Any]], country: str) -> Optional[str]:
    """Resolve a 3-letter ISO currency code for a Steam StoreBrowse purchase option."""
    if isinstance(bpo, dict):
        raw = bpo.get("currency_code")
        if isinstance(raw, str) and len(raw.strip()) == 3 and raw.strip().isalpha():
            return raw.strip().upper()
        enum_id = to_int(raw)
        if enum_id is not None and enum_id in STEAM_ECURRENCY_CODES:
            return STEAM_ECURRENCY_CODES[enum_id]
    return STEAM_COUNTRY_CURRENCY.get(str(country or "").strip().upper())


def to_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    if value is None or isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def to_float(value: Any, default: Optional[float] = None) -> Optional[float]:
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

    cards_per_row = to_int(merged.get("cardsPerRow"), 3) or 3
    cards_per_row = max(2, min(4, cards_per_row))

    view = merged.get("cardView")
    if not isinstance(view, dict):
        view = {}
    fields = view.get("fields")
    if not isinstance(fields, list):
        fields = DEFAULT_SETTINGS["cardView"]["fields"]
    allowed_fields = ("reviews", "playtime", "family", "low", "release", "metacritic", "controller")
    card_view = {
        "layout": "list" if view.get("layout") == "list" else "grid",
        "fields": [field for field in allowed_fields if field in fields],
    }

    default_sort = str(merged.get("defaultSort") or "discount")
    if default_sort not in ALLOWED_SORTS:
        default_sort = "discount"

    raw_shops = merged.get("itadShops")
    clean_shop_set = set()
    if isinstance(raw_shops, list):
        for entry in raw_shops:
            sid = to_int(entry)
            if sid is not None and 1 <= sid <= 9999:
                clean_shop_set.add(sid)
    clean_shops = sorted(clean_shop_set)[:100]

    drm_filter = str(merged.get("itadDrmFilter") or "all").strip().lower()
    if drm_filter not in ALLOWED_ITAD_DRM_FILTERS:
        drm_filter = "all"

    new_deals_filter = str(merged.get("newDealsFilter") or "near_low").strip().lower()
    if new_deals_filter not in ALLOWED_NEW_DEALS_FILTERS:
        new_deals_filter = "near_low"

    new_deals_notify = str(merged.get("newDealsNotify") or "off").strip().lower()
    if new_deals_notify not in ALLOWED_NEW_DEALS_NOTIFY_MODES:
        new_deals_notify = "off"

    return {
        "itadApiKey": itad_key,
        "country": country,
        "steamIdOverride": steam_override,
        "hltbDisplay": hltb_display,
        "autoFetchHltb": bool(merged.get("autoFetchHltb", True)),
        "cardsPerRow": cards_per_row,
        "heroicAccount": str(merged["heroicAccount"]) if STEAMID64_RE.fullmatch(str(merged["heroicAccount"])) else "",
        "heroicHideRecommendations": merged["heroicHideRecommendations"] is True,
        "cardView": card_view,
        "defaultSort": default_sort,
        "itadShops": clean_shops,
        "itadDrmFilter": drm_filter,
        "newDealsFilter": new_deals_filter,
        "newDealsNotify": new_deals_notify,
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
        app_id = to_int(entry.get("appid"))
        if app_id is None or app_id <= 0 or app_id in seen:
            continue
        seen.add(app_id)
        parsed.append(
            {
                "appId": app_id,
                "priority": to_int(entry.get("priority"), 0) or 0,
                "dateAdded": to_int(entry.get("date_added"), 0) or 0,
            }
        )
    return parsed


def build_steam_asset_url(assets: Any, app_id: int, kind: str = "header") -> str:
    """Prefer versioned StoreBrowse artwork over the standard app image path."""
    default_file = "capsule_231x87.jpg" if kind == "small_capsule" else f"{kind}.jpg"
    fallback = (
        f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{app_id}/{default_file}"
    )
    if not isinstance(assets, dict):
        return fallback

    fmt = str(assets.get("asset_url_format") or "").strip()
    filename = assets.get(kind) if kind != "header" else (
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
    app_id = to_int(item.get("appid") or item.get("id"), 0) or 0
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
    tag_ids: List[int] = []
    for tag in (item.get("tags") or [])[:20]:
        if isinstance(tag, dict):
            tag_id = to_int(tag.get("tagid"))
            if tag_id and tag_id > 0:
                tag_ids.append(tag_id)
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
        price_cents = to_int(bpo.get("final_price_in_cents"))
        original_cents = to_int(bpo.get("original_price_in_cents"))
        formatted_price = str(bpo.get("formatted_final_price") or "").strip()
        formatted_original = str(bpo.get("formatted_original_price") or "").strip() or None
        discount_pct = max(0, min(100, to_int(bpo.get("discount_pct"), 0) or 0))
        if original_cents is None and price_cents is not None:
            original_cents = price_cents

        active_discounts = bpo.get("active_discounts")
        if isinstance(active_discounts, list) and active_discounts:
            first_disc = active_discounts[0]
            if isinstance(first_disc, dict):
                discount_end = to_int(first_disc.get("discount_end_date"))
        if price_cents == 0 and not formatted_price:
            formatted_price = "Free"
            is_free = True
    elif is_free:
        price_cents = 0
        original_cents = 0
        formatted_price = "Free"

    release = item.get("release") if isinstance(item.get("release"), dict) else {}
    release_date = to_int(release.get("steam_release_date") or release.get("original_release_date"))
    is_coming_soon = bool(release.get("is_coming_soon", False))
    is_early_access = bool(release.get("is_early_access", False))
    release_text = str(
        release.get("custom_release_date_message") or ""
    ).strip() or None
    if is_coming_soon and not formatted_price and price_cents is None:
        formatted_price = "Coming Soon"

    platforms = item.get("platforms") if isinstance(item.get("platforms"), dict) else {}
    deck_category = to_int(platforms.get("steam_deck_compat_category"), 0) or 0

    categories = item.get("categories")
    if isinstance(categories, dict):
        cat_ids: set[int] = set()
        for cat_key in ("controller_categoryids", "feature_categoryids"):
            raw_ids = categories.get(cat_key)
            if isinstance(raw_ids, list):
                for raw_cid in raw_ids:
                    cid = to_int(raw_cid)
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
            cand_count = max(0, to_int(cand.get("review_count"), 0) or 0)
            if cand_count > 0 or not summary:
                summary = cand
            if cand_count > 0:
                break

    review_count = max(0, to_int(summary.get("review_count"), 0) or 0)
    review_percent = to_int(summary.get("percent_positive"))
    if review_count <= 0:
        review_percent = None
    review_score = to_int(summary.get("review_score"))
    review_label = str(summary.get("review_score_label") or "").strip() or None
    app_type = to_int(item.get("type"))
    related_items = item.get("related_items") if isinstance(item.get("related_items"), dict) else {}
    has_parent_app = bool(to_int(related_items.get("parent_appid")))
    is_dlc = bool(app_type == 4 or has_parent_app)

    return {
        "appId": app_id,
        "country": country,
        "currency": resolve_steam_currency(bpo, country),
        "name": name,
        "hasRealName": has_real_name,
        "isVisible": is_visible,
        "appType": app_type,
        "isDlc": is_dlc,
        "categories": [n for ids in (categories if isinstance(categories, dict) else {}).values()
                       if isinstance(ids, list) for n in ids if isinstance(n, int)],
        "hasDemo": bool(
            related_items.get("demo_appid")
            or related_items.get("demos")
            or related_items.get("standalone_demo_appid")
            or related_items.get("standalone_demos")
        ),
        "steamOptions": [
            {"id": option.get("bundleid") or option.get("packageid"),
             "name": option["purchase_option_name"], "bundle": bool(option.get("bundleid")),
             "set": bool(option.get("must_purchase_as_set")),
             "price": option.get("formatted_final_price")}
            for option in (item.get("purchase_options") if isinstance(item.get("purchase_options"), list) else [])
            if isinstance(option, dict) and option.get("purchase_option_name") and (option.get("bundleid") or option.get("packageid"))
        ],
        "shortDescription": short_desc,
        "headerImage": build_steam_asset_url(item.get("assets"), app_id),
        "heroImage": build_steam_asset_url(item.get("assets"), app_id, "library_hero"),
        "capsuleImage": build_steam_asset_url(item.get("assets"), app_id, "small_capsule"),
        "developers": developers,
        "publishers": publishers,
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


def build_fallback_store_item(
    app_id: int,
    country: str,
    *,
    name: Optional[str] = None,
    header_image: Optional[str] = None,
    price_cents: Optional[int] = None,
    original_price_cents: Optional[int] = None,
    discount_pct: int = 0,
    currency: Optional[str] = None,
) -> Dict[str, Any]:
    """Build a minimal StoreBrowse-shaped dict when Steam returns no metadata for an app."""
    explicit_currency = str(currency or "").strip().upper()
    resolved_currency = (
        explicit_currency
        if len(explicit_currency) == 3
        else resolve_steam_currency(None, country)
    )
    return {
        "appId": app_id,
        "country": country,
        "currency": resolved_currency,
        "name": name or f"App {app_id}",
        "shortDescription": "",
        "headerImage": header_image or build_steam_asset_url(None, app_id),
        "developers": [],
        "publishers": [],
        "tags": [],
        "isFree": False,
        "priceCents": price_cents,
        "originalPriceCents": original_price_cents,
        "formattedPrice": "",
        "formattedOriginalPrice": None,
        "discountPct": discount_pct,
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


def store_has_real_name(store: Optional[Dict[str, Any]], app_id: int) -> bool:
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
            has_real_name = 1 if store_has_real_name(store, aid) else 0
            has_price = 1 if (store.get("priceCents") is not None or store.get("isFree")) else 0
            reviews = max(0, to_int(store.get("reviewCount"), 0) or 0)
            scored.append(((is_visible, has_real_name, has_price, reviews, -aid), aid, store))
        else:
            scored.append(((0, 0, 0, 0, -aid), aid, None))

    if not scored:
        return None if saw_non_game_only else None

    scored.sort(key=lambda entry: entry[0], reverse=True)
    _, best_aid, best_store = scored[0]
    return best_aid, best_store


def parse_metacritic_response(app_id: int, data: Any) -> Dict[str, Any]:
    """Extract Metacritic score and URL from Steam appdetails filters=metacritic payload."""
    invalid = {"score": None, "url": None, "loaded": False}
    entry = data.get(str(app_id)) if isinstance(data, dict) else None
    if not isinstance(entry, dict) or entry.get("success") is not True:
        return invalid
    app_data = entry.get("data")
    # Steam can return an empty array for a valid game without a review.
    if app_data == [] or (isinstance(app_data, dict) and "metacritic" not in app_data):
        return {"score": None, "url": None, "loaded": True}
    mc = app_data.get("metacritic") if isinstance(app_data, dict) else None
    if not isinstance(mc, dict):
        return invalid
    score = to_int(mc.get("score"))
    if score is None or not 0 <= score <= 100:
        return invalid
    url = str(mc.get("url") or "").strip() or None
    return {"score": score, "url": url, "loaded": True}


# ------------------------------------------------------------------
# Steam Network Fetchers
# ------------------------------------------------------------------


def fetch_steam_wishlist_sync(
    steam_id: str,
    *,
    cache: CacheStore,
    http_get_json: Callable[[str], Any],
    force_refresh: bool = False,
) -> Tuple[List[Dict[str, Any]], Optional[str]]:
    if not STEAMID64_RE.match(steam_id):
        return [], "Invalid or missing SteamID64"
    now = time.time()
    if not force_refresh:
        with cache._mem_lock:
            cached = cache.wishlist_mem.get(steam_id)
            if cached is not None and (now - cached[1]) <= WISHLIST_MEM_TTL_SECONDS:
                return list(cached[0]), None
    url = (
        "https://api.steampowered.com/IWishlistService/GetWishlist/v1/"
        f"?steamid={urllib.parse.quote(steam_id)}"
    )
    try:
        data = http_get_json(url)
        parsed = parse_wishlist_response(data)
        response = data.get("response") if isinstance(data, dict) else None
        if parsed or (isinstance(response, dict) and response.get("items") == []):
            with cache._mem_lock:
                cache.wishlist_mem[steam_id] = (list(parsed), time.time())
        return parsed, None
    except urllib.error.HTTPError as exc:
        return [], f"Steam wishlist HTTP {exc.code}"
    except Exception as exc:
        return [], f"Steam wishlist fetch failed: {exc}"


def fetch_store_browse_chunk_sync(
    chunk: List[int],
    country: str,
    *,
    http_get_json: Callable[[str], Any],
    include_purchase_options: bool = False,
    _split_depth: int = 0,
) -> List[Dict[str, Any]]:
    data_request: Dict[str, Any] = {
        "include_assets": True,
        "include_release": True,
        "include_platforms": True,
        "include_reviews": True,
        "include_basic_info": True,
        "include_tag_count": 20,
    }
    if include_purchase_options:
        data_request["include_all_purchase_options"] = True
    input_payload = {
        "ids": [{"appid": int(aid)} for aid in chunk],
        "context": {
            "language": "english",
            "country_code": country,
        },
        "data_request": data_request,
    }
    encoded = urllib.parse.quote(json.dumps(input_payload, separators=(",", ":")))
    url = f"https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json={encoded}"
    last_exc: Optional[Exception] = None
    for attempt in range(2):
        try:
            resp = http_get_json(url)
            raw_items = (resp.get("response") or {}).get("store_items") or []
            parsed_chunk: List[Dict[str, Any]] = []
            for raw_item in raw_items:
                if not isinstance(raw_item, dict):
                    continue
                try:
                    parsed = parse_store_browse_item(raw_item, country)
                except Exception as item_exc:
                    decky.logger.warning(f"IStoreBrowseService item parse failed: {item_exc}")
                    continue
                if parsed["appId"] > 0:
                    parsed_chunk.append(parsed)
            return parsed_chunk
        except urllib.error.HTTPError as exc:
            last_exc = exc
            if exc.code in (400, 414, 500, 502, 503, 504) and len(chunk) > 1 and _split_depth < 2:
                mid = len(chunk) // 2
                return (
                    fetch_store_browse_chunk_sync(
                        chunk[:mid],
                        country,
                        http_get_json=http_get_json,
                        include_purchase_options=include_purchase_options,
                        _split_depth=_split_depth + 1,
                    )
                    + fetch_store_browse_chunk_sync(
                        chunk[mid:],
                        country,
                        http_get_json=http_get_json,
                        include_purchase_options=include_purchase_options,
                        _split_depth=_split_depth + 1,
                    )
                )
            if attempt == 0 and exc.code in (429, 500, 502, 503, 504):
                time.sleep(0.25)
                continue
            break
        except Exception as exc:
            last_exc = exc
            if attempt == 0 and not isinstance(exc, TimeoutError):
                time.sleep(0.15)
                continue
            break
    decky.logger.warning(f"IStoreBrowseService batch failed: {last_exc}")
    return []


def fetch_store_browse_batch_sync(
    app_ids: List[int],
    country: str,
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_get_json: Callable[[str], Any],
    include_purchase_options: bool = False,
) -> Dict[int, Dict[str, Any]]:
    if not app_ids:
        return {}
    chunks = [
        app_ids[idx : idx + STORE_BROWSE_CHUNK_SIZE]
        for idx in range(0, len(app_ids), STORE_BROWSE_CHUNK_SIZE)
    ]
    all_parsed: List[Dict[str, Any]] = []

    futures = [
        io_pool.submit(
            fetch_store_browse_chunk_sync,
            chunk,
            country,
            http_get_json=http_get_json,
            include_purchase_options=include_purchase_options,
        )
        for chunk in chunks
    ]
    for fut in futures:
        try:
            all_parsed.extend(fut.result())
        except Exception as exc:
            decky.logger.warning(f"IStoreBrowseService worker failed: {exc}")

    if all_parsed:
        cache.write_store(all_parsed, country)

    return {item["appId"]: item for item in all_parsed}


def resolve_tag_names(cache: CacheStore, http_get_json: Callable[[str], Any]) -> Dict[int, str]:
    # One public dictionary for every game, persisted in kv_cache across restarts.
    with cache.tag_lock:
        with cache._mem_lock:
            cache_gen = cache._cache_gen
            if time.monotonic() < cache.tag_retry_at:
                return dict(cache.tag_names)
            has_names = bool(cache.tag_names)
        if not has_names:
            persisted = cache.read_kv("steam_tag_names", 86400)
            if persisted:
                try:
                    raw = json.loads(persisted)
                    if isinstance(raw, dict):
                        names = {int(k): str(v) for k, v in raw.items() if str(v).strip()}
                        if names:
                            with cache._mem_lock:
                                if cache._cache_gen == cache_gen:
                                    cache.tag_names = names
                                    cache.tag_retry_at = time.monotonic() + 86400
                            return names
                except Exception:
                    pass
        try:
            response = http_get_json("https://api.steampowered.com/IStoreService/GetTagList/v1/?language=english")
            tags = response["response"]["tags"]
            names = {int(t["tagid"]): t["name"].strip() for t in tags if t.get("tagid") and t.get("name")}
            if names:
                cache.write_tag_names(names, time.monotonic() + 86400, expected_gen=cache_gen)
                return names
            with cache._mem_lock:
                if cache._cache_gen == cache_gen:
                    cache.tag_retry_at = time.monotonic() + 120
                return dict(cache.tag_names)
        except Exception:
            with cache._mem_lock:
                if cache._cache_gen == cache_gen:
                    cache.tag_retry_at = time.monotonic() + 120
                return dict(cache.tag_names)


def resolve_store_for_ids_sync(
    app_ids: List[int],
    country: str,
    force_refresh: bool,
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_get_json: Callable[[str], Any],
    include_tags: bool = True,
) -> Dict[int, Dict[str, Any]]:
    if not app_ids:
        return {}
    cached_store = cache.read_store(app_ids, country)
    store_map = {} if force_refresh else dict(cached_store)
    missing_store_ids = [aid for aid in app_ids if aid not in store_map or
                         (include_tags and "tags" in store_map[aid] and "tagIds" not in store_map[aid])]
    if missing_store_ids:
        fetched_store = fetch_store_browse_batch_sync(
            missing_store_ids,
            country,
            cache=cache,
            io_pool=io_pool,
            http_get_json=http_get_json,
        )
        store_map.update(fetched_store)
        if force_refresh:
            for aid in missing_store_ids:
                if aid not in store_map and aid in cached_store:
                    store_map[aid] = cached_store[aid]
    if include_tags and any(item.get("tagIds") for item in store_map.values()):
        names = resolve_tag_names(cache, http_get_json)
        for aid, item in store_map.items():
            if item.get("tagIds"):
                labels = [names[i] for i in item["tagIds"] if i in names]
                merged = list(dict.fromkeys(labels + item["tags"]))[:20]
                if merged != item["tags"]:
                    store_map[aid] = {**item, "tags": merged}
    return store_map


def fetch_metacritic_sync(
    app_id: int,
    *,
    cache: CacheStore,
    http_get_json: Callable[[str], Any],
    rate_limit_state: List[float],
    write_cache: bool = True,
) -> Tuple[Dict[str, Any], bool]:
    if app_id <= 0 or time.time() < rate_limit_state[0]:
        return {"score": None, "url": None, "loaded": False}, False
    url = (
        f"https://store.steampowered.com/api/appdetails"
        f"?appids={app_id}&filters=metacritic"
    )
    try:
        data = http_get_json(url)
        parsed = parse_metacritic_response(app_id, data)
        if not parsed["loaded"]:
            return parsed, False
        if write_cache:
            cache.write_metacritic_batch([(app_id, parsed["score"], parsed["url"])])
        return parsed, True
    except urllib.error.HTTPError as exc:
        if exc.code == 429:
            rate_limit_state[0] = time.time() + RATE_LIMIT_COOLDOWN_SECONDS
            return {"score": None, "url": None, "loaded": False}, False
        if exc.code in (400, 404):
            if write_cache:
                cache.write_metacritic_batch([(app_id, None, None)])
            return {"score": None, "url": None, "loaded": True}, True
        return {"score": None, "url": None, "loaded": False}, False
    except Exception as exc:
        decky.logger.info(f"Metacritic lookup failed for app {app_id}: {exc}")
        return {"score": None, "url": None, "loaded": False}, False


def fetch_metacritic_batch_sync(
    app_ids: List[int],
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_get_json: Callable[[str], Any],
    rate_limit_state: List[float],
) -> Dict[str, Dict[str, Any]]:
    clean_ids: List[int] = []
    seen: set[int] = set()
    for raw_id in app_ids[:20]:
        aid = to_int(raw_id)
        if aid and aid > 0 and aid not in seen:
            seen.add(aid)
            clean_ids.append(aid)
    if not clean_ids:
        return {}

    cached = cache.read_metacritic_batch(clean_ids)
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
    futures = [
        io_pool.submit(
            fetch_metacritic_sync, aid, cache=cache, http_get_json=http_get_json,
            rate_limit_state=rate_limit_state, write_cache=False,
        )
        for aid in to_fetch
    ]
    for aid, future in zip(to_fetch, futures):
        parsed, should_write = future.result()
        out[str(aid)] = parsed
        if should_write:
            to_write.append((aid, parsed["score"], parsed["url"]))

    if to_write:
        cache.write_metacritic_batch(to_write)

    return out


# Backward-compatible aliases
_to_int = to_int
_to_float = to_float
_store_has_real_name = store_has_real_name
