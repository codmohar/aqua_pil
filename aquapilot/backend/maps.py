# AquaPilot Optional Real-World Map Layer
# Strictly additive & isolated: enabled only when MAP_ENABLED=true in .env.
# Reads network/incident state from existing modules without modifying existing tables.
# Never exposes GEMINI_API_KEY or TILE_API_KEY to the browser or logs.

import json
import math
import os
import time
import threading
from datetime import datetime, timezone
from typing import Optional, Dict, Any, List, Tuple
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
    role = user.get("role", "Viewer")
    return {
        "enabled": True,
        "tile_url": basemaps["streets"]["url"],
        "attribution": basemaps["streets"]["attribution"],
        "basemaps": basemaps,
        "default_tile_opacity": 0.60,
        "gemini_available": bool(gemini_key),
        "epsg_available": _has_pyproj(),
        "user_role": role,
        "can_edit": role in ("Admin", "Operator")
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


APPROXIMATE_DISCLAIMER = "Approximate placement. Verify against a GIS survey before field use"
_M_PER_DEG_LAT = 111320.0


def _meters_per_deg_lon(lat: float) -> float:
    """Local metric meters-per-degree longitude using cos(latitude), clamped away from poles."""
    clamped = max(-85.0, min(85.0, float(lat)))
    return _M_PER_DEG_LAT * max(0.05, math.cos(math.radians(clamped)))


def _get_active_network_context():
    """Fetches active engine context and DB metadata read-only."""
    from . import engine
    ctx = engine.get_active_context()
    net = store.get_network(ctx.network_id) or store.get_active_network() or {}
    version = int(net.get("version") or 1)
    area_name = str(net.get("area_name") or "").strip()
    return ctx, net, version, area_name


def _extract_raw_bounds(wn, topology: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Computes raw schematic bounding box across all network node coordinates & vertices."""
    xs: List[float] = []
    ys: List[float] = []
    for _, node in wn.nodes():
        coords = getattr(node, "coordinates", None)
        if not coords or len(coords) < 2:
            continue
        x, y = float(coords[0]), float(coords[1])
        if math.isfinite(x) and math.isfinite(y):
            xs.append(x)
            ys.append(y)

    # If INP omitted coordinates (all zero/missing), reuse engine topology schematic layout
    zero_count = sum(1 for x, y in zip(xs, ys) if x == 0.0 and y == 0.0)
    if (not xs or zero_count > len(xs) * 0.5) and topology and topology.get("nodes"):
        xs = [float(n["x"]) for n in topology["nodes"] if math.isfinite(float(n.get("x", 0.0)))]
        ys = [float(n["y"]) for n in topology["nodes"] if math.isfinite(float(n.get("y", 0.0)))]
    else:
        for _, link in wn.links():
            for vx, vy in (getattr(link, "vertices", None) or []):
                fx, fy = float(vx), float(vy)
                if math.isfinite(fx) and math.isfinite(fy):
                    xs.append(fx)
                    ys.append(fy)

    if not xs or not ys:
        return {
            "min_x": 0.0, "max_x": 100.0, "min_y": 0.0, "max_y": 100.0,
            "width": 100.0, "height": 100.0, "cx": 50.0, "cy": 50.0,
            "mean_x": 50.0, "mean_y": 50.0, "count": 0
        }

    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    return {
        "min_x": min_x,
        "max_x": max_x,
        "min_y": min_y,
        "max_y": max_y,
        "width": max(max_x - min_x, 1e-6),
        "height": max(max_y - min_y, 1e-6),
        "cx": (min_x + max_x) / 2.0,
        "cy": (min_y + max_y) / 2.0,
        "mean_x": sum(xs) / len(xs),
        "mean_y": sum(ys) / len(ys),
        "count": len(xs)
    }


def detect_wgs84_coordinates(raw_bounds: Dict[str, Any]) -> bool:
    """
    Auto-detects whether raw node coordinates already represent real-world WGS84 lon/lat.
    Rejects schematic grids like Net1/Net2/Net3 whose numeric extents (e.g. 0..90) exceed city/regional spread.
    """
    if (raw_bounds.get("count") or 0) < 2:
        return False
    min_x = float(raw_bounds["min_x"])
    max_x = float(raw_bounds["max_x"])
    min_y = float(raw_bounds["min_y"])
    max_y = float(raw_bounds["max_y"])
    if not (-180.0 <= min_x <= max_x <= 180.0 and -90.0 <= min_y <= max_y <= 90.0):
        return False
    dx = max_x - min_x
    dy = max_y - min_y
    if max(dx, dy) < 0.0002 or dx > 2.5 or dy > 2.5:
        return False
    # Guard against [0..1] unit-square schematics near (0,0)
    if abs(raw_bounds["mean_x"]) <= 1.0 and abs(raw_bounds["mean_y"]) <= 1.0:
        return False
    return True


def _validate_bbox(bbox: Any) -> Dict[str, float]:
    """Validates a WGS84 bounding box dictionary with plain-language error messages."""
    if not isinstance(bbox, dict):
        raise HTTPException(status_code=400, detail="Bounding box (bbox) must be an object with south, north, west, east.")
    keys = ("south", "north", "west", "east")
    parsed: Dict[str, float] = {}
    for k in keys:
        if k not in bbox:
            raise HTTPException(status_code=400, detail=f"Bounding box is missing '{k}'.")
        try:
            val = float(bbox[k])
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail=f"Bounding box '{k}' must be a valid number.")
        if not math.isfinite(val):
            raise HTTPException(status_code=400, detail=f"Bounding box '{k}' must be finite.")
        parsed[k] = val

    south, north, west, east = parsed["south"], parsed["north"], parsed["west"], parsed["east"]
    if not (-85.0 <= south < north <= 85.0):
        raise HTTPException(status_code=400, detail="Latitude range invalid: ensure -85 <= south < north <= 85.")
    if not (-180.0 <= west < east <= 180.0):
        raise HTTPException(status_code=400, detail="Longitude range invalid: ensure -180 <= west < east <= 180.")
    if (north - south) < 0.0001 or (east - west) < 0.0001:
        raise HTTPException(status_code=400, detail="Placement box is too small (minimum 0.0001 degrees).")
    if (north - south) > 10.0 or (east - west) > 10.0:
        raise HTTPException(status_code=400, detail="Placement box is too large (maximum 10 degrees per side).")
    return parsed


def _shrink_bbox_sensible(bbox: Dict[str, float]) -> Dict[str, float]:
    """Shrinks a broad city geocoding bounding box into a municipal district-sized default rectangle."""
    c_lat = (bbox["south"] + bbox["north"]) / 2.0
    c_lon = (bbox["west"] + bbox["east"]) / 2.0
    half_lat = max(0.004, min(0.06, (bbox["north"] - bbox["south"]) * 0.22))
    half_lon = max(0.004, min(0.06, (bbox["east"] - bbox["west"]) * 0.22))
    return {
        "south": round(max(-85.0, c_lat - half_lat), 6),
        "north": round(min(85.0, c_lat + half_lat), 6),
        "west": round(max(-180.0, c_lon - half_lon), 6),
        "east": round(min(180.0, c_lon + half_lon), 6),
    }


_epsg_transformer_cache: Dict[int, Any] = {}


def _get_epsg_transformer(epsg_code: int):
    """Returns a cached pyproj Transformer from EPSG:<code> to WGS84 (EPSG:4326)."""
    if not _has_pyproj():
        raise HTTPException(status_code=400, detail="EPSG projection is unavailable because pyproj is not installed.")
    code = int(epsg_code)
    if code < 1024 or code > 999999:
        raise HTTPException(status_code=400, detail="Enter a valid numeric EPSG code (e.g. 32643 or 3857).")
    if code not in _epsg_transformer_cache:
        import pyproj
        try:
            _epsg_transformer_cache[code] = pyproj.Transformer.from_crs(
                f"EPSG:{code}", "EPSG:4326", always_xy=True
            )
        except Exception:
            raise HTTPException(status_code=400, detail=f"Unknown or unsupported EPSG code: {code}.")
    return _epsg_transformer_cache[code]


def _local_metric_distance_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Computes local metric distance in metres between two close WGS84 points."""
    ref_lat = (lat1 + lat2) / 2.0
    m_lon = _meters_per_deg_lon(ref_lat)
    de = (lon2 - lon1) * m_lon
    dn = (lat2 - lat1) * _M_PER_DEG_LAT
    return math.hypot(de, dn)


def compute_two_point_similarity(
    x1: float, y1: float, lat1: float, lon1: float,
    x2: float, y2: float, lat2: float, lon2: float
) -> Dict[str, Any]:
    """
    Computes an aspect-preserving 2D similarity transform (uniform scale + rotation + translation)
    in local metres mapping raw (x1, y1) -> (lat1, lon1) and (x2, y2) -> (lat2, lon2).
    """
    vals = [x1, y1, lat1, lon1, x2, y2, lat2, lon2]
    if not all(isinstance(v, (int, float)) and math.isfinite(float(v)) for v in vals):
        raise HTTPException(status_code=400, detail="Anchor coordinates must be valid finite numbers.")
    if not (-85.0 <= lat1 <= 85.0 and -85.0 <= lat2 <= 85.0):
        raise HTTPException(status_code=400, detail="Anchor latitudes must be within -85..85 degrees.")
    if not (-180.0 <= lon1 <= 180.0 and -180.0 <= lon2 <= 180.0):
        raise HTTPException(status_code=400, detail="Anchor longitudes must be within -180..180 degrees.")

    dx = float(x2) - float(x1)
    dy = float(y2) - float(y1)
    dist_raw = math.hypot(dx, dy)
    if dist_raw < 1e-6:
        raise HTTPException(status_code=400, detail="Please select two distinct network nodes with different coordinates.")

    ref_lat = (float(lat1) + float(lat2)) / 2.0
    ref_lon = (float(lon1) + float(lon2)) / 2.0
    m_per_lon = _meters_per_deg_lon(ref_lat)

    e1 = (float(lon1) - ref_lon) * m_per_lon
    n1 = (float(lat1) - ref_lat) * _M_PER_DEG_LAT
    e2 = (float(lon2) - ref_lon) * m_per_lon
    n2 = (float(lat2) - ref_lat) * _M_PER_DEG_LAT

    de = e2 - e1
    dn = n2 - n1
    dist_m = math.hypot(de, dn)
    if dist_m < 5.0:
        raise HTTPException(status_code=400, detail="Clicked anchor points are too close (at least 5 metres apart required).")
    if dist_m > 500000.0:
        raise HTTPException(status_code=400, detail="Clicked anchor points are too far apart (maximum 500 km).")

    scale = dist_m / dist_raw
    theta_rad = math.atan2(dn, de) - math.atan2(dy, dx)

    sim = {
        "type": "two_point_anchor",
        "x1": float(x1),
        "y1": float(y1),
        "x2": float(x2),
        "y2": float(y2),
        "lat1": float(lat1),
        "lon1": float(lon1),
        "lat2": float(lat2),
        "lon2": float(lon2),
        "ref_lat": ref_lat,
        "ref_lon": ref_lon,
        "m_per_lon": m_per_lon,
        "e1": e1,
        "n1": n1,
        "scale": scale,
        "theta_rad": theta_rad,
        "rotation_deg": round(math.degrees(theta_rad), 3),
    }

    p1_lat, p1_lon = transform_xy_to_latlon(x1, y1, "two_point_anchor", sim, {})
    p2_lat, p2_lon = transform_xy_to_latlon(x2, y2, "two_point_anchor", sim, {})
    err1 = _local_metric_distance_m(p1_lat, p1_lon, float(lat1), float(lon1))
    err2 = _local_metric_distance_m(p2_lat, p2_lon, float(lat2), float(lon2))
    sim["anchor_errors_m"] = [round(err1, 6), round(err2, 6)]
    if max(err1, err2) >= 1.0:
        raise HTTPException(status_code=400, detail="Two-point anchor alignment exceeded 1 m tolerance; choose wider points.")
    return sim


def transform_xy_to_latlon(
    x: float,
    y: float,
    mode: str,
    transform: Dict[str, Any],
    raw_bounds: Dict[str, Any]
) -> Tuple[float, float]:
    """
    Uniformly maps a schematic (x, y) point into WGS84 (lat, lon) using local metric scaling,
    2-point similarity transform, or optional pyproj EPSG CRS projection.
    """
    if mode == "wgs84_direct":
        return float(y), float(x)

    if mode == "two_point_anchor":
        x1 = float(transform["x1"])
        y1 = float(transform["y1"])
        ref_lat = float(transform["ref_lat"])
        ref_lon = float(transform["ref_lon"])
        m_per_lon = float(transform["m_per_lon"])
        e1 = float(transform["e1"])
        n1 = float(transform["n1"])
        scale = float(transform["scale"])
        theta = float(transform["theta_rad"])

        dx = float(x) - x1
        dy = float(y) - y1
        cos_t = math.cos(theta)
        sin_t = math.sin(theta)
        east_m = scale * (dx * cos_t - dy * sin_t) + e1
        north_m = scale * (dx * sin_t + dy * cos_t) + n1

        lat = max(-85.0, min(85.0, ref_lat + north_m / _M_PER_DEG_LAT))
        lon = max(-180.0, min(180.0, ref_lon + east_m / m_per_lon))
        return lat, lon

    if mode == "epsg":
        tr = _get_epsg_transformer(int(transform.get("epsg_code", 4326)))
        lon, lat = tr.transform(float(x), float(y))
        if not (math.isfinite(lat) and math.isfinite(lon) and -85.0 <= lat <= 85.0 and -180.0 <= lon <= 180.0):
            raise HTTPException(
                status_code=400,
                detail="Coordinates converted outside valid Earth bounds for that EPSG code."
            )
        return float(lat), float(lon)

    if mode == "fit_to_area":
        bb = transform.get("bbox") or {}
        south = float(bb.get("south", 12.95))
        north = float(bb.get("north", 13.00))
        west = float(bb.get("west", 77.57))
        east = float(bb.get("east", 77.62))
        c_lat = float(transform.get("center_lat", (south + north) / 2.0))
        c_lon = float(transform.get("center_lon", (west + east) / 2.0))

        m_per_lon = _meters_per_deg_lon(c_lat)
        bbox_w_m = max(1.0, (east - west) * m_per_lon)
        bbox_h_m = max(1.0, (north - south) * _M_PER_DEG_LAT)

        raw_w = max(float(raw_bounds.get("width", 1.0)), 1e-6)
        raw_h = max(float(raw_bounds.get("height", 1.0)), 1e-6)
        raw_cx = float(raw_bounds.get("cx", 0.0))
        raw_cy = float(raw_bounds.get("cy", 0.0))

        scale_mult = float(transform.get("scale_multiplier", 1.0))
        rot_rad = math.radians(float(transform.get("rotation_deg", 0.0)))
        uniform_scale = scale_mult * min(bbox_w_m / raw_w, bbox_h_m / raw_h)

        dx_raw = float(x) - raw_cx
        dy_raw = float(y) - raw_cy
        cos_r = math.cos(rot_rad)
        sin_r = math.sin(rot_rad)

        east_m = uniform_scale * (dx_raw * cos_r - dy_raw * sin_r)
        north_m = uniform_scale * (dx_raw * sin_r + dy_raw * cos_r)

        lat = max(-85.0, min(85.0, c_lat + north_m / _M_PER_DEG_LAT))
        lon = max(-180.0, min(180.0, c_lon + east_m / m_per_lon))
        return lat, lon

    # Fallback safe default
    return float(y), float(x)


def _compute_placed_bbox(
    wn,
    mode: str,
    transform: Dict[str, Any],
    raw_bounds: Dict[str, Any],
    topology: Optional[Dict[str, Any]] = None
) -> Dict[str, float]:
    """Computes actual placed WGS84 bounding box across transformed network coordinates."""
    lats: List[float] = []
    lons: List[float] = []
    pts: List[Tuple[float, float]] = []
    if topology and topology.get("nodes"):
        pts = [(float(n["x"]), float(n["y"])) for n in topology["nodes"]]
    else:
        for _, node in wn.nodes():
            coords = getattr(node, "coordinates", None)
            if coords and len(coords) >= 2:
                pts.append((float(coords[0]), float(coords[1])))

    for px, py in pts:
        lat, lon = transform_xy_to_latlon(px, py, mode, transform, raw_bounds)
        lats.append(lat)
        lons.append(lon)
    if not lats or not lons:
        return dict(transform.get("bbox") or {"south": 12.95, "north": 13.00, "west": 77.57, "east": 77.62})
    return {
        "south": round(min(lats), 6),
        "north": round(max(lats), 6),
        "west": round(min(lons), 6),
        "east": round(max(lons), 6),
    }


def _load_saved_placement(network_id: str, network_version: int) -> Optional[Dict[str, Any]]:
    """Reads a saved placement from map_placements if present."""
    ensure_map_table()
    conn = store.get_db()
    cur = conn.cursor()
    cur.execute(
        "SELECT network_id, network_version, mode, transform, bbox, area_name, created_by, created_at "
        "FROM map_placements WHERE network_id = ? AND network_version = ?",
        (network_id, network_version)
    )
    row = cur.fetchone()
    conn.close()
    if not row:
        return None
    item = dict(row)
    try:
        item["transform"] = json.loads(item["transform"]) if isinstance(item["transform"], str) else item["transform"]
    except Exception:
        item["transform"] = {}
    try:
        item["bbox"] = json.loads(item["bbox"]) if item.get("bbox") and isinstance(item["bbox"], str) else item.get("bbox")
    except Exception:
        item["bbox"] = None
    return item


@router.get("/placement")
def get_map_placement(user: dict = Depends(_current_user)):
    """Returns saved placement for active network+version, or auto-detected default mode."""
    _require_map_enabled()
    ensure_map_table()
    ctx, net, version, net_area = _get_active_network_context()
    raw_bounds = _extract_raw_bounds(ctx.wn, ctx.topology)
    wgs84 = detect_wgs84_coordinates(raw_bounds)
    saved = _load_saved_placement(ctx.network_id, version)
    node_options = [
        {"id": str(n["id"]), "type": str(n.get("type", "junction")), "x": float(n["x"]), "y": float(n["y"])}
        for n in ((ctx.topology or {}).get("nodes") or [])
    ]

    if saved:
        mode = saved["mode"]
        is_approx = mode not in ("wgs84_direct", "epsg")
        return {
            "saved": True,
            "network_id": ctx.network_id,
            "network_name": net.get("name", ctx.network_id),
            "network_version": version,
            "area_name": saved.get("area_name") or net_area,
            "mode": mode,
            "detected_wgs84": wgs84,
            "transform": saved["transform"],
            "bbox": saved["bbox"],
            "raw_bounds": raw_bounds,
            "node_options": node_options,
            "is_approximate": is_approx,
            "disclaimer": APPROXIMATE_DISCLAIMER if is_approx else "Direct GIS coordinate projection",
            "created_by": saved.get("created_by"),
            "created_at": saved.get("created_at")
        }

    if wgs84:
        mode = "wgs84_direct"
        bbox = {
            "south": round(raw_bounds["min_y"], 6),
            "north": round(raw_bounds["max_y"], 6),
            "west": round(raw_bounds["min_x"], 6),
            "east": round(raw_bounds["max_x"], 6),
        }
        return {
            "saved": False,
            "network_id": ctx.network_id,
            "network_name": net.get("name", ctx.network_id),
            "network_version": version,
            "area_name": net_area,
            "mode": mode,
            "detected_wgs84": True,
            "transform": {"type": "wgs84_direct", "scale_multiplier": 1.0, "rotation_deg": 0.0},
            "bbox": bbox,
            "raw_bounds": raw_bounds,
            "node_options": node_options,
            "is_approximate": False,
            "disclaimer": "Native WGS84 coordinates detected"
        }

    return {
        "saved": False,
        "network_id": ctx.network_id,
        "network_name": net.get("name", ctx.network_id),
        "network_version": version,
        "area_name": net_area,
        "mode": "fit_to_area",
        "detected_wgs84": False,
        "transform": None,
        "bbox": None,
        "raw_bounds": raw_bounds,
        "node_options": node_options,
        "is_approximate": True,
        "disclaimer": APPROXIMATE_DISCLAIMER
    }


@router.put("/placement")
def save_map_placement(payload: dict, user: dict = Depends(_require_placement_editor)):
    """Saves validated map placement for the active network + version (Admin/Operator only)."""
    _require_map_enabled()
    ensure_map_table()

    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Placement payload must be a JSON object.")

    mode = str(payload.get("mode") or "fit_to_area").strip()
    if mode not in ("wgs84_direct", "fit_to_area", "two_point_anchor", "epsg"):
        raise HTTPException(status_code=400, detail=f"Unsupported placement mode '{mode}'.")

    ctx, net, version, net_area = _get_active_network_context()
    raw_bounds = _extract_raw_bounds(ctx.wn, ctx.topology)
    area_name = str(payload.get("area_name") or net_area or "").strip()[:200]

    if mode == "wgs84_direct":
        if not detect_wgs84_coordinates(raw_bounds):
            raise HTTPException(
                status_code=400,
                detail="Active network coordinates do not appear to be valid WGS84 lat/long."
            )
        transform = {"type": "wgs84_direct", "scale_multiplier": 1.0, "rotation_deg": 0.0}
        placed_bbox = _compute_placed_bbox(ctx.wn, mode, transform, raw_bounds, ctx.topology)
    elif mode == "two_point_anchor":
        tr_in = payload.get("transform") or {}
        anchors = payload.get("anchors") or tr_in.get("anchors")
        if not isinstance(anchors, list) or len(anchors) != 2:
            raise HTTPException(status_code=400, detail="Two-point anchor requires exactly 2 anchor objects.")
        node_xy = {
            str(n["id"]): (float(n["x"]), float(n["y"]))
            for n in ((ctx.topology or {}).get("nodes") or [])
        }
        parsed_pts = []
        for idx, a in enumerate(anchors):
            if not isinstance(a, dict):
                raise HTTPException(status_code=400, detail=f"Anchor {idx + 1} must be an object.")
            nid = str(a.get("node_id") or "").strip()
            if nid not in node_xy:
                raise HTTPException(status_code=400, detail=f"Anchor node '{nid}' does not exist in active network.")
            try:
                alat = float(a.get("lat"))
                alon = float(a.get("lon"))
            except (TypeError, ValueError):
                raise HTTPException(status_code=400, detail=f"Anchor {idx + 1} map coordinates must be valid numbers.")
            rx, ry = node_xy[nid]
            parsed_pts.append((nid, rx, ry, alat, alon))

        if parsed_pts[0][0] == parsed_pts[1][0]:
            raise HTTPException(status_code=400, detail="Please choose two different network nodes for anchoring.")

        sim = compute_two_point_similarity(
            parsed_pts[0][1], parsed_pts[0][2], parsed_pts[0][3], parsed_pts[0][4],
            parsed_pts[1][1], parsed_pts[1][2], parsed_pts[1][3], parsed_pts[1][4]
        )
        sim["anchors"] = [
            {"node_id": parsed_pts[0][0], "lat": parsed_pts[0][3], "lon": parsed_pts[0][4]},
            {"node_id": parsed_pts[1][0], "lat": parsed_pts[1][3], "lon": parsed_pts[1][4]},
        ]
        transform = sim
        placed_bbox = _compute_placed_bbox(ctx.wn, mode, transform, raw_bounds, ctx.topology)
    elif mode == "epsg":
        if not _has_pyproj():
            raise HTTPException(status_code=400, detail="EPSG projection requires pyproj, which is not installed.")
        tr_in = payload.get("transform") or {}
        raw_code = str(payload.get("epsg_code") or tr_in.get("epsg_code") or "").strip().upper().replace("EPSG:", "")
        try:
            epsg_code = int(raw_code)
        except ValueError:
            raise HTTPException(status_code=400, detail="Enter a numeric EPSG code (for example 32643).")
        _get_epsg_transformer(epsg_code)
        transform = {"type": "epsg", "epsg_code": epsg_code}
        placed_bbox = _compute_placed_bbox(ctx.wn, mode, transform, raw_bounds, ctx.topology)
    else:
        tr_in = payload.get("transform") or {}
        raw_bb = payload.get("bbox") or tr_in.get("bbox")
        valid_bb = _validate_bbox(raw_bb)

        try:
            scale_mult = float(tr_in.get("scale_multiplier", 1.0))
            rot_deg = float(tr_in.get("rotation_deg", 0.0))
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Scale multiplier and rotation must be numeric values.")

        if not (math.isfinite(scale_mult) and 0.1 <= scale_mult <= 10.0):
            raise HTTPException(status_code=400, detail="Scale multiplier must be between 0.1 and 10.0.")
        if not (math.isfinite(rot_deg) and -180.0 <= rot_deg <= 180.0):
            raise HTTPException(status_code=400, detail="Rotation angle must be between -180 and 180 degrees.")

        c_lat = (valid_bb["south"] + valid_bb["north"]) / 2.0
        c_lon = (valid_bb["west"] + valid_bb["east"]) / 2.0
        transform = {
            "type": mode,
            "bbox": valid_bb,
            "center_lat": round(c_lat, 6),
            "center_lon": round(c_lon, 6),
            "scale_multiplier": round(scale_mult, 4),
            "rotation_deg": round(rot_deg, 2),
            "raw_bounds": {
                "min_x": raw_bounds["min_x"],
                "max_x": raw_bounds["max_x"],
                "min_y": raw_bounds["min_y"],
                "max_y": raw_bounds["max_y"],
                "width": raw_bounds["width"],
                "height": raw_bounds["height"],
                "cx": raw_bounds["cx"],
                "cy": raw_bounds["cy"]
            }
        }
        placed_bbox = valid_bb

    now_iso = datetime.now(timezone.utc).isoformat()
    created_by = str(user.get("username") or user.get("role") or "operator")

    with store._db_write_lock:
        conn = store.get_db()
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO map_placements (
                network_id, network_version, mode, transform, bbox, area_name, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(network_id, network_version) DO UPDATE SET
                mode = excluded.mode,
                transform = excluded.transform,
                bbox = excluded.bbox,
                area_name = excluded.area_name,
                created_by = excluded.created_by,
                created_at = excluded.created_at
        """, (
            ctx.network_id,
            version,
            mode,
            json.dumps(transform),
            json.dumps(placed_bbox),
            area_name,
            created_by,
            now_iso
        ))
        conn.commit()
        conn.close()

    is_approx = mode not in ("wgs84_direct", "epsg")
    return {
        "saved": True,
        "network_id": ctx.network_id,
        "network_version": version,
        "area_name": area_name,
        "mode": mode,
        "transform": transform,
        "bbox": placed_bbox,
        "is_approximate": is_approx,
        "disclaimer": APPROXIMATE_DISCLAIMER if is_approx else (
            f"Projected from EPSG:{transform.get('epsg_code')} — verify against a GIS survey before field use"
            if mode == "epsg" else "Native WGS84 coordinates detected"
        ),
        "created_by": created_by,
        "created_at": now_iso
    }


_ZONE_PALETTE = ["#0284c7", "#059669", "#d97706", "#7c3aed", "#db2777", "#0d9488", "#4f46e5"]


def _get_live_telemetry_snapshot(ctx) -> Tuple[Dict[str, float], Dict[str, float]]:
    """Reads current pressure & flow telemetry read-only without mutating simulation state."""
    pressures: Dict[str, float] = {}
    flows: Dict[str, float] = {}
    try:
        from . import brain, engine
        current_hour = (brain.sim_clock.sim_time_seconds // 3600) % 24
        reading = engine.generate_stream_reading(
            ctx.baseline,
            current_hour,
            noise=False,
            active_bursts=getattr(brain.sim_clock, "active_bursts", [])
        )
        pressures = {str(k): round(float(v), 2) for k, v in (reading.get("pressures") or {}).items()}
        flows = {str(k): round(float(v), 2) for k, v in (reading.get("flows") or {}).items()}
    except Exception:
        base_p = (ctx.baseline or {}).get("node_pressures") or {}
        base_f = (ctx.baseline or {}).get("pipe_flows") or {}
        pressures = {str(k): round(float(v[0]), 2) for k, v in base_p.items() if isinstance(v, list) and v}
        flows = {str(k): round(float(v[0]), 2) for k, v in base_f.items() if isinstance(v, list) and v}
    return pressures, flows


def _get_live_alerts_and_engineer_focus(network_id: str, user: dict) -> Dict[str, Any]:
    """Reads live bursts, open incidents, and (for Engineers) assigned workorder pipe focus read-only."""
    burst_pipes: List[str] = []
    suspected_pipes: List[str] = []
    active_incidents: List[Dict[str, Any]] = []

    try:
        from . import brain
        for b in (getattr(brain.sim_clock, "active_bursts", None) or []):
            pid = str(b.get("pipe_id") or "").strip()
            if pid and pid not in burst_pipes:
                burst_pipes.append(pid)
    except Exception:
        pass

    try:
        for inc in store.get_incidents(network_id):
            st = str(inc.get("status") or "").upper()
            if st == "CLOSED":
                continue
            spid = str(inc.get("suspected_pipe_id") or "").strip()
            apid = str(inc.get("actual_pipe_id") or "").strip()
            for pid in (spid, apid):
                if pid and pid not in suspected_pipes:
                    suspected_pipes.append(pid)
            active_incidents.append({
                "id": inc.get("id"),
                "status": inc.get("status"),
                "priority": inc.get("priority"),
                "priority_score": inc.get("priority_score"),
                "leak_size": inc.get("leak_size"),
                "suspected_pipe_id": spid,
                "actual_pipe_id": apid or None
            })
    except Exception:
        pass

    role = str((user or {}).get("role") or "Viewer")
    username = str((user or {}).get("username") or "")
    engineer_jobs: List[Dict[str, Any]] = []
    engineer_job_pipes: List[str] = []
    focus_pipe_id: Optional[str] = None

    if role == "Engineer" and username:
        try:
            from . import main as _main
            wos = store.get_workorders(assigned_engineer_id=username, network_id=network_id)
            incidents_by_id = {inc["id"]: inc for inc in store.get_incidents(network_id)}
            enriched = _main.enrich_and_sort_workorders(wos, incidents_by_id)
            for w in enriched:
                if w.get("normalized_status") in ("DONE", "COMPLETED", "VERIFIED", "CANCELLED", "DECLINED"):
                    continue
                pid = str(w.get("suspected_pipe_id") or "").strip()
                if pid:
                    if pid not in engineer_job_pipes:
                        engineer_job_pipes.append(pid)
                    if focus_pipe_id is None:
                        focus_pipe_id = pid
                engineer_jobs.append({
                    "id": w.get("id"),
                    "incident_id": w.get("incident_id"),
                    "pipe_id": pid,
                    "status": w.get("normalized_status") or w.get("status"),
                    "step_label": w.get("step_label"),
                    "priority": w.get("priority"),
                })
        except Exception:
            pass

    return {
        "burst_pipe_ids": burst_pipes,
        "suspected_pipe_ids": suspected_pipes,
        "active_incidents": active_incidents,
        "is_engineer": role == "Engineer",
        "engineer_focus_pipe_id": focus_pipe_id,
        "engineer_job_pipes": engineer_job_pipes,
        "engineer_jobs": engineer_jobs,
    }


def _feature_collection(features: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {"type": "FeatureCollection", "features": features}


@router.get("/layers")
def get_map_layers(
    south: Optional[float] = None,
    north: Optional[float] = None,
    west: Optional[float] = None,
    east: Optional[float] = None,
    scale_multiplier: float = 1.0,
    rotation_deg: float = 0.0,
    user: dict = Depends(_current_user)
):
    """
    Returns active pipeline network, sensors, valves, facilities & zones transformed to WGS84 GeoJSON.
    Reads existing topology/assets/live telemetry strictly read-only.
    """
    _require_map_enabled()
    ensure_map_table()
    ctx, net, version, net_area = _get_active_network_context()
    raw_bounds = _extract_raw_bounds(ctx.wn, ctx.topology)
    wgs84 = detect_wgs84_coordinates(raw_bounds)

    mode: Optional[str] = None
    transform: Dict[str, Any] = {}
    bbox: Optional[Dict[str, float]] = None

    # Allow live draft preview when all 4 bbox query params are supplied
    if all(v is not None for v in (south, north, west, east)):
        valid_bb = _validate_bbox({"south": south, "north": north, "west": west, "east": east})
        if not (math.isfinite(scale_multiplier) and 0.1 <= scale_multiplier <= 10.0):
            raise HTTPException(status_code=400, detail="Scale multiplier must be between 0.1 and 10.0.")
        if not (math.isfinite(rotation_deg) and -180.0 <= rotation_deg <= 180.0):
            raise HTTPException(status_code=400, detail="Rotation angle must be between -180 and 180 degrees.")
        mode = "fit_to_area"
        bbox = valid_bb
        transform = {
            "type": "fit_to_area",
            "bbox": valid_bb,
            "center_lat": (valid_bb["south"] + valid_bb["north"]) / 2.0,
            "center_lon": (valid_bb["west"] + valid_bb["east"]) / 2.0,
            "scale_multiplier": float(scale_multiplier),
            "rotation_deg": float(rotation_deg),
        }
    else:
        saved = _load_saved_placement(ctx.network_id, version)
        if saved:
            mode = saved["mode"]
            transform = saved.get("transform") or {}
            bbox = saved.get("bbox")
        elif wgs84:
            mode = "wgs84_direct"
            transform = {"type": "wgs84_direct"}
            bbox = {
                "south": round(raw_bounds["min_y"], 6),
                "north": round(raw_bounds["max_y"], 6),
                "west": round(raw_bounds["min_x"], 6),
                "east": round(raw_bounds["max_x"], 6),
            }

    if not mode or not bbox:
        return {
            "placed": False,
            "network_id": ctx.network_id,
            "network_name": net.get("name", ctx.network_id),
            "network_version": version,
            "pipe_count": ctx.wn.num_pipes,
            "node_count": ctx.wn.num_nodes,
            "use_canvas_recommended": ctx.wn.num_pipes > 2000,
            "layers": {}
        }

    # Build zone lookup & colors
    topo = ctx.topology or {}
    topo_nodes = topo.get("nodes") or []
    topo_links = topo.get("links") or []
    raw_xy_by_node: Dict[str, Tuple[float, float]] = {}
    node_info_map: Dict[str, Dict[str, Any]] = {}
    for nd in topo_nodes:
        nid = str(nd["id"])
        raw_xy_by_node[nid] = (float(nd["x"]), float(nd["y"]))
        node_info_map[nid] = nd

    # Ensure raw_bounds matches topological coords if INP lacked native coordinates
    if (raw_bounds.get("count") or 0) < 2 and raw_xy_by_node:
        rxs = [p[0] for p in raw_xy_by_node.values()]
        rys = [p[1] for p in raw_xy_by_node.values()]
        raw_bounds = {
            "min_x": min(rxs), "max_x": max(rxs),
            "min_y": min(rys), "max_y": max(rys),
            "width": max(max(rxs) - min(rxs), 1e-6),
            "height": max(max(rys) - min(rys), 1e-6),
            "cx": (min(rxs) + max(rxs)) / 2.0,
            "cy": (min(rys) + max(rys)) / 2.0,
        }

    assets = ctx.assets or {}
    zones_raw = assets.get("zones") or []
    zone_colors: Dict[str, str] = {}
    zone_summaries: List[Dict[str, Any]] = []
    for idx, z in enumerate(zones_raw):
        zname = str(z.get("name") or f"Zone {idx + 1}")
        color = _ZONE_PALETTE[idx % len(_ZONE_PALETTE)]
        zone_colors[zname] = color
        zone_summaries.append({
            "zone_id": z.get("zone_id", f"ZONE-{idx + 1}"),
            "name": zname,
            "color": color,
            "node_count": int(z.get("node_count") or len(z.get("nodes") or []))
        })

    pressures, flows = _get_live_telemetry_snapshot(ctx)

    # Transform all node points once
    node_latlon: Dict[str, Tuple[float, float]] = {}
    for nid, (rx, ry) in raw_xy_by_node.items():
        node_latlon[nid] = transform_xy_to_latlon(rx, ry, mode, transform, raw_bounds)

    junction_features: List[Dict[str, Any]] = []
    source_features: List[Dict[str, Any]] = []
    for nd in topo_nodes:
        nid = str(nd["id"])
        lat, lon = node_latlon[nid]
        zname = nd.get("zone") or "General Zone"
        zcolor = zone_colors.get(zname, "#0284c7")
        props = {
            "id": nid,
            "feature_type": nd.get("type", "junction"),
            "elevation_m": round(float(nd.get("elevation", 0.0)), 2),
            "base_demand_lps": round(float(nd.get("base_demand", 0.0)), 2),
            "zone": zname,
            "zone_color": zcolor,
            "pressure_m": pressures.get(nid),
        }
        feat = {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(lon, 7), round(lat, 7)]},
            "properties": props
        }
        if nd.get("type") in ("tank", "reservoir"):
            source_features.append(feat)
        else:
            junction_features.append(feat)

    live_ctx = _get_live_alerts_and_engineer_focus(ctx.network_id, user)
    burst_pipe_ids = set(live_ctx["burst_pipe_ids"])
    suspected_pipe_ids = set(live_ctx["suspected_pipe_ids"])
    engineer_job_pipes = set(live_ctx["engineer_job_pipes"])

    # Pipes (with [VERTICES] bends!), Pumps, Native Valves
    pipe_features: List[Dict[str, Any]] = []
    pump_features: List[Dict[str, Any]] = []
    valve_features: List[Dict[str, Any]] = []
    link_midpoints: Dict[str, Tuple[float, float]] = {}

    for lk in topo_links:
        lid = str(lk["id"])
        s_id = str(lk["start"])
        e_id = str(lk["end"])
        if s_id not in node_latlon or e_id not in node_latlon:
            continue

        coords_latlon: List[Tuple[float, float]] = [node_latlon[s_id]]
        try:
            wn_link = ctx.wn.get_link(lid)
            for vx, vy in (getattr(wn_link, "vertices", None) or []):
                v_lat, v_lon = transform_xy_to_latlon(float(vx), float(vy), mode, transform, raw_bounds)
                coords_latlon.append((v_lat, v_lon))
        except Exception:
            pass
        coords_latlon.append(node_latlon[e_id])

        mid_idx = len(coords_latlon) // 2
        if len(coords_latlon) == 2:
            mid_lat = (coords_latlon[0][0] + coords_latlon[1][0]) / 2.0
            mid_lon = (coords_latlon[0][1] + coords_latlon[1][1]) / 2.0
        else:
            mid_lat, mid_lon = coords_latlon[mid_idx]
        link_midpoints[lid] = (mid_lat, mid_lon)

        start_node = node_info_map.get(s_id, {})
        zname = start_node.get("zone") or "General Zone"
        zcolor = zone_colors.get(zname, "#0284c7")

        ltype = lk.get("type", "pipe")
        is_burst = lid in burst_pipe_ids
        is_suspected = lid in suspected_pipe_ids
        is_eng_job = lid in engineer_job_pipes
        props = {
            "id": lid,
            "feature_type": ltype,
            "start": s_id,
            "end": e_id,
            "diameter_mm": lk.get("diameter_mm", 0.0),
            "length_m": lk.get("length_m", 0.0),
            "status": lk.get("status", "OPEN"),
            "zone": zname,
            "zone_color": zcolor,
            "flow_lps": flows.get(lid),
            "has_flow_sensor": bool(lk.get("flow_sensor")),
            "is_burst": is_burst,
            "is_suspected": is_suspected,
            "is_engineer_job": is_eng_job,
        }

        geojson_coords = [[round(lon, 7), round(lat, 7)] for lat, lon in coords_latlon]
        pipe_features.append({
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": geojson_coords},
            "properties": props
        })

        if ltype == "pump":
            pump_features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [round(mid_lon, 7), round(mid_lat, 7)]},
                "properties": {**props, "feature_type": "pump"}
            })
        elif ltype == "valve":
            valve_features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [round(mid_lon, 7), round(mid_lat, 7)]},
                "properties": {**props, "feature_type": "valve", "is_native": True, "label": lid, "target_pipe": lid}
            })

    # Include proposed/virtual pipe valves from ctx.valves when not already native
    seen_valve_ids = {f["properties"]["id"] for f in valve_features}
    for v_entry in (ctx.valves or []):
        vid = str(v_entry.get("id") or "")
        if not vid or vid in seen_valve_ids:
            continue
        target_pipe = str(v_entry.get("target") or "")
        node_id = str(v_entry.get("node") or "")
        pos = link_midpoints.get(target_pipe) or node_latlon.get(node_id)
        if not pos:
            continue
        vlat, vlon = pos
        valve_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(vlon, 7), round(vlat, 7)]},
            "properties": {
                "id": vid,
                "feature_type": "valve",
                "is_native": bool(v_entry.get("is_native")),
                "label": v_entry.get("label") or vid,
                "target_pipe": target_pipe,
                "node": node_id,
                "status": "OPEN"
            }
        })

    # Sensors (pressure sensors at nodes + flow sensors on pipes)
    sensor_features: List[Dict[str, Any]] = []
    sensors_cfg = assets.get("sensors") or {}
    for ps in (sensors_cfg.get("pressure_sensors") or []):
        nid = str(ps.get("node_id") or "")
        if nid not in node_latlon:
            continue
        slat, slon = node_latlon[nid]
        sensor_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(slon, 7), round(slat, 7)]},
            "properties": {
                "id": str(ps.get("sensor_id") or f"PS-{nid}"),
                "feature_type": "sensor",
                "sensor_kind": "pressure",
                "target_id": nid,
                "reading": pressures.get(nid),
                "unit": "m"
            }
        })
    for fs in (sensors_cfg.get("flow_sensors") or []):
        pid = str(fs.get("pipe_id") or "")
        if pid not in link_midpoints:
            continue
        flat, flon = link_midpoints[pid]
        sensor_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(flon, 7), round(flat, 7)]},
            "properties": {
                "id": str(fs.get("sensor_id") or f"FS-{pid}"),
                "feature_type": "sensor",
                "sensor_kind": "flow",
                "target_id": pid,
                "reading": flows.get(pid),
                "unit": "L/s"
            }
        })

    # Critical facilities (hospitals, schools, fire stations)
    facility_features: List[Dict[str, Any]] = []
    for fac in (assets.get("facilities") or []):
        nid = str(fac.get("node_id") or "")
        if nid not in node_latlon:
            continue
        flat, flon = node_latlon[nid]
        facility_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(flon, 7), round(flat, 7)]},
            "properties": {
                "id": str(fac.get("facility_id") or nid),
                "name": str(fac.get("name") or nid),
                "feature_type": "facility",
                "facility_type": str(fac.get("type") or "facility"),
                "node_id": nid,
                "min_pressure_m": fac.get("min_pressure_m"),
                "required_demand_lps": fac.get("required_demand_lps"),
                "priority_level": fac.get("priority_level"),
                "pressure_m": pressures.get(nid),
            }
        })

    is_approx = mode != "wgs84_direct"
    return {
        "placed": True,
        "network_id": ctx.network_id,
        "network_name": net.get("name", ctx.network_id),
        "network_version": version,
        "area_name": net_area,
        "mode": mode,
        "bbox": bbox,
        "is_approximate": is_approx,
        "disclaimer": APPROXIMATE_DISCLAIMER if is_approx else "Native WGS84 coordinates detected",
        "pipe_count": len(pipe_features),
        "node_count": len(topo_nodes),
        "use_canvas_recommended": len(pipe_features) > 2000,
        "zones": zone_summaries,
        "alerts": {
            "burst_pipe_ids": live_ctx["burst_pipe_ids"],
            "suspected_pipe_ids": live_ctx["suspected_pipe_ids"],
            "active_incidents": live_ctx["active_incidents"],
        },
        "engineer_view": {
            "is_engineer": live_ctx["is_engineer"],
            "focus_pipe_id": live_ctx["engineer_focus_pipe_id"],
            "job_pipe_ids": live_ctx["engineer_job_pipes"],
            "jobs": live_ctx["engineer_jobs"],
        },
        "layers": {
            "pipes": _feature_collection(pipe_features),
            "junctions": _feature_collection(junction_features),
            "sources": _feature_collection(source_features),
            "pumps": _feature_collection(pump_features),
            "valves": _feature_collection(valve_features),
            "sensors": _feature_collection(sensor_features),
            "facilities": _feature_collection(facility_features),
        }
    }


def _call_gemini_text(prompt_text: str, timeout_s: float = 10.0) -> str:
    """
    Calls Google Gemini on the server using GEMINI_API_KEY & GEMINI_MODEL from .env.
    Strict 10s timeout, returns plain human text only, never logs or exposes API keys.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY missing")

    from google import genai
    from google.genai import types
    import concurrent.futures

    def _invoke():
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(timeout=int(timeout_s * 1000))
        )
        resp = client.models.generate_content(model=model_name, contents=prompt_text)
        txt = getattr(resp, "text", None) or ""
        return str(txt).strip()

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        fut = pool.submit(_invoke)
        return fut.result(timeout=timeout_s)


def _strip_quotes_and_coords(text: str, max_len: int = 120) -> str:
    """Sanitizes Gemini area query into one short clean place-name line without numeric lat/lon."""
    import re
    clean = " ".join((text or "").replace("\n", " ").split()).strip(" \"'`.,;")
    # Strip decimal lat/lon coordinate pairs & stray commas if model accidentally emitted any
    clean = re.sub(r"-?\d{1,3}\.\d{3,},?\s*", "", clean)
    clean = " ".join(clean.replace(" ,", ",").split()).strip(" ,;")
    return clean[:max_len].strip()


@router.post("/ai/describe")
def ai_describe(payload: dict, user: dict = Depends(_current_user)):
    """
    Optional Gemini helper (text for humans only, never provides coordinates or math).
    Supports tasks:
      - 'area_query': convert natural sentence into a clean geocoder search string
      - 'explain_placement': plain-language human summary of what network was placed where
    """
    _require_map_enabled()
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Request payload must be a JSON object.")

    task = str(payload.get("task") or "explain_placement").strip()
    if task not in ("area_query", "explain_placement"):
        raise HTTPException(status_code=400, detail="Unsupported AI helper task. Use 'area_query' or 'explain_placement'.")

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        return {
            "ok": False,
            "ai_available": False,
            "fallback": True,
            "task": task,
            "label": "AI-generated summary",
            "search_query": "",
            "text": "Optional AI assistant is unavailable (GEMINI_API_KEY is not set). Use standard area search directly."
        }

    ctx, net, version, net_area = _get_active_network_context()

    if task == "area_query":
        sentence = str(payload.get("text") or "").strip()
        if len(sentence) < 2 or len(sentence) > 400:
            raise HTTPException(status_code=400, detail="Describe your area in 2 to 400 characters.")
        prompt = (
            "Convert this natural-language location description into ONE short municipal place search query "
            "(street/neighborhood, city, state/country) suitable for OpenStreetMap Nominatim. "
            "Output ONLY the clean search query text. Never output coordinates, lat/lon numbers, scale factors, or quotes.\n\n"
            f"Description: {sentence}"
        )
        try:
            raw = _call_gemini_text(prompt, timeout_s=10.0)
            cleaned = _strip_quotes_and_coords(raw, max_len=120)
            if not cleaned:
                raise ValueError("Empty search query")
            return {
                "ok": True,
                "ai_available": True,
                "fallback": False,
                "task": task,
                "label": "AI-generated summary",
                "search_query": cleaned,
                "text": f"Suggested search query: {cleaned}"
            }
        except Exception:
            return {
                "ok": False,
                "ai_available": True,
                "fallback": True,
                "task": task,
                "label": "AI-generated summary",
                "search_query": "",
                "text": "AI query helper timed out or was unavailable. Enter an area name directly in the Search Area box."
            }

    # task == "explain_placement"
    saved = _load_saved_placement(ctx.network_id, version)
    area_desc = str(payload.get("area_name") or (saved or {}).get("area_name") or net_area or "the selected map area").strip()[:160]
    mode_desc = str(payload.get("mode") or (saved or {}).get("mode") or "fit_to_area").strip()
    net_name = str(net.get("name") or ctx.network_id)
    fac_count = len((ctx.assets or {}).get("facilities") or [])
    sensor_cfg = (ctx.assets or {}).get("sensors") or {}
    sensor_count = len(sensor_cfg.get("pressure_sensors") or []) + len(sensor_cfg.get("flow_sensors") or [])

    prompt = (
        "Write a concise 2-3 sentence plain-language summary for a municipal water operator describing this map overlay. "
        "Mention only human-readable names and counts below; NEVER invent coordinates, scales, street addresses, or survey claims.\n"
        f"- Network: {net_name} (v{version})\n"
        f"- Pipes: {ctx.wn.num_pipes}, Junctions: {ctx.wn.num_junctions}, Sensors: {sensor_count}, Critical Facilities: {fac_count}\n"
        f"- Target Area: {area_desc}\n"
        f"- Placement Method: {'Native WGS84 coordinates' if mode_desc == 'wgs84_direct' else 'Approximate visual fit-to-area overlay'}"
    )
    try:
        summary = _call_gemini_text(prompt, timeout_s=10.0)
        if not summary:
            raise ValueError("Empty summary")
        return {
            "ok": True,
            "ai_available": True,
            "fallback": False,
            "task": task,
            "label": "AI-generated summary",
            "text": summary
        }
    except Exception:
        fallback_txt = (
            f"Showing {net_name} (v{version}) with {ctx.wn.num_pipes} pipelines, {sensor_count} sensors, "
            f"and {fac_count} critical facilities overlaid near {area_desc}. "
            "Approximate placement only; verify against a GIS survey before field work."
        )
        return {
            "ok": False,
            "ai_available": True,
            "fallback": True,
            "task": task,
            "label": "AI-generated summary",
            "text": fallback_txt
        }
