# AquaPilot Optional Real-World Map Layer
# Strictly additive & isolated: enabled only when MAP_ENABLED=true in .env.
# Reads network/incident state from existing modules without modifying existing tables.
# Never exposes GEMINI_API_KEY or TILE_API_KEY to the browser or logs.

import os
import time
import threading
from typing import Optional, Dict, Any, List
import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from dotenv import load_dotenv

from . import store

# Load .env from app root (aquapilot/.env) or repo root (.env) without overriding explicit process env
_APP_DIR = os.path.dirname(os.path.dirname(__file__))
_REPO_DIR = os.path.dirname(_APP_DIR)
for _env_candidate in [os.path.join(_APP_DIR, ".env"), os.path.join(_REPO_DIR, ".env")]:
    if os.path.exists(_env_candidate):
        load_dotenv(_env_candidate, override=False)

router = APIRouter(prefix="/api/map", tags=["MapLayer"])

# Nominatim rate limiting (max 1 req/s) & in-memory geocode cache
_nominatim_lock = threading.Lock()
_last_nominatim_ts = 0.0
_geocode_cache: Dict[str, Dict[str, Any]] = {}
_MAX_CACHE_ENTRIES = 200

DEFAULT_STREETS_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
DEFAULT_LIGHT_TILE_URL = "https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png"


def is_map_enabled() -> bool:
    """Reads MAP_ENABLED dynamically from environment (.env default: false)."""
    val = os.getenv("MAP_ENABLED", "false").strip().lower()
    return val in ("1", "true", "yes", "on")


def _get_tile_templates() -> Dict[str, Dict[str, str]]:
    """
    Returns safe basemap templates for the client without exposing TILE_API_KEY.
    If TILE_API_KEY is configured, tiles are proxied through /api/map/tiles/{style}/{z}/{x}/{y}.
    """
    streets_raw = os.getenv("TILE_URL_TEMPLATE", DEFAULT_STREETS_TILE_URL).strip() or DEFAULT_STREETS_TILE_URL
    light_raw = os.getenv("TILE_URL_TEMPLATE_LIGHT", DEFAULT_LIGHT_TILE_URL).strip() or DEFAULT_LIGHT_TILE_URL
    tile_key = os.getenv("TILE_API_KEY", "").strip()

    streets_attr = "&copy; OpenStreetMap contributors" if "openstreetmap" in streets_raw.lower() else "&copy; Map Tile Provider"
    light_attr = "&copy; OpenStreetMap contributors &copy; CARTO" if "cartocdn" in light_raw.lower() else streets_attr

    if tile_key:
        return {
            "streets": {"url": "/api/map/tiles/streets/{z}/{x}/{y}", "attribution": streets_attr},
            "light": {"url": "/api/map/tiles/light/{z}/{x}/{y}", "attribution": light_attr}
        }
    return {
        "streets": {"url": streets_raw, "attribution": streets_attr},
        "light": {"url": light_raw, "attribution": light_attr}
    }


def _has_pyproj() -> bool:
    try:
        import pyproj  # noqa: F401
        return True
    except ImportError:
        return False


def _current_user(authorization: Optional[str] = Header(None)) -> dict:
    """Delegates JWT parsing to main.get_current_user without top-level circular import."""
    from . import main as _main
    return _main.get_current_user(authorization)


def _require_map_enabled():
    if not is_map_enabled():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Real-world Map View is disabled (MAP_ENABLED=false)."
        )


def _require_placement_editor(user: dict = Depends(_current_user)) -> dict:
    from . import main as _main
    role = user.get("role", "Viewer")
    allowed = _main.ROLE_PERMISSIONS_MATRIX.get(role, [])
    if role not in ("Admin", "Operator") or "SAVE_MAP_PLACEMENT" not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access forbidden: Role '{role}' cannot modify map placements. Admin or Operator required."
        )
    return user


def ensure_map_table():
    """Creates the isolated map_placements table without migrating or altering existing tables."""
    with store._db_write_lock:
        conn = store.get_db()
        cur = conn.cursor()
        cur.execute("""
        CREATE TABLE IF NOT EXISTS map_placements (
            network_id TEXT NOT NULL,
            network_version INTEGER DEFAULT 1,
            mode TEXT NOT NULL,
            transform TEXT NOT NULL,
            bbox TEXT,
            area_name TEXT,
            created_by TEXT,
            created_at TEXT NOT NULL,
            PRIMARY KEY (network_id, network_version)
        )
        """)
        conn.commit()
        conn.close()


@router.get("/config")
def get_map_config(user: dict = Depends(_current_user)):
    """Returns public map feature flags & non-secret client settings only."""
    enabled = is_map_enabled()
    if not enabled:
        return {"enabled": False}

    ensure_map_table()
    basemaps = _get_tile_templates()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    return {
        "enabled": True,
        "tile_url": basemaps["streets"]["url"],
        "attribution": basemaps["streets"]["attribution"],
        "basemaps": basemaps,
        "default_tile_opacity": 0.60,
        "gemini_available": bool(gemini_key),
        "epsg_available": _has_pyproj()
    }


@router.get("/tiles/{style}/{z}/{x}/{y}")
def proxy_map_tile(style: str, z: int, x: int, y: int, user: dict = Depends(_current_user)):
    """Backend tile proxy used when TILE_API_KEY is configured so secrets never reach the browser."""
    _require_map_enabled()
    if style not in ("streets", "light") or z < 0 or z > 22 or x < 0 or y < 0:
        raise HTTPException(status_code=400, detail="Invalid tile coordinates or style.")

    raw_tpl = os.getenv("TILE_URL_TEMPLATE", DEFAULT_STREETS_TILE_URL).strip() if style == "streets" else os.getenv("TILE_URL_TEMPLATE_LIGHT", DEFAULT_LIGHT_TILE_URL).strip()
    tile_key = os.getenv("TILE_API_KEY", "").strip()
    target_url = raw_tpl.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y))
    if "{apikey}" in target_url:
        target_url = target_url.replace("{apikey}", tile_key)
    elif "{api_key}" in target_url:
        target_url = target_url.replace("{api_key}", tile_key)
    elif tile_key and "apikey=" not in target_url and "key=" not in target_url:
        sep = "&" if "?" in target_url else "?"
        target_url = f"{target_url}{sep}apikey={tile_key}"

    ua = os.getenv("GEOCODER_USER_AGENT", "AquaPilot/1.0 (municipal-water-twin)").strip() or "AquaPilot/1.0"
    try:
        with httpx.Client(timeout=8.0, headers={"User-Agent": ua}) as client:
            resp = client.get(target_url)
        if resp.status_code != 200:
            raise HTTPException(status_code=502, detail="Map tile provider returned an error.")
        return Response(content=resp.content, media_type=resp.headers.get("content-type", "image/png"))
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=503, detail="Map tiles need internet or upstream tile server is unreachable.")


def _nominatim_search(query: str) -> List[Dict[str, Any]]:
    """Executes a rate-limited (max 1 req/s) Nominatim search with proper User-Agent."""
    global _last_nominatim_ts
    ua = os.getenv("GEOCODER_USER_AGENT", "AquaPilot/1.0 (municipal-water-twin)").strip() or "AquaPilot/1.0"
    url = "https://nominatim.openstreetmap.org/search"
    params = {"q": query, "format": "jsonv2", "limit": 5, "addressdetails": 1}

    with _nominatim_lock:
        elapsed = time.monotonic() - _last_nominatim_ts
        if elapsed < 1.05:
            time.sleep(1.05 - elapsed)
        try:
            with httpx.Client(timeout=10.0, headers={"User-Agent": ua, "Accept": "application/json"}) as client:
                resp = client.get(url, params=params)
        finally:
            _last_nominatim_ts = time.monotonic()

    if resp.status_code == 429:
        raise HTTPException(status_code=429, detail="Geocoder rate limit reached. Please wait a second and try again.")
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail="Geocoding service returned an error. Please try again.")

    raw_list = resp.json()
    cleaned: List[Dict[str, Any]] = []
    for item in raw_list:
        try:
            lat = float(item["lat"])
            lon = float(item["lon"])
            bb = item.get("boundingbox", [])
            if len(bb) == 4:
                south, north, west, east = float(bb[0]), float(bb[1]), float(bb[2]), float(bb[3])
            else:
                south, north, west, east = lat - 0.01, lat + 0.01, lon - 0.01, lon + 0.01
            if not (-90.0 <= south <= north <= 90.0 and -180.0 <= west <= east <= 180.0):
                continue
            cleaned.append({
                "display_name": str(item.get("display_name", query)),
                "lat": lat,
                "lon": lon,
                "bbox": {"south": south, "north": north, "west": west, "east": east},
                "type": str(item.get("type", "area"))
            })
        except Exception:
            continue
    return cleaned


@router.get("/geocode")
def geocode_area(q: str = "", user: dict = Depends(_current_user)):
    """Geocodes an area search string with 1 req/s Nominatim rate limiting, caching, and plain error messages."""
    _require_map_enabled()
    clean_q = (q or "").strip()
    if len(clean_q) < 2:
        raise HTTPException(status_code=400, detail="Please enter at least 2 characters for the area search.")
    if len(clean_q) > 200:
        raise HTTPException(status_code=400, detail="Area search query is too long (maximum 200 characters).")

    cache_key = clean_q.lower()
    if cache_key in _geocode_cache:
        cached_val = _geocode_cache[cache_key]
        return {**cached_val, "cached": True}

    try:
        results = _nominatim_search(clean_q)
    except HTTPException:
        raise
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="Area search timed out. Check your internet connection or place on a blank canvas.")
    except Exception:
        raise HTTPException(status_code=503, detail="Geocoding service is offline or unreachable. Check internet connection.")

    if not results:
        return {
            "ok": False,
            "cached": False,
            "query": clean_q,
            "results": [],
            "message": f"No matching location found for '{clean_q}'. Try adding a city, state, or country name."
        }

    payload = {
        "ok": True,
        "cached": False,
        "query": clean_q,
        "results": results,
        "message": f"Found {len(results)} matching area(s)."
    }
    if len(_geocode_cache) >= _MAX_CACHE_ENTRIES:
        _geocode_cache.clear()
    _geocode_cache[cache_key] = payload
    return payload


@router.get("/placement")
def get_map_placement(user: dict = Depends(_current_user)):
    _require_map_enabled()
    ensure_map_table()
    return {"status": "skeleton", "placement": None}


@router.put("/placement")
def save_map_placement(payload: dict, user: dict = Depends(_require_placement_editor)):
    _require_map_enabled()
    ensure_map_table()
    return {"status": "skeleton", "saved": False}


@router.get("/layers")
def get_map_layers(user: dict = Depends(_current_user)):
    _require_map_enabled()
    return {"status": "skeleton", "features": []}


@router.post("/ai/describe")
def ai_describe(payload: dict, user: dict = Depends(_current_user)):
    _require_map_enabled()
    return {"status": "skeleton", "text": "", "ai_available": False}
