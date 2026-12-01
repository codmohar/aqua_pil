# AquaPilot Optional Citizen / Viewer Grievance & Burst Reporting Module
# Strictly additive & isolated: enabled only when VIEWER_GRIEVANCE_MODE=true in .env.
# Stores reports in dedicated tables (citizen_reports, report_updates, report_incident_links)
# without altering existing tables or the existing incident status chain.

import os
from typing import Optional
from fastapi import APIRouter, Depends, Header, HTTPException, status
from dotenv import load_dotenv

from . import store

_APP_DIR = os.path.dirname(os.path.dirname(__file__))
_REPO_DIR = os.path.dirname(_APP_DIR)
for _env_candidate in [os.path.join(_APP_DIR, ".env"), os.path.join(_REPO_DIR, ".env")]:
    if os.path.exists(_env_candidate):
        load_dotenv(_env_candidate, override=False)

router = APIRouter(prefix="/api/reports", tags=["CitizenReports"])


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


def ensure_reports_tables():
    """Creates dedicated citizen reporting tables if they do not exist."""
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
        conn.commit()
        conn.close()


ensure_reports_tables()


@router.get("/config")
def get_reports_config():
    """Public flag endpoint returning whether Citizen/Viewer grievance mode is active."""
    return {"enabled": is_grievance_mode_enabled()}


@router.get("/form-config")
def get_form_config(user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    ensure_reports_tables()
    return {"status": "skeleton", "zones": [], "issue_types": []}


@router.get("/geometry")
def get_viewer_geometry(user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    return {"status": "skeleton", "nodes": [], "pipes": []}


@router.post("")
def create_report(payload: dict, user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    ensure_reports_tables()
    return {"status": "skeleton"}


@router.get("/mine")
def list_my_reports(user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    ensure_reports_tables()
    return {"reports": []}


@router.get("")
def list_all_reports(user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    ensure_reports_tables()
    return {"reports": []}


@router.get("/{report_id}")
def get_report_detail(report_id: str, user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    ensure_reports_tables()
    return {"status": "skeleton", "id": report_id}


@router.post("/{report_id}/verify")
def verify_report(report_id: str, payload: dict, user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    return {"status": "skeleton"}


@router.post("/{report_id}/link")
def link_report(report_id: str, payload: dict, user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    return {"status": "skeleton"}


@router.post("/{report_id}/duplicate")
def mark_report_duplicate(report_id: str, payload: dict, user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    return {"status": "skeleton"}


@router.post("/{report_id}/reject")
def reject_report(report_id: str, payload: dict, user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    return {"status": "skeleton"}


@router.post("/{report_id}/ask-info")
def ask_more_info(report_id: str, payload: dict, user: dict = Depends(_current_user)):
    _require_grievance_enabled()
    return {"status": "skeleton"}
