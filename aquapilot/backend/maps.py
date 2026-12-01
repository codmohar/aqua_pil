# AquaPilot Optional Real-World Map Layer (Phase 1 Skeleton)
# Strictly additive & isolated: enabled only when MAP_ENABLED=true in .env.
# Reads network/incident state from existing modules without modifying existing tables.
# Never exposes GEMINI_API_KEY or TILE_API_KEY to the browser or logs.

import os
import json
from typing import Optional
from fastapi import APIRouter, Depends, Header, HTTPException, status
from dotenv import load_dotenv

from . import store

# Load .env from app root (aquapilot/.env) or repo root (.env) without overriding explicit process env
_APP_DIR = os.path.dirname(os.path.dirname(__file__))
_REPO_DIR = os.path.dirname(_APP_DIR)
for _env_candidate in [os.path.join(_APP_DIR, ".env"), os.path.join(_REPO_DIR, ".env")]:
    if os.path.exists(_env_candidate):
        load_dotenv(_env_candidate, override=False)

router = APIRouter(prefix="/api/map", tags=["MapLayer"])


def is_map_enabled() -> bool:
    """Reads MAP_ENABLED dynamically from environment (.env default: false)."""
    val = os.getenv("MAP_ENABLED", "false").strip().lower()
    return val in ("1", "true", "yes", "on")


def _get_tile_config() -> dict:
    """Returns safe tile URL & attribution without leaking TILE_API_KEY."""
    tpl = os.getenv("TILE_URL_TEMPLATE", "https://tile.openstreetmap.org/{z}/{x}/{y}.png").strip()
    if not tpl:
        tpl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
    tile_key = os.getenv("TILE_API_KEY", "").strip()
    # If TILE_API_KEY is configured, serve tiles via backend proxy so key stays server-side
    client_tile_url = "/api/map/tiles/{z}/{x}/{y}" if tile_key else tpl
    attribution = "&copy; OpenStreetMap contributors" if "openstreetmap.org" in tpl else "&copy; Map Tile Provider"
    return {
        "tile_url": client_tile_url,
        "attribution": attribution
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
    tile_cfg = _get_tile_config()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    return {
        "enabled": True,
        "tile_url": tile_cfg["tile_url"],
        "attribution": tile_cfg["attribution"],
        "gemini_available": bool(gemini_key),
        "epsg_available": _has_pyproj()
    }


@router.get("/geocode")
def geocode_area(q: str = "", user: dict = Depends(_current_user)):
    _require_map_enabled()
    return {"status": "skeleton", "query": q, "results": []}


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
