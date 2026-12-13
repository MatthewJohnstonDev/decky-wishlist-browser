"""Small, independent lookups for the game being viewed in Details."""
import re
from urllib.parse import urlsplit

from .steam import clean_html_text


def media_url(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = urlsplit(value)
        if (parsed.scheme == "https" and parsed.hostname and
                parsed.hostname.endswith((".steamstatic.com", ".steamcontent.com", ".akamaihd.net"))
                and not parsed.username and not parsed.password):
            return value
    except ValueError:
        pass
    return None


def parse_media(data):
    movies = []
    for movie in data.get("movies") or []:
        if not isinstance(movie, dict):
            continue
        sources = []
        for key in ("webm", "mp4"):
            direct = movie.get(key)
            if isinstance(direct, dict):
                sources.append(media_url(direct.get("max")) or media_url(direct.get("480")))
        sources.extend(media_url(movie.get(k)) for k in ("dash_h264", "dash_av1", "hls_h264"))
        sources = list(dict.fromkeys(url for url in sources if url))
        if sources:
            movies.append({"name": clean_html_text(movie.get("name")) or "Trailer",
                           "poster": media_url(movie.get("thumbnail")), "sources": sources,
                           "highlight": bool(movie.get("highlight"))})
    movies.sort(key=lambda m: not m["highlight"])
    shots = []
    thumbs = []
    for shot in data.get("screenshots") or []:
        full = media_url(shot.get("path_full")) if isinstance(shot, dict) else None
        if full:
            shots.append(full)
            thumbs.append(media_url(shot.get("path_thumbnail")) or full)
        if len(shots) == 24:
            break
    features = {1, 2, 9, 20, 22, 23, 24, 27, 36, 37, 38, 39, 44, 47, 48, 49, 51, 62}

    def labels(field, allowed=None):
        return list(dict.fromkeys(clean_html_text(x["description"]) for x in data.get(field) or []
                                  if isinstance(x, dict) and x.get("description") and
                                  (allowed is None or x.get("id") in allowed)))

    priority = {"Single-player", "Multi-player", "Online PvP", "Co-op", "Online Co-op", "Shared/Split Screen Co-op"}
    modes = sorted(labels("categories", features), key=lambda name: name not in priority)
    return {"trailers": movies[:12], "screenshots": shots, "thumbnails": thumbs,
            "description": clean_html_text(data.get("short_description")),
            "features": modes, "genres": labels("genres")}


def parse_tags(html):
    names = re.findall(r'<a\b[^>]*class=["\']app_tag["\'][^>]*>(.*?)</a>', html, re.S)
    return list(dict.fromkeys(clean_html_text(n) for n in names))[:6]


CHECKS = {
    "DefaultControllerConfigFullyFunctional": "Works with the default controls",
    "ControllerGlyphsMatchDeckDevice": "Shows Deck button icons",
    "InterfaceTextIsLegible": "Text is readable on Deck",
    "DefaultConfigurationIsPerformant": "Runs well at default settings",
    "ExternalControllersNotSupportedPrimaryPlayer": "External controller support is limited for player one",
    "UnsupportedAntiCheatConfiguration": "Unsupported anti-cheat configuration",
    "LauncherInteractionIssues": "Launcher may need touch input",
    "InterfaceTextIsNotLegible": "Some text may be hard to read",
    "FirstTimeSetupRequiresActiveInternetConnection": "Internet required for first setup",
    "RequiresManualInvocationOfKeyboard": "May require opening the keyboard manually",
    "ControllerGlyphsDoNotMatchDeckDevice": "Some button icons differ from Deck controls",
    "DefaultControllerConfigNotFullyFunctional": "Default controls may need adjustment",
    "RequiresManualConfiguration": "Manual configuration needed",
}


def parse_deck(payload):
    result = payload.get("results") or {}
    notes = []
    for item in result.get("resolved_items") or []:
        token = str(item.get("loc_token") or "").split("_TestResult_")[-1]
        if not re.fullmatch("[A-Za-z0-9]+", token):
            continue
        text = CHECKS.get(token) or re.sub(r"(?<=[a-z])(?=[A-Z])", " ", token)
        notes.append({"text": text, "passed": item.get("display_type") == 4})
    return {"category": result.get("resolved_category"), "checks": notes}


def parse_proton(payload):
    tier = str(payload.get("tier", "")).lower()
    if tier not in {"native", "platinum", "gold", "silver", "bronze", "borked"}:
        return {}
    return {"tier": tier.capitalize(), "total": int(payload.get("total") or 0)}
