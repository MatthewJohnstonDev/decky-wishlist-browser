"""Discover offer retrieval, Steam matching and card assembly."""
from __future__ import annotations

import asyncio
import json
import time
import urllib.error
from typing import Any, Dict, List, Optional, Tuple

from .cache import ITAD_HOT_DEALS_TTL_SECONDS
from .itad import (
    HOT_DEALS_SORT_MAP, build_itad_hot_deals_request, itad_headers,
    matches_itad_drm_filter, parse_itad_deals_response,
)
from .steam import (
    build_fallback_store_item, normalize_country, select_best_steam_candidate,
    store_has_real_name, to_int,
)


CHART_METHODS = {"steam_popular": "GetGamesByConcurrentPlayers", "trending": "GetMostPlayedGames"}


def chart_rows(payload, mode):
    ranks = payload["response"]["ranks"]
    if not isinstance(ranks, list) or not ranks:
        raise ValueError("Missing Steam chart")
    rows = {}
    valid = False
    for row in ranks[:100]:
        if not isinstance(row, dict):
            continue
        aid, rank = to_int(row.get("appid")), to_int(row.get("rank"))
        if not aid or not 0 < aid <= 4294967295 or not rank or rank <= 0 or aid in rows:
            continue
        if mode == "trending":
            previous = to_int(row.get("last_week_rank"))
            if previous is None:
                continue
            valid = True
            if previous <= rank:
                continue
            rows[aid] = {"chartRank": rank, "rankGain": previous - rank}
        else:
            players = to_int(row.get("concurrent_in_game"))
            if players is None or players < 0:
                continue
            valid = True
            rows[aid] = {"chartRank": rank, "playersNow": players}
    if not valid:
        raise ValueError("Unrecognized Steam chart")
    return sorted(rows.items(), key=lambda pair: (-pair[1].get("rankGain", 0), pair[1]["chartRank"]))


async def steam_chart(mode, region, excluded, force, cache, get_chart, resolve_store, configured):
    now = time.time()
    result = {"status": "ok", "items": [], "country": region, "fetchedAt": now,
              "itadConfigured": configured, "itadError": None, "hasMore": False,
              "nextOffset": 0, "excludedCount": 0, "message": None}
    with cache._mem_lock:
        cached = cache.steam_charts.get(mode)
    if cached and not force and now - cached[1] < 300:
        rows = cached[0]
    else:
        url = f"https://api.steampowered.com/ISteamChartsService/{CHART_METHODS[mode]}/v1/"
        try:
            rows = chart_rows(await asyncio.to_thread(get_chart, url), mode)
            with cache._mem_lock:
                cache.steam_charts[mode] = (rows, now)
        except Exception:
            return {**result, "status": "error", "message": "Steam charts are unavailable. Try again shortly."}

    ids = [aid for aid, _ in rows if aid not in excluded]
    result["excludedCount"] = len(rows) - len(ids)
    if not ids:
        return result
    stores, times, scores = await asyncio.gather(
        asyncio.to_thread(resolve_store, ids, region, force),
        asyncio.to_thread(cache.read_hltb_batch, ids),
        asyncio.to_thread(cache.read_metacritic_batch, ids),
    )
    for aid, stats in rows:
        store = stores.get(aid)
        if (aid in excluded or not store_has_real_name(store, aid) or store.get("isDlc")
                or store.get("isVisible") is False or store.get("appType") not in (None, 0)):
            continue
        hours, fresh = times.get(aid, (None, False))
        mc = scores.get(aid) or {}
        result["items"].append({
            **store, **stats, "priority": 0, "wishlistOrder": len(result["items"]), "dateAdded": 0,
            "itad": None, "itadId": None, "hltb": {**hours, "stale": True} if hours and not fresh else hours,
            "metacriticScore": mc.get("score"), "metacriticUrl": mc.get("url"),
            "metacriticLoaded": bool(mc.get("loaded")),
        })
    return result


async def discover(settings, country, excluded_app_ids, sort_mode, offset, limit, force_refresh,
                   *, cache, itad_pool, post_json, lookup_ids, resolve_store, get_chart) -> Dict[str, Any]:
    effective_country = normalize_country(settings["country"], fallback=country or "US")
    itad_key = settings["itadApiKey"]
    itad_shops = sorted(
        {int(s) for s in (settings.get("itadShops") or []) if isinstance(s, int) and s > 0}
    )
    drm_filter = str(settings.get("itadDrmFilter") or "all")
    clean_sort = sort_mode if sort_mode in HOT_DEALS_SORT_MAP else "hot"
    clean_offset = max(0, to_int(offset, 0) or 0)
    clean_limit = max(1, min(200, to_int(limit, 100) or 100))

    if not itad_key and sort_mode not in CHART_METHODS:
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
                "→ Settings for this feed, or choose Trending or Popular without a key."
            ),
        }

    excluded_set: set[int] = set()
    if isinstance(excluded_app_ids, list):
        for raw_id in excluded_app_ids:
            aid = to_int(raw_id)
            if aid and aid > 0:
                excluded_set.add(aid)
    local_ignored = await asyncio.to_thread(cache.read_ignored_app_ids)
    excluded_set.update(local_ignored)

    if sort_mode in CHART_METHODS:
        return await steam_chart(sort_mode, effective_country, excluded_set, force_refresh,
                                 cache, get_chart, resolve_store, bool(itad_key))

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
        with cache._mem_lock:
            cached_entry = cache.itad_hot_deals_cache.get(cache_key)
        if cached_entry is not None and (now - cached_entry[1]) < ITAD_HOT_DEALS_TTL_SECONDS:
            parsed_deals = cached_entry[0]

    if parsed_deals is None:
        url = "https://api.isthereanydeal.com/deals/v2"
        try:
            raw_resp = await asyncio.to_thread(
                itad_pool.run, post_json, url, req_payload,
                headers=itad_headers(itad_key),
            )
            parsed_deals = parse_itad_deals_response(raw_resp)
            with cache._mem_lock:
                cache.itad_hot_deals_cache[cache_key] = (parsed_deals, now)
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
            err_msg = f"Failed to load Discover from IsThereAnyDeal: {type(exc).__name__}"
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
    gid_to_appids = await asyncio.to_thread(lookup_ids, itad_ids)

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

    store_map = await asyncio.to_thread(
        resolve_store,
        all_candidate_ids,
        effective_country,
        force_refresh,
    )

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
        asyncio.to_thread(cache.read_hltb_batch, app_ids),
        asyncio.to_thread(cache.read_metacritic_batch, app_ids),
    )

    combined: List[Dict[str, Any]] = []
    for idx, (aid, raw_store, item) in enumerate(resolved_entries):
        deal_summary = item["deal"]
        slug = item.get("slug")
        gid = item["itadId"]
        use_store = raw_store if store_has_real_name(raw_store, aid) else None
        is_steam_deal = deal_summary.get("shopId") == 61
        deal_currency = str(deal_summary.get("currency") or "").strip().upper() or None
        store = use_store or build_fallback_store_item(
            aid,
            effective_country,
            name=item["title"],
            header_image=item.get("headerImage"),
            price_cents=deal_summary.get("priceCents") if is_steam_deal else None,
            original_price_cents=deal_summary.get("regularCents") if is_steam_deal else None,
            discount_pct=(deal_summary.get("cut") or 0) if is_steam_deal else 0,
            currency=deal_currency if is_steam_deal else None,
        )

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
            hltb_entry, fresh = hltb_cached[aid]
            if not fresh:
                hltb_entry = {**hltb_entry, "stale": True}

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
