# AquaPilot Optional Citizen / Viewer Grievance & Burst Reporting Module
# Strictly additive & isolated: enabled only when VIEWER_GRIEVANCE_MODE=true in .env.
# Stores reports in dedicated tables (citizen_reports, report_updates, report_incident_links)
# without altering existing tables or the existing incident status chain.

import base64
import html
import json
import math
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any, List, Tuple

from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from dotenv import load_dotenv

from . import store

_APP_DIR = os.path.dirname(os.path.dirname(__file__))
_REPO_DIR = os.path.dirname(_APP_DIR)
_PHOTOS_DIR = os.path.join(_APP_DIR, "data", "photos")

for _env_candidate in [os.path.join(_APP_DIR, ".env"), os.path.join(_REPO_DIR, ".env")]:
    if os.path.exists(_env_candidate):
        load_dotenv(_env_candidate, override=False)

router = APIRouter(prefix="/api/reports", tags=["CitizenReports"])

DEFAULT_ISSUE_TYPES = ["Burst pipe", "Leak", "No water", "Low pressure", "Dirty water", "Other"]
ALLOWED_SEVERITIES = ("Small", "Medium", "Large")
MAX_DESC_LEN = 500
MAX_LANDMARK_LEN = 160
MAX_PHONE_LEN = 20
MAX_PHOTO_BYTES = 1_500_000  # 1.5 MB max after base64 decode

ADVISORY_DISCLAIMER = "We will check your report. It is not confirmed until our crew verifies it."

STATUS_LABEL_MAP = {
    "RECEIVED": "Received",
    "UNDER_REVIEW": "Under review",
    "CREW_ON_THE_WAY": "Crew on the way",
    "BEING_REPAIRED": "Being repaired",
    "RESOLVED": "Resolved",
    "NOT_CONFIRMED": "Not confirmed",
    "ALREADY_REPORTED": "Already reported",
}

INCIDENT_TO_REPORT_CODE = {
    "SUSPECTED": "UNDER_REVIEW",
    "PLAN_APPROVED": "UNDER_REVIEW",
    "ASSIGNED": "CREW_ON_THE_WAY",
    "ACCEPTED": "CREW_ON_THE_WAY",
    "EN_ROUTE": "CREW_ON_THE_WAY",
    "ON_SITE": "CREW_ON_THE_WAY",
    "INSPECTING": "CREW_ON_THE_WAY",
    "REPAIRING": "BEING_REPAIRED",
    "AWAITING_VERIFICATION": "BEING_REPAIRED",
    "CLOSED": "RESOLVED",
}

FRIENDLY_STATUS_MESSAGES = {
    "RECEIVED": "We received your report and will review it shortly.",
    "UNDER_REVIEW": "Control room operators are reviewing your report.",
    "CREW_ON_THE_WAY": "A repair crew has been assigned and is heading to the area.",
    "BEING_REPAIRED": "Field crew is working on the repair.",
    "RESOLVED": "The water issue in your area has been resolved and verified.",
    "NOT_CONFIRMED": "After inspection, no active pipe failure could be confirmed.",
    "ALREADY_REPORTED": "This issue was already reported and linked to an active ticket.",
}


def is_grievance_mode_enabled() -> bool:
    """Reads VIEWER_GRIEVANCE_MODE dynamically from environment (.env default: false)."""
    val = os.getenv("VIEWER_GRIEVANCE_MODE", "false").strip().lower()
    return val in ("1", "true", "yes", "on")


def _require_grievance_enabled():
    if not is_grievance_mode_enabled():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Viewer grievance reporting is disabled (VIEWER_GRIEVANCE_MODE=false)."
        )


def _current_user(authorization: Optional[str] = Header(None)) -> dict:
    """Delegates JWT parsing to main.get_current_user cleanly."""
    from . import main as _main
    return _main.get_current_user(authorization)


def _require_authenticated_viewer_or_manager(user: dict = Depends(_current_user)) -> dict:
    """Allows signed-in Viewer, Operator, or Admin. Rejects Engineer and unauthenticated Public."""
    _require_grievance_enabled()
    username = str(user.get("username") or "anonymous")
    role = str(user.get("role") or "Viewer")
    if username == "anonymous":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Please sign in to submit or view water service reports."
        )
    if role not in ("Viewer", "Operator", "Admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Role '{role}' does not have access to citizen reports."
        )
    return user


def _require_manager(user: dict = Depends(_current_user)) -> dict:
    """Enforces Operator or Admin with 'manage_reports' action in ROLE_PERMISSIONS_MATRIX."""
    _require_grievance_enabled()
    from . import main as _main
    username = str(user.get("username") or "anonymous")
    role = str(user.get("role") or "Viewer")
    allowed = _main.ROLE_PERMISSIONS_MATRIX.get(role, [])
    if username == "anonymous" or role not in ("Operator", "Admin") or "manage_reports" not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access forbidden: Operator or Admin required to manage citizen reports (current role: '{role}')."
        )
    return user


def ensure_reports_tables():
    """Creates dedicated citizen reporting tables and seeds default report settings if absent."""
    with store._db_write_lock:
        conn = store.get_db()
        cur = conn.cursor()
        cur.execute("""
        CREATE TABLE IF NOT EXISTS citizen_reports (
            id TEXT PRIMARY KEY,
            network_id TEXT NOT NULL,
            reporter_username TEXT NOT NULL,
            reporter_name TEXT,
            issue_type TEXT NOT NULL,
            zone TEXT,
            landmark TEXT,
            severity TEXT NOT NULL,
            description TEXT,
            photo_path TEXT,
            phone_private TEXT,
            pin_x REAL,
            pin_y REAL,
            pin_node_id TEXT,
            pin_pipe_id TEXT,
            gps_lat REAL,
            gps_lon REAL,
            status TEXT NOT NULL,
            status_message TEXT,
            duplicate_of_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """)
        cur.execute("""
        CREATE TABLE IF NOT EXISTS report_updates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_id TEXT NOT NULL,
            actor_username TEXT,
            actor_role TEXT,
            action TEXT NOT NULL,
            viewer_status TEXT,
            message TEXT,
            created_at TEXT NOT NULL
        )
        """)
        cur.execute("""
        CREATE TABLE IF NOT EXISTS report_incident_links (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_id TEXT NOT NULL,
            incident_id TEXT NOT NULL,
            link_type TEXT NOT NULL,
            linked_by TEXT,
            created_at TEXT NOT NULL,
            UNIQUE(report_id, incident_id)
        )
        """)
        defaults = [
            ("report_issue_types", json.dumps(DEFAULT_ISSUE_TYPES)),
            ("report_helpline_number", "1916"),
            ("report_helpline_text", "Emergency? Call the water helpline"),
            ("report_rate_limit_per_hour", "5"),
            ("report_priority_boost_per_link", "5.0"),
        ]
        for k, v in defaults:
            cur.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))
        conn.commit()
        conn.close()


ensure_reports_tables()


def _parse_issue_types(settings: Dict[str, str]) -> List[str]:
    raw = (settings.get("report_issue_types") or "").strip()
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list) and parsed:
                return [str(x).strip() for x in parsed if str(x).strip()]
        except Exception:
            parts = [p.strip() for p in raw.split(",") if p.strip()]
            if parts:
                return parts
    return list(DEFAULT_ISSUE_TYPES)


def _get_active_zones() -> Tuple[str, str, List[str]]:
    """Reads active network ID, name, and zone names dynamically from active context."""
    from . import engine
    ctx = engine.get_active_context()
    net = store.get_network(ctx.network_id) or store.get_active_network() or {}
    net_name = str(net.get("name") or ctx.network_id)
    zones = [str(z.get("name")).strip() for z in (ctx.assets or {}).get("zones", []) if z.get("name")]
    if not zones:
        zones = ["General Service Area"]
    return ctx.network_id, net_name, zones


def _strip_html_and_validate(val: Any, max_len: int, field_label: str, required: bool = False) -> str:
    """Strips HTML/script tags, collapses control characters, and enforces max length."""
    if val is None:
        text = ""
    elif not isinstance(val, str):
        raise HTTPException(status_code=400, detail=f"{field_label} must be text.")
    else:
        text = val.strip()

    if re.search(r"<\s*script|javascript:|on\w+\s*=", text, re.IGNORECASE):
        raise HTTPException(status_code=400, detail=f"{field_label} contains disallowed HTML or script content.")

    # Strip any HTML tags safely (handle double-escaped attempts)
    cleaned = html.unescape(text)
    cleaned = re.sub(r"<[^>]+>", "", cleaned)
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", cleaned)
    cleaned = " ".join(cleaned.split())

    if required and not cleaned:
        raise HTTPException(status_code=400, detail=f"{field_label} is required.")
    if len(cleaned) > max_len:
        raise HTTPException(status_code=400, detail=f"{field_label} exceeds maximum {max_len} characters.")
    return cleaned


def _save_report_photo(photo_data: Any, report_id: str) -> Optional[str]:
    """Validates optional base64 photo (mime, magic bytes, size <= 1.5MB) and stores in data/photos/."""
    if not photo_data:
        return None
    if not isinstance(photo_data, str):
        raise HTTPException(status_code=400, detail="Photo must be a valid base64 image string.")

    raw = photo_data.strip()
    if len(raw) > int(MAX_PHOTO_BYTES * 1.45):
        raise HTTPException(status_code=400, detail="Photo is too large (maximum 1.5 MB after compression).")

    ext = None
    b64_body = raw
    if raw.startswith("data:"):
        m = re.match(r"^data:image/(jpeg|jpg|png|webp);base64,(.*)$", raw, re.IGNORECASE | re.DOTALL)
        if not m:
            raise HTTPException(status_code=400, detail="Unsupported photo format. Please upload JPEG, PNG, or WebP.")
        ext = "jpg" if m.group(1).lower() in ("jpeg", "jpg") else m.group(1).lower()
        b64_body = m.group(2)

    try:
        decoded = base64.b64decode(b64_body, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 image payload.")

    if len(decoded) == 0:
        return None
    if len(decoded) > MAX_PHOTO_BYTES:
        raise HTTPException(status_code=400, detail="Photo exceeds maximum size of 1.5 MB.")

    # Verify image magic bytes strictly so HTML/SVG/scripts cannot disguise as photos
    if decoded.startswith(b"\xff\xd8\xff"):
        detected_ext = "jpg"
    elif decoded.startswith(b"\x89PNG\r\n\x1a\n"):
        detected_ext = "png"
    elif decoded.startswith(b"RIFF") and decoded[8:12] == b"WEBP":
        detected_ext = "webp"
    else:
        raise HTTPException(status_code=400, detail="Unrecognized image file header. Allowed types: JPEG, PNG, WebP.")

    final_ext = ext or detected_ext
    os.makedirs(_PHOTOS_DIR, exist_ok=True)
    filename = f"citizen_{report_id}.{final_ext}"
    full_path = os.path.join(_PHOTOS_DIR, filename)
    with open(full_path, "wb") as f_out:
        f_out.write(decoded)
    return filename


def _point_to_segment_dist(px: float, py: float, x1: float, y1: float, x2: float, y2: float) -> float:
    dx, dy = x2 - x1, y2 - y1
    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq <= 1e-12:
        return math.hypot(px - x1, py - y1)
    t = max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / seg_len_sq))
    proj_x = x1 + t * dx
    proj_y = y1 + t * dy
    return math.hypot(px - proj_x, py - proj_y)


def _match_nearest_assets(pin_x: Optional[float], pin_y: Optional[float], zone: str) -> Tuple[Optional[str], Optional[str]]:
    """Server-side matching of clicked schematic coordinates to nearest internal node_id & pipe_id."""
    if pin_x is None or pin_y is None:
        return None, None
    try:
        from . import engine
        ctx = engine.get_active_context()
        topo = ctx.topology or {}
        nodes_by_id = {str(n["id"]): n for n in (topo.get("nodes") or [])}

        best_node, best_nd = None, float("inf")
        for nid, nd in nodes_by_id.items():
            d = math.hypot(pin_x - float(nd["x"]), pin_y - float(nd["y"]))
            if d < best_nd:
                best_nd = d
                best_node = nid

        best_pipe, best_pd = None, float("inf")
        for lk in (topo.get("links") or []):
            if lk.get("type", "pipe") != "pipe":
                continue
            s_nd = nodes_by_id.get(str(lk["start"]))
            e_nd = nodes_by_id.get(str(lk["end"]))
            if not s_nd or not e_nd:
                continue
            d = _point_to_segment_dist(
                pin_x, pin_y,
                float(s_nd["x"]), float(s_nd["y"]),
                float(e_nd["x"]), float(e_nd["y"])
            )
            if d < best_pd:
                best_pd = d
                best_pipe = str(lk["id"])
        return best_node, best_pipe
    except Exception:
        return None, None


def _get_candidate_pipes_for_report(report_row: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Builds a concise list of candidate pipes suggested from the viewer's pin or zone (Operator/Admin only)."""
    try:
        from . import engine
        ctx = engine.get_active_context(report_row.get("network_id"))
        topo = ctx.topology or {}
        nodes_by_id = {str(n["id"]): n for n in (topo.get("nodes") or [])}
        target_zone = str(report_row.get("zone") or "")
        pin_pipe = report_row.get("pin_pipe_id")
        pin_x = report_row.get("pin_x")
        pin_y = report_row.get("pin_y")

        candidates: List[Tuple[float, Dict[str, Any]]] = []
        for lk in (topo.get("links") or []):
            if lk.get("type", "pipe") != "pipe":
                continue
            pid = str(lk["id"])
            s_nd = nodes_by_id.get(str(lk["start"])) or {}
            e_nd = nodes_by_id.get(str(lk["end"])) or {}
            same_zone = (s_nd.get("zone") == target_zone or e_nd.get("zone") == target_zone)
            score = 0.0
            if pid == pin_pipe:
                score = -1000.0
            elif pin_x is not None and pin_y is not None and s_nd and e_nd:
                score = _point_to_segment_dist(
                    float(pin_x), float(pin_y),
                    float(s_nd["x"]), float(s_nd["y"]),
                    float(e_nd["x"]), float(e_nd["y"])
                )
            elif same_zone:
                score = 10.0
            else:
                score = 500.0
            if not same_zone and pid != pin_pipe and pin_x is None:
                score += 200.0
            candidates.append((score, {
                "pipe_id": pid,
                "diameter_mm": lk.get("diameter_mm", 0),
                "length_m": lk.get("length_m", 0),
                "zone": s_nd.get("zone") or target_zone,
                "suggested": (pid == pin_pipe) or same_zone
            }))

        candidates.sort(key=lambda item: item[0])
        return [c[1] for c in candidates[:12]]
    except Exception:
        return []


def _get_linked_incident_for_report(report_id: str) -> Optional[Dict[str, Any]]:
    """Fetches latest linked incident & link metadata for a report if linked."""
    conn = store.get_db()
    cur = conn.cursor()
    cur.execute("""
        SELECT l.incident_id, l.link_type, l.linked_by, l.created_at AS linked_at
        FROM report_incident_links l
        WHERE l.report_id = ?
        ORDER BY l.id DESC LIMIT 1
    """, (report_id,))
    row = cur.fetchone()
    conn.close()
    if not row:
        return None
    link = dict(row)
    inc = store.get_incident(link["incident_id"])
    if not inc:
        return None
    return {**inc, "link_type": link["link_type"], "linked_by": link["linked_by"], "linked_at": link["linked_at"]}


def _derive_status_code(report_row: Dict[str, Any], linked_inc: Optional[Dict[str, Any]]) -> str:
    base_st = str(report_row.get("status") or "RECEIVED").upper()
    if base_st in ("NOT_CONFIRMED", "ALREADY_REPORTED"):
        return base_st
    if linked_inc:
        inc_st = str(linked_inc.get("status") or "SUSPECTED").upper()
        # Check workorder progress if incident is in active engineer repair steps
        try:
            wos = [w for w in store.get_workorders(network_id=linked_inc.get("network_id")) if w.get("incident_id") == linked_inc["id"]]
            if wos:
                wo_st = str(wos[0].get("status") or "").upper()
                if wo_st in INCIDENT_TO_REPORT_CODE and inc_st != "CLOSED":
                    return INCIDENT_TO_REPORT_CODE[wo_st]
        except Exception:
            pass
        return INCIDENT_TO_REPORT_CODE.get(inc_st, "UNDER_REVIEW")
    if base_st in STATUS_LABEL_MAP:
        return base_st
    return "RECEIVED"


def _fetch_report_updates(report_id: str) -> List[Dict[str, Any]]:
    conn = store.get_db()
    cur = conn.cursor()
    cur.execute(
        "SELECT id, actor_username, actor_role, action, viewer_status, message, created_at "
        "FROM report_updates WHERE report_id = ? ORDER BY id ASC",
        (report_id,)
    )
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def _viewer_safe_report(row: Dict[str, Any], updates: Optional[List[Dict[str, Any]]] = None, linked_inc: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """
    Strictly projects ONLY citizen-safe fields for Viewers:
    never exposes pipe IDs, node IDs, engineer names, pressures, or internal incident IDs.
    """
    code = _derive_status_code(row, linked_inc)
    label = STATUS_LABEL_MAP.get(code, "Received")
    custom_msg = row.get("status_message")
    safe_msg = custom_msg if (custom_msg and code in ("NOT_CONFIRMED", "ALREADY_REPORTED", "UNDER_REVIEW")) else FRIENDLY_STATUS_MESSAGES.get(code, "")
    if code == "RESOLVED":
        safe_msg = FRIENDLY_STATUS_MESSAGES["RESOLVED"]

    safe_updates = []
    for u in (updates or []):
        safe_updates.append({
            "status_label": STATUS_LABEL_MAP.get(str(u.get("viewer_status") or "").upper(), u.get("viewer_status") or label),
            "message": u.get("message") or "",
            "created_at": u.get("created_at")
        })

    return {
        "id": row["id"],
        "issue_type": row["issue_type"],
        "zone": row["zone"],
        "landmark": row.get("landmark") or "",
        "severity": row["severity"],
        "description": row.get("description") or "",
        "has_photo": bool(row.get("photo_path")),
        "photo_url": f"/api/reports/{row['id']}/photo" if row.get("photo_path") else None,
        "has_pin": row.get("pin_x") is not None and row.get("pin_y") is not None,
        "has_location": row.get("gps_lat") is not None and row.get("gps_lon") is not None,
        "status_code": code,
        "status_label": label,
        "status_message": safe_msg,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "updates": safe_updates,
    }


def _operator_report_projection(row: Dict[str, Any]) -> Dict[str, Any]:
    """Full operator/admin projection including duplicate nearby count, zone sensor alerts & pipe candidates."""
    linked_inc = _get_linked_incident_for_report(row["id"])
    code = _derive_status_code(row, linked_inc)

    # Duplicate detection by same network + zone/proximity within 6 hours
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=6)).isoformat()
    conn = store.get_db()
    cur = conn.cursor()
    cur.execute(
        "SELECT id, zone, pin_x, pin_y, gps_lat, gps_lon FROM citizen_reports "
        "WHERE id != ? AND network_id = ? AND created_at >= ? AND status != 'NOT_CONFIRMED'",
        (row["id"], row["network_id"], cutoff)
    )
    peers = [dict(r) for r in cur.fetchall()]
    conn.close()

    similar_ids: List[str] = []
    for p in peers:
        same_zone = (p.get("zone") or "") == (row.get("zone") or "")
        near_pin = False
        if row.get("pin_x") is not None and p.get("pin_x") is not None:
            near_pin = math.hypot(float(row["pin_x"]) - float(p["pin_x"]), float(row["pin_y"]) - float(p["pin_y"])) <= 60.0
        near_gps = False
        if row.get("gps_lat") is not None and p.get("gps_lat") is not None:
            near_gps = math.hypot(float(row["gps_lat"]) - float(p["gps_lat"]), float(row["gps_lon"]) - float(p["gps_lon"])) <= 0.005
        if same_zone or near_pin or near_gps:
            similar_ids.append(p["id"])

    # Any open sensor-flagged incidents matching this report's zone
    zone_incidents: List[Dict[str, Any]] = []
    try:
        from . import engine
        ctx = engine.get_active_context(row["network_id"])
        topo_nodes = {str(n["id"]): n for n in (ctx.topology or {}).get("nodes", [])}
        pipe_zones: Dict[str, str] = {}
        for lk in (ctx.topology or {}).get("links", []):
            s_z = (topo_nodes.get(str(lk["start"])) or {}).get("zone")
            if s_z:
                pipe_zones[str(lk["id"])] = s_z

        for inc in store.get_incidents(row["network_id"]):
            if str(inc.get("status") or "").upper() == "CLOSED":
                continue
            inc_zone = inc.get("zone") or pipe_zones.get(str(inc.get("suspected_pipe_id") or ""))
            if not row.get("zone") or inc_zone == row.get("zone"):
                zone_incidents.append({
                    "id": inc["id"],
                    "suspected_pipe_id": inc["suspected_pipe_id"],
                    "status": inc["status"],
                    "priority": inc["priority"],
                    "priority_score": inc["priority_score"],
                })
    except Exception:
        pass

    return {
        **row,
        "photo_url": f"/api/reports/{row['id']}/photo" if row.get("photo_path") else None,
        "status_code": code,
        "status_label": STATUS_LABEL_MAP.get(code, code),
        "similar_nearby_count": len(similar_ids),
        "similar_report_ids": similar_ids,
        "zone_sensor_incidents": zone_incidents,
        "candidate_pipes": _get_candidate_pipes_for_report(row),
        "linked_incident": {
            "id": linked_inc["id"],
            "status": linked_inc["status"],
            "suspected_pipe_id": linked_inc["suspected_pipe_id"],
            "priority": linked_inc["priority"],
            "priority_score": linked_inc["priority_score"],
            "link_type": linked_inc["link_type"],
        } if linked_inc else None,
        "updates": _fetch_report_updates(row["id"]),
    }


def _emit_report_event(network_id: str, event_type: str, payload: Dict[str, Any], target_roles: List[str], owner_username: Optional[str] = None, source_user: Optional[str] = None):
    """Logs sequential hub event and dispatches to authorized active sockets safely."""
    import asyncio
    from . import hub as _hub_mod
    # Store target_owner inside payload for owner-scoped replay & delivery
    enriched_payload = dict(payload)
    if owner_username:
        enriched_payload["_target_owner"] = owner_username

    event_id = store.log_event(network_id, event_type, enriched_payload, target_roles)
    if not _hub_mod.hub.active_connections:
        return event_id

    msg = {
        "event_id": event_id,
        "network_id": network_id,
        "type": event_type,
        "payload": {k: v for k, v in enriched_payload.items() if k != "_target_owner"},
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "source_user": source_user or "system",
        "is_replay": False
    }

    async def _send_filtered():
        dead = []
        for ws, meta in list(_hub_mod.hub.active_connections.items()):
            role = meta.get("role", "Public")
            uname = meta.get("username", "")
            authorized = False
            if role in ("Admin", "Operator") and (role in target_roles or "*" in target_roles):
                authorized = True
            elif role == "Viewer" and "Viewer" in target_roles:
                if owner_username and uname == owner_username:
                    authorized = True
            if not authorized:
                continue
            try:
                await ws.send_json(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            _hub_mod.hub.disconnect(ws)

    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            asyncio.create_task(_send_filtered())
        else:
            loop.run_until_complete(_send_filtered())
    except Exception:
        pass
    return event_id


def sync_reports_for_incident(incident_id: str, actor_username: str = "system"):
    """Synchronizes citizen report statuses & sends safe owner notifications when linked incident advances."""
    if not is_grievance_mode_enabled():
        return
    ensure_reports_tables()
    inc = store.get_incident(incident_id)
    if not inc:
        return

    conn = store.get_db()
    cur = conn.cursor()
    cur.execute(
        "SELECT DISTINCT r.* FROM citizen_reports r "
        "JOIN report_incident_links l ON r.id = l.report_id "
        "WHERE l.incident_id = ?",
        (incident_id,)
    )
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()

    if not rows:
        return

    now_iso = datetime.now(timezone.utc).isoformat()
    for rep in rows:
        if rep.get("status") == "NOT_CONFIRMED":
            continue
        new_code = _derive_status_code(rep, inc)
        if rep.get("status") == new_code and new_code != "RESOLVED":
            continue
        msg = FRIENDLY_STATUS_MESSAGES.get(new_code, "Status updated.")
        with store._db_write_lock:
            c2 = store.get_db()
            cur2 = c2.cursor()
            cur2.execute(
                "UPDATE citizen_reports SET status = ?, status_message = ?, updated_at = ? WHERE id = ?",
                (new_code, msg, now_iso, rep["id"])
            )
            cur2.execute(
                "INSERT INTO report_updates (report_id, actor_username, actor_role, action, viewer_status, message, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (rep["id"], actor_username, "System", "INCIDENT_SYNC", new_code, msg, now_iso)
            )
            c2.commit()
            c2.close()

        ev_type = "report_resolved" if new_code == "RESOLVED" else "report_updated"
        _emit_report_event(
            network_id=rep["network_id"],
            event_type=ev_type,
            payload={
                "report_id": rep["id"],
                "status_code": new_code,
                "status_label": STATUS_LABEL_MAP.get(new_code, new_code),
                "status_message": msg,
                "updated_at": now_iso,
            },
            target_roles=["Operator", "Admin", "Viewer"],
            owner_username=rep["reporter_username"],
            source_user=actor_username,
        )


def _apply_report_priority_boost(incident_id: str, settings: Dict[str, str]):
    """Boosts linked incident priority score by documented weight per linked citizen report (capped at 100)."""
    inc = store.get_incident(incident_id)
    if not inc:
        return
    try:
        boost_each = float(settings.get("report_priority_boost_per_link", "5.0"))
    except (TypeError, ValueError):
        boost_each = 5.0

    conn = store.get_db()
    cur = conn.cursor()
    cur.execute("SELECT COUNT(DISTINCT report_id) AS cnt FROM report_incident_links WHERE incident_id = ?", (incident_id,))
    cnt = int((cur.fetchone() or {"cnt": 0})["cnt"])
    conn.close()

    if cnt <= 0 or boost_each <= 0:
        return

    base_score = float(inc.get("priority_score") or 50.0)
    new_score = round(min(100.0, base_score + boost_each), 1)
    if new_score >= 80.0:
        new_level = "CRITICAL"
    elif new_score >= 55.0:
        new_level = "HIGH"
    elif new_score >= 30.0:
        new_level = "MEDIUM"
    else:
        new_level = "LOW"

    store.update_incident(incident_id, {"priority_score": new_score, "priority": new_level})


def get_linked_reports_summary_for_incident(incident_id: str) -> List[Dict[str, Any]]:
    """Returns anonymized/safe linked citizen reports for Operator/Admin Activity History & incident detail."""
    ensure_reports_tables()
    conn = store.get_db()
    cur = conn.cursor()
    cur.execute("""
        SELECT r.id, r.issue_type, r.severity, r.zone, r.landmark, r.created_at, l.link_type, l.linked_by, l.created_at AS linked_at
        FROM citizen_reports r
        JOIN report_incident_links l ON r.id = l.report_id
        WHERE l.incident_id = ?
        ORDER BY l.id ASC
    """, (incident_id,))
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


# --- Routes ---

@router.get("/config")
def get_reports_config():
    """Public flag endpoint returning whether Citizen/Viewer grievance mode is active."""
    return {"enabled": is_grievance_mode_enabled()}


@router.get("/form-config")
def get_form_config(user: dict = Depends(_require_authenticated_viewer_or_manager)):
    """Returns active network zones, editable issue types, helpline details, and validation limits."""
    ensure_reports_tables()
    net_id, net_name, zones = _get_active_zones()
    settings = store.get_settings()
    helpline_num = (settings.get("report_helpline_number") or "").strip()
    helpline_txt = (settings.get("report_helpline_text") or "Emergency? Call the water helpline").strip()

    return {
        "enabled": True,
        "network_id": net_id,
        "network_name": net_name,
        "zones": zones,
        "issue_types": _parse_issue_types(settings),
        "severities": list(ALLOWED_SEVERITIES),
        "helpline_number": helpline_num,
        "helpline_text": helpline_txt if helpline_num else "",
        "description_max_chars": MAX_DESC_LEN,
        "landmark_max_chars": MAX_LANDMARK_LEN,
        "photo_max_bytes": MAX_PHOTO_BYTES,
        "rate_limit_per_hour": int(float(settings.get("report_rate_limit_per_hour", "5"))),
        "advisory_notice": ADVISORY_DISCLAIMER,
    }


@router.get("/geometry")
def get_viewer_geometry(user: dict = Depends(_require_authenticated_viewer_or_manager)):
    """
    Viewer-safe read-only schematic geometry: returns pipes and node points ONLY.
    Never exposes node IDs, pipe IDs, pressures, incidents, sensors, valves, or facilities.
    """
    from . import engine
    ctx = engine.get_active_context()
    topo = ctx.topology or {}
    nodes_by_id = {str(n["id"]): n for n in (topo.get("nodes") or [])}

    safe_nodes = [
        {"x": round(float(n["x"]), 2), "y": round(float(n["y"]), 2), "zone": n.get("zone") or ""}
        for n in (topo.get("nodes") or [])
    ]
    safe_pipes = []
    for lk in (topo.get("links") or []):
        s_nd = nodes_by_id.get(str(lk["start"]))
        e_nd = nodes_by_id.get(str(lk["end"]))
        if not s_nd or not e_nd:
            continue
        pts = [[round(float(s_nd["x"]), 2), round(float(s_nd["y"]), 2)]]
        try:
            wn_link = ctx.wn.get_link(str(lk["id"]))
            for vx, vy in (getattr(wn_link, "vertices", None) or []):
                pts.append([round(float(vx), 2), round(float(vy), 2)])
        except Exception:
            pass
        pts.append([round(float(e_nd["x"]), 2), round(float(e_nd["y"]), 2)])
        safe_pipes.append({"points": pts, "zone": s_nd.get("zone") or ""})

    return {
        "bounds": topo.get("bounds") or {"min_x": 0, "max_x": 100, "min_y": 0, "max_y": 100},
        "nodes": safe_nodes,
        "pipes": safe_pipes,
    }


@router.post("")
def create_report(payload: dict, user: dict = Depends(_require_authenticated_viewer_or_manager)):
    """Creates a citizen water report (Viewer or Operator/Admin on behalf of a caller)."""
    ensure_reports_tables()
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Report payload must be a JSON object.")

    settings = store.get_settings()
    net_id, _, valid_zones = _get_active_zones()
    valid_issues = _parse_issue_types(settings)

    issue_type = _strip_html_and_validate(payload.get("issue_type"), 80, "Issue type", required=True)
    if issue_type not in valid_issues:
        raise HTTPException(status_code=400, detail=f"Invalid issue type '{issue_type}'. Choose from: {', '.join(valid_issues)}.")

    zone = _strip_html_and_validate(payload.get("zone"), 120, "Area / Zone", required=True)
    if zone not in valid_zones:
        raise HTTPException(status_code=400, detail=f"Selected area '{zone}' is not valid for the active network.")

    severity = _strip_html_and_validate(payload.get("severity") or "Medium", 20, "Severity", required=True)
    if severity not in ALLOWED_SEVERITIES:
        raise HTTPException(status_code=400, detail="Severity must be Small, Medium, or Large.")

    landmark = _strip_html_and_validate(payload.get("landmark"), MAX_LANDMARK_LEN, "Landmark / Address", required=True)
    description = _strip_html_and_validate(payload.get("description") or "", MAX_DESC_LEN, "Description", required=False)
    phone_private = _strip_html_and_validate(payload.get("phone") or "", MAX_PHONE_LEN, "Contact phone", required=False)
    if phone_private and not re.match(r"^[0-9+\-\s()]{6,20}$", phone_private):
        raise HTTPException(status_code=400, detail="Phone number contains invalid characters.")

    pin_x = payload.get("pin_x")
    pin_y = payload.get("pin_y")
    if pin_x is not None and pin_y is not None:
        try:
            pin_x = float(pin_x)
            pin_y = float(pin_y)
            if not (math.isfinite(pin_x) and math.isfinite(pin_y)):
                raise ValueError()
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Schematic map pin coordinates must be finite numbers.")
    else:
        pin_x = None
        pin_y = None

    gps_lat = payload.get("gps_lat")
    gps_lon = payload.get("gps_lon")
    if gps_lat is not None and gps_lon is not None:
        try:
            gps_lat = float(gps_lat)
            gps_lon = float(gps_lon)
            if not (-90.0 <= gps_lat <= 90.0 and -180.0 <= gps_lon <= 180.0):
                raise ValueError()
        except (TypeError, ValueError):
            raise HTTPException(status_code=400, detail="Location coordinates are invalid.")
    else:
        gps_lat = None
        gps_lon = None

    username = str(user["username"])
    role = str(user.get("role") or "Viewer")
    reporter_name = _strip_html_and_validate(
        payload.get("caller_name") if role in ("Operator", "Admin") and payload.get("caller_name") else (user.get("full_name") or username),
        80, "Reporter name", required=False
    )

    # Rate limit check for Viewer role
    if role == "Viewer":
        try:
            max_per_hr = max(1, int(float(settings.get("report_rate_limit_per_hour", "5"))))
        except Exception:
            max_per_hr = 5
        hour_ago = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        conn = store.get_db()
        cnt = int(conn.execute(
            "SELECT COUNT(*) FROM citizen_reports WHERE reporter_username = ? AND created_at >= ?",
            (username, hour_ago)
        ).fetchone()[0])
        conn.close()
        if cnt >= max_per_hr:
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit reached: maximum {max_per_hr} reports per hour allowed. Please try again later."
            )

    # Optional same-account identical duplicate suppression within 10 minutes
    force_new = bool(payload.get("force_new"))
    add_to_existing = bool(payload.get("add_to_existing"))
    ten_min_ago = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    conn = store.get_db()
    dup_row = conn.execute(
        "SELECT id FROM citizen_reports WHERE reporter_username = ? AND network_id = ? "
        "AND issue_type = ? AND zone = ? AND landmark = ? AND description = ? "
        "AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
        (username, net_id, issue_type, zone, landmark, description, ten_min_ago)
    ).fetchone()
    conn.close()

    if dup_row and not force_new:
        existing_id = dup_row["id"]
        if add_to_existing:
            now_iso = datetime.now(timezone.utc).isoformat()
            with store._db_write_lock:
                c2 = store.get_db()
                c2.execute(
                    "UPDATE citizen_reports SET updated_at = ? WHERE id = ?",
                    (now_iso, existing_id)
                )
                c2.execute(
                    "INSERT INTO report_updates (report_id, actor_username, actor_role, action, viewer_status, message, created_at) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (existing_id, username, role, "CITIZEN_FOLLOWUP", "RECEIVED", f"Follow-up sent ({severity}): {description or landmark}", now_iso)
                )
                c2.commit()
                c2.close()
            return {"status": "appended", "existing_report_id": existing_id, "message": "Added to your earlier report."}

        raise HTTPException(
            status_code=409,
            detail={
                "code": "IDENTICAL_RECENT_REPORT",
                "existing_report_id": existing_id,
                "message": "You submitted an identical report in the last 10 minutes. Add to your previous report instead?"
            }
        )

    report_id = f"RPT-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:6].upper()}"
    photo_filename = _save_report_photo(payload.get("photo_base64"), report_id)
    pin_node_id, pin_pipe_id = _match_nearest_assets(pin_x, pin_y, zone)
    now_iso = datetime.now(timezone.utc).isoformat()

    with store._db_write_lock:
        conn = store.get_db()
        cur = conn.cursor()
        cur.execute("""
            INSERT INTO citizen_reports (
                id, network_id, reporter_username, reporter_name, issue_type, zone, landmark,
                severity, description, photo_path, phone_private, pin_x, pin_y, pin_node_id, pin_pipe_id,
                gps_lat, gps_lon, status, status_message, duplicate_of_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (
            report_id, net_id, username, reporter_name, issue_type, zone, landmark,
            severity, description, photo_filename, phone_private, pin_x, pin_y, pin_node_id, pin_pipe_id,
            gps_lat, gps_lon, "RECEIVED", FRIENDLY_STATUS_MESSAGES["RECEIVED"], None, now_iso, now_iso
        ))
        cur.execute("""
            INSERT INTO report_updates (report_id, actor_username, actor_role, action, viewer_status, message, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (report_id, username, role, "CREATED", "RECEIVED", FRIENDLY_STATUS_MESSAGES["RECEIVED"], now_iso))
        conn.commit()
        conn.close()

    store.log_audit(
        username=username,
        action="CREATE_CITIZEN_REPORT",
        entity_type="CITIZEN_REPORT",
        entity_id=report_id,
        details=f"Citizen report submitted: {issue_type} ({severity}) in {zone} near {landmark}",
        network_id=net_id
    )

    _emit_report_event(
        network_id=net_id,
        event_type="report_created",
        payload={
            "report_id": report_id,
            "issue_type": issue_type,
            "severity": severity,
            "zone": zone,
            "landmark": landmark,
            "reporter_name": reporter_name,
            "created_at": now_iso,
        },
        target_roles=["Operator", "Admin"],
        source_user=username
    )

    conn = store.get_db()
    created_row = dict(conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone())
    conn.close()
    updates = _fetch_report_updates(report_id)
    return {
        "status": "created",
        "advisory_notice": ADVISORY_DISCLAIMER,
        "report": _viewer_safe_report(created_row, updates=updates, linked_inc=None)
    }


@router.get("/mine")
def list_my_reports(user: dict = Depends(_require_authenticated_viewer_or_manager)):
    """Returns only reports submitted by the currently signed-in account using safe Viewer projections."""
    ensure_reports_tables()
    conn = store.get_db()
    rows = [dict(r) for r in conn.execute(
        "SELECT * FROM citizen_reports WHERE reporter_username = ? ORDER BY created_at DESC",
        (user["username"],)
    ).fetchall()]
    conn.close()

    safe_list = []
    for r in rows:
        linked = _get_linked_incident_for_report(r["id"])
        updates = _fetch_report_updates(r["id"])
        safe_list.append(_viewer_safe_report(r, updates=updates, linked_inc=linked))
    return {"reports": safe_list}


@router.get("")
def list_all_reports(
    status_filter: Optional[str] = None,
    zone: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
    user: dict = Depends(_require_manager)
):
    """Operator/Admin: lists citizen reports for active network with filters and pagination."""
    ensure_reports_tables()
    from . import engine
    net_id = engine.get_active_context().network_id

    query = "SELECT * FROM citizen_reports WHERE network_id = ?"
    params: List[Any] = [net_id]
    if status_filter and status_filter.upper() != "ALL":
        query += " AND status = ?"
        params.append(status_filter.upper())
    if zone and zone != "ALL":
        query += " AND zone = ?"
        params.append(zone)
    if date_from:
        query += " AND created_at >= ?"
        params.append(date_from)
    if date_to:
        query += " AND created_at <= ?"
        params.append(date_to)

    safe_limit = max(1, min(200, int(limit)))
    safe_offset = max(0, int(offset))
    query += " ORDER BY created_at DESC LIMIT ? OFFSET ?"
    params.extend([safe_limit, safe_offset])

    conn = store.get_db()
    rows = [dict(r) for r in conn.execute(query, params).fetchall()]
    new_count = int(conn.execute(
        "SELECT COUNT(*) FROM citizen_reports WHERE network_id = ? AND status = 'RECEIVED'",
        (net_id,)
    ).fetchone()[0])
    conn.close()

    return {
        "network_id": net_id,
        "new_count": new_count,
        "reports": [_operator_report_projection(r) for r in rows]
    }


@router.get("/{report_id}")
def get_report_detail(report_id: str, user: dict = Depends(_require_authenticated_viewer_or_manager)):
    """Returns full report detail for Operator/Admin, or safe owner-only detail for Viewer."""
    ensure_reports_tables()
    conn = store.get_db()
    row = conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")

    rep = dict(row)
    role = user.get("role", "Viewer")
    if role == "Viewer":
        if rep["reporter_username"] != user["username"]:
            raise HTTPException(status_code=403, detail="Access forbidden: you can only view your own reports.")
        linked = _get_linked_incident_for_report(rep["id"])
        updates = _fetch_report_updates(rep["id"])
        return {"report": _viewer_safe_report(rep, updates=updates, linked_inc=linked)}

    return {"report": _operator_report_projection(rep)}


@router.get("/{report_id}/photo")
def get_report_photo(report_id: str, user: dict = Depends(_require_authenticated_viewer_or_manager)):
    """Serves uploaded citizen photo strictly to Operator/Admin or owning Viewer."""
    ensure_reports_tables()
    conn = store.get_db()
    row = conn.execute("SELECT reporter_username, photo_path FROM citizen_reports WHERE id = ?", (report_id,)).fetchone()
    conn.close()
    if not row or not row["photo_path"]:
        raise HTTPException(status_code=404, detail="Report photo not found.")
    if user.get("role") == "Viewer" and row["reporter_username"] != user["username"]:
        raise HTTPException(status_code=403, detail="Access forbidden.")

    full_path = os.path.join(_PHOTOS_DIR, os.path.basename(row["photo_path"]))
    if not os.path.exists(full_path):
        raise HTTPException(status_code=404, detail="Photo file missing.")
    ext = os.path.splitext(full_path)[1].lower()
    mime = "image/png" if ext == ".png" else ("image/webp" if ext == ".webp" else "image/jpeg")
    with open(full_path, "rb") as f:
        return Response(content=f.read(), media_type=mime)


@router.post("/{report_id}/verify")
async def verify_report(report_id: str, payload: dict, user: dict = Depends(_require_manager)):
    """
    Operator/Admin verifies citizen report & creates an incident through the EXISTING
    burst/incident creation controller path so all normal isolation/dispatch/closure steps apply.
    """
    ensure_reports_tables()
    from . import engine, main as _main

    conn = store.get_db()
    row = conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")
    rep = dict(row)

    existing_link = _get_linked_incident_for_report(report_id)
    if existing_link:
        raise HTTPException(status_code=400, detail=f"Report is already linked to incident {existing_link['id']}.")

    active_ctx = engine.get_active_context()
    if active_ctx.network_id != rep["network_id"]:
        raise HTTPException(
            status_code=400,
            detail=f"Active network is '{active_ctx.network_id}', but report belongs to '{rep['network_id']}'. Switch active network first."
        )
    ctx = active_ctx
    pipe_id = str((payload or {}).get("pipe_id") or rep.get("pin_pipe_id") or "").strip()
    if not pipe_id or pipe_id not in ctx.wn.pipe_name_list:
        cands = _get_candidate_pipes_for_report(rep)
        if not cands:
            raise HTTPException(status_code=400, detail="No valid pipe available in active network to verify report.")
        pipe_id = cands[0]["pipe_id"]

    sev_coeff = {"Small": 0.015, "Medium": 0.025, "Large": 0.035}.get(rep.get("severity", "Medium"), 0.025)
    sev_size = rep.get("severity", "Medium").lower()

    burst_req = _main.BurstTriggerRequest(
        pipe_id=pipe_id,
        mode="click",
        leak_coeff=sev_coeff,
        leak_size=sev_size
    )
    burst_res = await _main.trigger_burst_controller(burst_req, user=user)
    inc_id = burst_res["incident_id"]

    now_iso = datetime.now(timezone.utc).isoformat()
    with store._db_write_lock:
        c2 = store.get_db()
        c2.execute(
            "INSERT OR IGNORE INTO report_incident_links (report_id, incident_id, link_type, linked_by, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (report_id, inc_id, "PRIMARY_SOURCE", user["username"], now_iso)
        )
        c2.execute(
            "UPDATE citizen_reports SET status = 'UNDER_REVIEW', status_message = ?, updated_at = ? WHERE id = ?",
            (FRIENDLY_STATUS_MESSAGES["UNDER_REVIEW"], now_iso, report_id)
        )
        c2.execute(
            "INSERT INTO report_updates (report_id, actor_username, actor_role, action, viewer_status, message, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (report_id, user["username"], user["role"], "VERIFIED", "UNDER_REVIEW", FRIENDLY_STATUS_MESSAGES["UNDER_REVIEW"], now_iso)
        )
        c2.commit()
        c2.close()

    # Record Citizen report source & priority boost on the created incident (never sets CONFIRMED)
    inc = store.get_incident(inc_id)
    if inc:
        note_tag = f"Source: Citizen report ({report_id}) in {rep['zone']} near {rep['landmark']}"
        existing_notes = inc.get("notes") or ""
        store.update_incident(inc_id, {"notes": f"{existing_notes} | {note_tag}".strip(" |")})
        _apply_report_priority_boost(inc_id, store.get_settings())
        store.add_timeline_entry(inc_id, "SUSPECTED", user["username"], user["role"], f"Created from Citizen Report {report_id} (Unverified field status)")

    store.log_audit(
        username=user["username"],
        action="VERIFY_CITIZEN_REPORT",
        entity_type="CITIZEN_REPORT",
        entity_id=report_id,
        details=f"Verified report {report_id} and created incident {inc_id} on Pipe {pipe_id} (source=Citizen report)",
        network_id=rep["network_id"]
    )

    _emit_report_event(
        network_id=rep["network_id"],
        event_type="report_updated",
        payload={
            "report_id": report_id,
            "status_code": "UNDER_REVIEW",
            "status_label": STATUS_LABEL_MAP["UNDER_REVIEW"],
            "status_message": FRIENDLY_STATUS_MESSAGES["UNDER_REVIEW"],
            "incident_id": inc_id,
            "updated_at": now_iso,
        },
        target_roles=["Operator", "Admin", "Viewer"],
        owner_username=rep["reporter_username"],
        source_user=user["username"]
    )

    final_inc_status = "SUSPECTED"
    if bool((payload or {}).get("approve_plan")):
        plan_req = _main.ApprovePlanRequest(
            plan_type=str((payload or {}).get("plan_type") or "AquaPilot Best Plan"),
            valves_closed=list((payload or {}).get("valves_closed") or []),
            water_wasted_lps=float((payload or {}).get("water_wasted_lps") or 0.0),
            homes_unsupplied=int((payload or {}).get("homes_unsupplied") or 0),
            min_pressure_m=float((payload or {}).get("min_pressure_m") or 0.5),
            why_explanation=str((payload or {}).get("why_explanation") or "Approved from Citizen Report Action Plan review."),
        )
        _main.approve_plan(inc_id, plan_req, user=user)
        final_inc_status = "PLAN_APPROVED"

    return {
        "status": "verified",
        "report_id": report_id,
        "incident_id": inc_id,
        "incident_status": final_inc_status,
        "incident_source": "Citizen report",
        "burst_result": burst_res
    }


@router.post("/{report_id}/link")
def link_report(report_id: str, payload: dict, user: dict = Depends(_require_manager)):
    """Links a citizen report as corroborating evidence to an existing open incident."""
    ensure_reports_tables()
    inc_id = str((payload or {}).get("incident_id") or "").strip()
    if not inc_id:
        raise HTTPException(status_code=400, detail="incident_id is required to link a report.")

    inc = store.get_incident(inc_id)
    if not inc:
        raise HTTPException(status_code=404, detail=f"Incident '{inc_id}' not found.")
    if str(inc.get("status") or "").upper() == "CLOSED":
        raise HTTPException(status_code=400, detail="Cannot link report to an already closed incident.")

    conn = store.get_db()
    row = conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")
    rep = dict(row)

    now_iso = datetime.now(timezone.utc).isoformat()
    with store._db_write_lock:
        c2 = store.get_db()
        c2.execute(
            "INSERT OR IGNORE INTO report_incident_links (report_id, incident_id, link_type, linked_by, created_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (report_id, inc_id, "CORROBORATING", user["username"], now_iso)
        )
        c2.commit()
        c2.close()

    _apply_report_priority_boost(inc_id, store.get_settings())
    store.add_timeline_entry(inc_id, str(inc["status"]), user["username"], user["role"], f"Linked corroborating Citizen Report {report_id}")
    store.log_audit(
        username=user["username"],
        action="LINK_CITIZEN_REPORT",
        entity_type="CITIZEN_REPORT",
        entity_id=report_id,
        details=f"Linked report {report_id} to open incident {inc_id}",
        network_id=rep["network_id"]
    )
    sync_reports_for_incident(inc_id, actor_username=user["username"])

    conn = store.get_db()
    updated = dict(conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone())
    conn.close()
    return {"status": "linked", "report": _operator_report_projection(updated)}


@router.post("/{report_id}/duplicate")
def mark_report_duplicate(report_id: str, payload: dict, user: dict = Depends(_require_manager)):
    """Marks a citizen report as duplicate of an earlier report and notifies the owner."""
    ensure_reports_tables()
    orig_id = str((payload or {}).get("original_report_id") or "").strip()
    if not orig_id or orig_id == report_id:
        raise HTTPException(status_code=400, detail="Specify a different valid original_report_id.")

    conn = store.get_db()
    row = conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone()
    orig = conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (orig_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")
    if not orig:
        raise HTTPException(status_code=404, detail=f"Original report '{orig_id}' not found.")
    rep = dict(row)

    msg = FRIENDLY_STATUS_MESSAGES["ALREADY_REPORTED"]
    now_iso = datetime.now(timezone.utc).isoformat()
    with store._db_write_lock:
        c2 = store.get_db()
        c2.execute(
            "UPDATE citizen_reports SET status = 'ALREADY_REPORTED', duplicate_of_id = ?, status_message = ?, updated_at = ? WHERE id = ?",
            (orig_id, msg, now_iso, report_id)
        )
        c2.execute(
            "INSERT INTO report_updates (report_id, actor_username, actor_role, action, viewer_status, message, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (report_id, user["username"], user["role"], "MARK_DUPLICATE", "ALREADY_REPORTED", msg, now_iso)
        )
        c2.commit()
        c2.close()

    # Propagate link if original report is already linked to an incident
    orig_inc = _get_linked_incident_for_report(orig_id)
    if orig_inc:
        with store._db_write_lock:
            c3 = store.get_db()
            c3.execute(
                "INSERT OR IGNORE INTO report_incident_links (report_id, incident_id, link_type, linked_by, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (report_id, orig_inc["id"], "DUPLICATE_LINKED", user["username"], now_iso)
            )
            c3.commit()
            c3.close()
        _apply_report_priority_boost(orig_inc["id"], store.get_settings())

    store.log_audit(
        username=user["username"],
        action="DUPLICATE_CITIZEN_REPORT",
        entity_type="CITIZEN_REPORT",
        entity_id=report_id,
        details=f"Marked report {report_id} duplicate of {orig_id}",
        network_id=rep["network_id"]
    )
    _emit_report_event(
        network_id=rep["network_id"],
        event_type="report_updated",
        payload={
            "report_id": report_id,
            "status_code": "ALREADY_REPORTED",
            "status_label": STATUS_LABEL_MAP["ALREADY_REPORTED"],
            "status_message": msg,
            "updated_at": now_iso,
        },
        target_roles=["Operator", "Admin", "Viewer"],
        owner_username=rep["reporter_username"],
        source_user=user["username"]
    )
    return {"status": "duplicate", "report_id": report_id, "original_report_id": orig_id}


@router.post("/{report_id}/reject")
def reject_report(report_id: str, payload: dict, user: dict = Depends(_require_manager)):
    """Rejects / marks a report as 'Not confirmed' with a plain-language reason shown to the Viewer."""
    ensure_reports_tables()
    reason = _strip_html_and_validate((payload or {}).get("reason"), 300, "Rejection reason", required=True)

    conn = store.get_db()
    row = conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")
    rep = dict(row)

    now_iso = datetime.now(timezone.utc).isoformat()
    with store._db_write_lock:
        c2 = store.get_db()
        c2.execute(
            "UPDATE citizen_reports SET status = 'NOT_CONFIRMED', status_message = ?, updated_at = ? WHERE id = ?",
            (reason, now_iso, report_id)
        )
        c2.execute(
            "INSERT INTO report_updates (report_id, actor_username, actor_role, action, viewer_status, message, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (report_id, user["username"], user["role"], "REJECTED", "NOT_CONFIRMED", reason, now_iso)
        )
        c2.commit()
        c2.close()

    store.log_audit(
        username=user["username"],
        action="REJECT_CITIZEN_REPORT",
        entity_type="CITIZEN_REPORT",
        entity_id=report_id,
        details=f"Marked report {report_id} Not confirmed: {reason}",
        network_id=rep["network_id"]
    )
    _emit_report_event(
        network_id=rep["network_id"],
        event_type="report_updated",
        payload={
            "report_id": report_id,
            "status_code": "NOT_CONFIRMED",
            "status_label": STATUS_LABEL_MAP["NOT_CONFIRMED"],
            "status_message": reason,
            "updated_at": now_iso,
        },
        target_roles=["Operator", "Admin", "Viewer"],
        owner_username=rep["reporter_username"],
        source_user=user["username"]
    )
    return {"status": "rejected", "report_id": report_id, "status_message": reason}


@router.post("/{report_id}/ask-info")
def ask_more_info(report_id: str, payload: dict, user: dict = Depends(_require_manager)):
    """Sends a plain-language request for more details to the owning Viewer."""
    ensure_reports_tables()
    message = _strip_html_and_validate((payload or {}).get("message"), 300, "Message", required=True)

    conn = store.get_db()
    row = conn.execute("SELECT * FROM citizen_reports WHERE id = ?", (report_id,)).fetchone()
    conn.close()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")
    rep = dict(row)

    now_iso = datetime.now(timezone.utc).isoformat()
    with store._db_write_lock:
        c2 = store.get_db()
        c2.execute(
            "UPDATE citizen_reports SET status = 'UNDER_REVIEW', status_message = ?, updated_at = ? WHERE id = ?",
            (message, now_iso, report_id)
        )
        c2.execute(
            "INSERT INTO report_updates (report_id, actor_username, actor_role, action, viewer_status, message, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (report_id, user["username"], user["role"], "ASK_INFO", "UNDER_REVIEW", message, now_iso)
        )
        c2.commit()
        c2.close()

    store.log_audit(
        username=user["username"],
        action="ASK_INFO_CITIZEN_REPORT",
        entity_type="CITIZEN_REPORT",
        entity_id=report_id,
        details=f"Requested info from {rep['reporter_username']}: {message}",
        network_id=rep["network_id"]
    )
    _emit_report_event(
        network_id=rep["network_id"],
        event_type="report_updated",
        payload={
            "report_id": report_id,
            "status_code": "UNDER_REVIEW",
            "status_label": STATUS_LABEL_MAP["UNDER_REVIEW"],
            "status_message": message,
            "updated_at": now_iso,
        },
        target_roles=["Operator", "Admin", "Viewer"],
        owner_username=rep["reporter_username"],
        source_user=user["username"]
    )
    return {"status": "asked", "report_id": report_id, "message": message}
