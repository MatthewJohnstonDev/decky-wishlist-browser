from __future__ import annotations

from datetime import datetime
from uuid import UUID
import threading
import time
import urllib.error
import urllib.parse
from typing import Any, Callable, Dict, List, Optional, Tuple

import decky

from py_modules.cache import (
    CacheStore,
    GAME_PRICES_TTL_SECONDS,
    ITAD_HOT_DEALS_TTL_SECONDS,
    ITAD_SHOPS_TTL_SECONDS,
)
from py_modules.steam import (
    ALLOWED_ITAD_DRM_FILTERS,
    normalize_country,
    to_float,
    to_int,
)
from py_modules.workers import ServicePool

ITAD_CHUNK_WORKERS = 4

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

HOT_DEALS_SORT_MAP: Dict[str, str] = {
    "hot": "-hot",
    "popular": "rank",
    "waitlisted": "-waitlisted",
    "cut": "-cut",
    "price": "price",
}


def matches_itad_drm_filter(offer: Optional[Dict[str, Any]], drm_filter: str) -> bool:
    """Return True if an ITAD price offer satisfies the configured key/DRM filter."""
    if drm_filter == "all":
        return True
    if not isinstance(offer, dict):
        return False

    shop_id = to_int(offer.get("shopId"))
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


def _parse_itad_money(money: Any) -> Tuple[Optional[float], Optional[int], Optional[str]]:
    if not isinstance(money, dict):
        return None, None, None
    amount = to_float(money.get("amount"))
    amount_int = to_int(money.get("amountInt"))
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
    shop_id = to_int(shop.get("id"))
    shop_name = str(shop.get("name") or "").strip() or "Store"

    out: Dict[str, Any] = {
        "shopId": shop_id,
        "shopName": shop_name,
        "priceAmount": price_amount,
        "priceCents": price_cents,
        "regularAmount": regular_amount,
        "regularCents": regular_cents,
        "currency": currency or "USD",
        "cut": max(0, min(100, to_int(deal.get("cut"), 0) or 0)),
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
        "bundledCount": max(0, to_int(entry.get("bundled"), 0) or 0),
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

    offers.sort(key=lambda o: (o["priceCents"], -(o.get("cut") or 0)))
    return offers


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
            aid = to_int(text[4:])
            if aid and aid > 0 and aid not in seen:
                seen.add(aid)
                out.append(aid)
    return out


def extract_steam_app_id_from_shop_ids(raw_ids: Any) -> Optional[int]:
    """Extract the first positive Steam AppID from ITAD shop ID strings like 'app/413150'."""
    ids = extract_steam_app_ids_from_shop_ids(raw_ids)
    return ids[0] if ids else None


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
    clean_offset = max(0, to_int(offset, 0) or 0)
    clean_limit = max(1, min(200, to_int(limit, 100) or 100))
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

    next_offset = max(0, to_int(data.get("nextOffset"), len(raw_list)) or 0)
    has_more = bool(data.get("hasMore"))
    return {
        "nextOffset": next_offset,
        "hasMore": has_more,
        "items": items,
    }


# ------------------------------------------------------------------
# IsThereAnyDeal Network Fetchers
# ------------------------------------------------------------------


def lookup_itad_ids_chunk_sync(
    chunk: List[int],
    *,
    http_post_json: Callable[[str, Any], Any],
) -> Dict[int, Optional[str]]:
    body = [f"app/{aid}" for aid in chunk]
    try:
        resp = http_post_json(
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


def lookup_itad_ids_sync(
    app_ids: List[int],
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_post_json: Callable[[str, Any], Any],
) -> Dict[int, Optional[str]]:
    if not app_ids:
        return {}
    cached = cache.read_itad_ids(app_ids)
    missing = [aid for aid in app_ids if aid not in cached]
    resolved = dict(cached)
    if not missing:
        return resolved

    chunks = [missing[idx : idx + 200] for idx in range(0, len(missing), 200)]
    fetched_all: Dict[int, Optional[str]] = {}
    futures = [
        io_pool.submit(
            lookup_itad_ids_chunk_sync, chunk, http_post_json=http_post_json
        )
        for chunk in chunks
    ]
    for fut in futures:
        try:
            fetched_all.update(fut.result())
        except Exception as exc:
            decky.logger.info(f"ITAD lookup worker failed: {exc}")

    if fetched_all:
        cache.write_itad_ids(fetched_all)
        resolved.update(fetched_all)

    return resolved


def lookup_steam_ids_chunk_sync(
    chunk: List[str],
    *,
    http_post_json: Callable[[str, Any], Any],
) -> Dict[str, List[int]]:
    try:
        resp = http_post_json(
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


def lookup_steam_ids_from_itad_sync(
    itad_ids: List[str],
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_post_json: Callable[[str, Any], Any],
) -> Dict[str, List[int]]:
    clean_ids: List[str] = []
    seen: set[str] = set()
    for raw_gid in itad_ids:
        gid = str(raw_gid or "").strip()
        if gid and gid not in seen:
            seen.add(gid)
            clean_ids.append(gid)
    if not clean_ids:
        return {}

    cached = cache.read_itad_reverse_ids(clean_ids)
    missing = [gid for gid in clean_ids if gid not in cached]
    resolved = dict(cached)
    if not missing:
        return resolved

    chunks = [missing[idx : idx + 200] for idx in range(0, len(missing), 200)]
    fetched_rev: Dict[str, List[int]] = {}
    futures = [
        io_pool.submit(
            lookup_steam_ids_chunk_sync, chunk, http_post_json=http_post_json
        )
        for chunk in chunks
    ]
    for fut in futures:
        try:
            fetched_rev.update(fut.result())
        except Exception as exc:
            decky.logger.info(f"ITAD reverse Steam ID worker failed: {exc}")

    if fetched_rev:
        cache.write_itad_reverse_ids(fetched_rev)
        forward_cache: Dict[int, Optional[str]] = {}
        for gid, aids in fetched_rev.items():
            resolved[gid] = aids
            for aid in aids:
                forward_cache[aid] = gid
        if forward_cache:
            cache.write_itad_ids(forward_cache)

    return resolved


def itad_headers(api_key: str) -> Dict[str, str]:
    return {"ITAD-API-Key": api_key}


def fetch_itad_overview_sync(
    app_to_itad: Dict[int, Optional[str]],
    country: str,
    api_key: str,
    force_refresh: bool,
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_post_json: Callable[..., Any],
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
        else cache.read_itad_overview([aid for aid, _ in valid_pairs], cache_scope)
    )
    results = dict(cached)
    missing_pairs = [(aid, gid) for aid, gid in valid_pairs if aid not in cached]
    if not missing_pairs:
        return results, None

    apps_by_gid: Dict[str, List[int]] = {}
    for aid, gid in missing_pairs:
        if gid:
            apps_by_gid.setdefault(gid, []).append(aid)
    shops_qs = (
        f"&shops={urllib.parse.quote(','.join(str(s) for s in clean_shops))}"
        if clean_shops
        else ""
    )
    url = (
        "https://api.isthereanydeal.com/games/overview/v2"
        f"?country={urllib.parse.quote(country)}{shops_qs}"
    )
    abort_event = threading.Event()

    def _fetch_chunk(
        gids: List[str],
    ) -> Tuple[Dict[int, Dict[str, Any]], Optional[str]]:
        if abort_event.is_set():
            return {}, None
        try:
            resp = http_post_json(url, gids, headers=itad_headers(api_key))
            if not isinstance(resp, dict) or not isinstance(resp.get("prices"), list):
                return {}, "Unexpected IsThereAnyDeal overview response."
            by_gid = {}
            for raw_entry in resp["prices"]:
                parsed = parse_itad_overview_item(raw_entry)
                if drm_filter != "all" and not matches_itad_drm_filter(
                    parsed.get("current"), drm_filter
                ):
                    parsed["current"] = None
                gid = parsed.get("itadId")
                if gid:
                    by_gid[gid] = parsed
            for entry in by_gid.values():
                entry["bundles"] = []
            for bundle in resp.get("bundles") or []:
                if not isinstance(bundle, dict) or type(bundle.get("id")) is not int:
                    continue
                for tier in bundle.get("tiers") or []:
                    for game in tier.get("games") or []:
                        entry = by_gid.get(game.get("id"))
                        if entry and bundle["id"] not in entry["bundles"]:
                            entry["bundles"].append(bundle["id"])
            chunk_parsed = {}
            for gid in gids:
                overview = by_gid.get(gid) or {
                    "itadId": gid, "itadUrl": None, "bundledCount": 0, "current": None, "lowest": None,
                }
                for aid in apps_by_gid[gid]:
                    chunk_parsed[aid] = overview
            return chunk_parsed, None
        except urllib.error.HTTPError as exc:
            exc.close()
            if exc.code in (401, 403):
                abort_event.set()
                return {}, "Invalid IsThereAnyDeal API key (HTTP 401/403)."
            if exc.code == 429:
                abort_event.set()
                return {}, "IsThereAnyDeal rate limit reached; try again shortly."
            return {}, f"IsThereAnyDeal error (HTTP {exc.code})."
        except Exception as exc:
            return {}, f"IsThereAnyDeal request failed: {type(exc).__name__}"

    unique_ids = list(apps_by_gid)
    chunks = [unique_ids[idx : idx + 200] for idx in range(0, len(unique_ids), 200)]
    itad_error: Optional[str] = None
    new_entries: Dict[int, Dict[str, Any]] = {}

    futures = [io_pool.submit(_fetch_chunk, chunk) for chunk in chunks]
    for fut in futures:
        chunk_parsed, err = fut.result()
        if chunk_parsed:
            new_entries.update(chunk_parsed)
        if err and not itad_error:
            itad_error = err

    if new_entries:
        cache.write_itad_overview(new_entries, cache_scope)
        results.update(new_entries)

    return results, itad_error


def resolve_itad_for_ids_sync(
    app_ids: List[int],
    country: str,
    api_key: str,
    force_refresh: bool,
    shops: List[int],
    drm_filter: str,
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_post_json: Callable[..., Any],
) -> Tuple[Dict[int, Optional[str]], Dict[int, Dict[str, Any]], Optional[str]]:
    if not api_key or not app_ids:
        return {}, {}, None
    try:
        itad_id_map = lookup_itad_ids_sync(
            app_ids,
            cache=cache,
            io_pool=io_pool,
            http_post_json=http_post_json,
        )
        # A resolved miss is recorded as None. Absent keys indicate failed chunks.
        lookup_error = "Some IsThereAnyDeal ID lookups failed." if any(
            aid not in itad_id_map for aid in app_ids
        ) else None
        if itad_id_map:
            itad_overview_map, itad_error = fetch_itad_overview_sync(
                itad_id_map,
                country,
                api_key,
                force_refresh,
                cache=cache,
                io_pool=io_pool,
                http_post_json=http_post_json,
                shops=shops,
                drm_filter=drm_filter,
            )
            return itad_id_map, itad_overview_map, itad_error or lookup_error
        return itad_id_map, {}, lookup_error
    except Exception as exc:
        return {}, {}, f"ITAD integration warning: {type(exc).__name__}"


def parse_price_history(raw: Any) -> List[Dict[str, Any]]:
    """Keep observed changes, not inferred daily prices or unverified DRM labels."""
    if not isinstance(raw, list):
        raise ValueError("Unexpected history response")
    changes = []
    for row in raw:
        if not isinstance(row, dict) or not isinstance(row.get("shop"), dict):
            continue
        shop = row["shop"]
        sid = to_int(shop.get("id"))
        deal = row.get("deal")
        if not sid or not isinstance(deal, dict):
            continue
        try:
            stamp = datetime.fromisoformat(str(row.get("timestamp")).replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                continue
            epoch = int(stamp.timestamp())
            _, cents, currency = _parse_itad_money(deal.get("price"))
        except (ValueError, OverflowError, OSError):
            continue
        if cents is None or cents < 0 or not currency or epoch <= 0:
            continue
        changes.append({
            "time": epoch, "shopId": sid, "shop": str(shop.get("name") or "Store"),
            "price": cents, "currency": currency.upper(),
            "cut": max(0, min(100, to_int(deal.get("cut")) or 0)),
        })
    return sorted(changes, key=lambda point: point["time"])


def fetch_price_history_sync(
    game_id: str, country: str, api_key: str, shops: List[int], *,
    cache: CacheStore, http_get_json: Callable[..., Any],
) -> Dict[str, Any]:
    if not api_key:
        return {"error": "Add an IsThereAnyDeal key in Decky settings to see history."}
    try:
        gid = str(UUID(str(game_id)))
    except ValueError:
        return {"error": "No IsThereAnyDeal match for this game."}
    # Steam is the comparison baseline even when a custom shop list is active.
    selected = sorted(set(shops) | {61}) if shops else []
    params = {"id": gid, "country": country, "since": "1970-01-01T00:00:00Z"}
    if selected:
        params["shops"] = ",".join(map(str, selected))
    query = urllib.parse.urlencode(params)
    # Let a warm game bypass another game's network request. Check again
    # under the lock to share simultaneous misses and respect rate limits.
    with cache._mem_lock:
        cached = cache.history_mem.get(query)
    if cached and time.time() - cached[1] < 6 * 3600:
        return {"changes": cached[0]}
    with cache.history_lock:
        now = time.time()
        with cache._mem_lock:
            cached = cache.history_mem.get(query)
        if cached and now - cached[1] < 6 * 3600:
            return {"changes": cached[0]}
        if cache.history_retry_at > now:
            return {"error": "IsThereAnyDeal request limit reached. Try again later."}
        try:
            raw = http_get_json("https://api.isthereanydeal.com/games/history/v2?" + query,
                                headers=itad_headers(api_key))
            changes = parse_price_history(raw)
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                cache.history_retry_at = time.time() + max(1, to_int((exc.headers or {}).get("Retry-After")) or 60)
                return {"error": "IsThereAnyDeal request limit reached. Try again later."}
            if exc.code in (401, 403):
                return {"error": "Check your IsThereAnyDeal key in Decky settings."}
            return {"error": f"Price history unavailable (HTTP {exc.code})."}
        except Exception:
            return {"error": "Could not load price history. Try again later."}
        with cache._mem_lock:
            cache.history_mem[query] = (changes, time.time())
        return {"changes": changes}


def fetch_game_itad_deals_sync(
    aid: int,
    effective_country: str,
    itad_key: str,
    itad_shops: List[int],
    drm_filter: str,
    cache_scope: str,
    *,
    cache: CacheStore,
    io_pool: ServicePool,
    http_post_json: Callable[..., Any],
) -> Tuple[Optional[str], Optional[str], List[Dict[str, Any]], Optional[str]]:
    if not itad_key or aid <= 0:
        return None, None, [], None

    id_map = lookup_itad_ids_sync(
        [aid], cache=cache, io_pool=io_pool, http_post_json=http_post_json
    )
    if aid not in id_map:
        return None, None, [], "IsThereAnyDeal ID lookup failed."
    itad_id = id_map.get(aid)
    itad_url: Optional[str] = None
    cached_ov = cache.read_itad_overview([aid], cache_scope)
    if aid in cached_ov:
        itad_url = cached_ov[aid].get("itadUrl")

    deals: List[Dict[str, Any]] = []
    itad_error: Optional[str] = None

    if itad_id:
        now = time.time()
        with cache._mem_lock:
            cached_prices = cache.game_prices_mem.get((aid, cache_scope))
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
                f"?country={urllib.parse.quote(effective_country)}{shops_qs}"
            )
            try:
                raw_prices = io_pool.run(http_post_json, url, [itad_id], headers=itad_headers(itad_key))
                deals = parse_itad_prices_response(raw_prices)
                if drm_filter != "all":
                    deals = [d for d in deals if matches_itad_drm_filter(d, drm_filter)]
                with cache._mem_lock:
                    cache.game_prices_mem[(aid, cache_scope)] = (list(deals), time.time())
            except urllib.error.HTTPError as exc:
                if exc.code in (401, 403):
                    itad_error = "Invalid IsThereAnyDeal API key (HTTP 401/403)."
                else:
                    itad_error = f"ITAD prices request failed (HTTP {exc.code})."
            except Exception as exc:
                itad_error = f"ITAD prices request failed: {type(exc).__name__}"

    return itad_id, itad_url, deals, itad_error


def fetch_itad_shops_sync(
    effective_country: str,
    *,
    cache: CacheStore,
    http_get_json: Callable[[str], Any],
) -> List[Dict[str, Any]]:
    now = time.time()
    with cache._mem_lock:
        cached = cache.itad_shops_cache.get(effective_country)
    if cached is not None and (now - cached[1]) < ITAD_SHOPS_TTL_SECONDS:
        return [dict(s) for s in cached[0]]

    url = (
        "https://api.isthereanydeal.com/service/shops/v1"
        f"?country={urllib.parse.quote(effective_country)}"
    )
    try:
        raw = http_get_json(url)
        parsed: List[Dict[str, Any]] = []
        seen_ids = set()
        if isinstance(raw, list):
            for entry in raw:
                if not isinstance(entry, dict):
                    continue
                sid = to_int(entry.get("id"))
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
            with cache._mem_lock:
                cache.itad_shops_cache[effective_country] = (parsed, now)
            return [dict(s) for s in parsed]
    except Exception as exc:
        decky.logger.info(f"ITAD shops fetch failed, using defaults: {exc}")

    return [dict(s) for s in DEFAULT_ITAD_SHOPS]


def test_itad_key_sync(
    key_to_test: str,
    *,
    http_post_json: Callable[..., Any],
) -> Dict[str, Any]:
    url = "https://api.isthereanydeal.com/games/overview/v2?country=US"
    try:
        data = http_post_json(
            url,
            ["018d937e-f835-710c-b95b-928e277b187e"],
            headers=itad_headers(key_to_test),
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
        return {"ok": False, "message": f"Connection error: {type(exc).__name__}"}
