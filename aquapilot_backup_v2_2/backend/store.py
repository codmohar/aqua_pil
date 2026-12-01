# AquaPilot SQLite Data Store
# Manages database tables and records for users, networks, assets, incidents, work orders, audit logs, and events.
# Provides plain-language persistence and query helpers for all workflow stages and roles.
# Does NOT run hydraulic calculations or physics simulations (handled by engine.py).
# Does NOT bypass role verification or enforce business alert logic (handled by brain.py and main.py).

import sqlite3
import os
import hashlib
import json
from datetime import datetime
from typing import List, Dict, Any, Optional

DB_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "aquapilot.db")


def hash_password(password: str) -> str:
    """Hashes a password with SHA-256 for basic offline authentication."""
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def get_db():
    """Returns a SQLite connection with row dictionary access."""
    conn = sqlite3.connect(DB_PATH, timeout=20.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL")
    except Exception:
        pass
    return conn


def init_db():
    """Creates all required tables if they do not exist, runs migrations, and seeds defaults."""
    conn = get_db()
    cur = conn.cursor()

    cur.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        full_name TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS networks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        area_name TEXT NOT NULL,
        description TEXT,
        filename TEXT NOT NULL,
        file_hash TEXT NOT NULL,
        version INTEGER DEFAULT 1,
        flow_units TEXT DEFAULT 'LPS',
        headloss_formula TEXT DEFAULT 'H-W',
        num_pipes INTEGER DEFAULT 0,
        num_junctions INTEGER DEFAULT 0,
        num_valves INTEGER DEFAULT 0,
        num_tanks INTEGER DEFAULT 0,
        num_reservoirs INTEGER DEFAULT 0,
        num_pumps INTEGER DEFAULT 0,
        total_length_km REAL DEFAULT 0.0,
        total_base_demand_lps REAL DEFAULT 0.0,
        status TEXT DEFAULT 'INACTIVE',
        created_by TEXT DEFAULT 'system',
        created_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS network_assets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        network_id TEXT NOT NULL,
        version INTEGER DEFAULT 1,
        asset_type TEXT NOT NULL,
        asset_data TEXT NOT NULL,
        is_user_confirmed INTEGER DEFAULT 0,
        updated_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        network_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        target_roles TEXT NOT NULL,
        timestamp TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL,
        endpoint TEXT UNIQUE NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS engineer_locations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT UNIQUE NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        accuracy_m REAL NOT NULL,
        updated_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS citizen_complaints (
        id TEXT PRIMARY KEY,
        network_id TEXT NOT NULL,
        citizen_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        ward TEXT NOT NULL,
        issue_type TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT DEFAULT 'PENDING',
        attached_incident_id TEXT,
        timestamp TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS public_notices (
        id TEXT PRIMARY KEY,
        network_id TEXT NOT NULL,
        incident_id TEXT,
        title TEXT NOT NULL,
        affected_zones TEXT NOT NULL,
        expected_restoration TEXT NOT NULL,
        tanker_note TEXT,
        status TEXT DEFAULT 'ACTIVE',
        updated_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS network_settings (
        network_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (network_id, key)
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        network_id TEXT DEFAULT 'net3_valves',
        suspected_pipe_id TEXT NOT NULL,
        actual_pipe_id TEXT,
        status TEXT NOT NULL,
        priority TEXT NOT NULL,
        priority_score REAL NOT NULL,
        leak_size REAL NOT NULL,
        detected_at TEXT NOT NULL,
        closed_at TEXT,
        approved_by TEXT,
        notes TEXT
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS valve_plans (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL,
        plan_type TEXT NOT NULL,
        valves_closed TEXT NOT NULL,
        water_wasted_lps REAL NOT NULL,
        homes_unsupplied INTEGER NOT NULL,
        min_pressure_m REAL NOT NULL,
        isolated_bool INTEGER NOT NULL,
        hospital_safe_bool INTEGER NOT NULL,
        estimated_cost_inr REAL NOT NULL,
        litres_saved_vs_donothing REAL NOT NULL,
        is_feasible INTEGER NOT NULL,
        why_explanation TEXT NOT NULL,
        created_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS workorders (
        id TEXT PRIMARY KEY,
        network_id TEXT DEFAULT 'net3_valves',
        incident_id TEXT NOT NULL,
        assigned_engineer_id TEXT NOT NULL,
        status TEXT NOT NULL,
        engineer_notes TEXT,
        actual_pipe_confirmed TEXT,
        updated_at TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS evidence (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT NOT NULL,
        evidence_type TEXT NOT NULL,
        content_or_path TEXT NOT NULL,
        submitted_by TEXT NOT NULL,
        timestamp TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        network_id TEXT DEFAULT 'net3_valves',
        user_id TEXT,
        username TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        details TEXT NOT NULL,
        timestamp TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )
    """)

    cur.execute("""
    CREATE TABLE IF NOT EXISTS sensor_readings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        network_id TEXT DEFAULT 'net3_valves',
        timestamp TEXT NOT NULL,
        node_id TEXT NOT NULL,
        metric TEXT NOT NULL,
        value REAL NOT NULL,
        is_anomaly INTEGER DEFAULT 0,
        source TEXT DEFAULT 'simulation'
    )
    """)

    # --- Migration Checks: Add network_id column to existing tables if missing ---
    for table in ["incidents", "workorders", "sensor_readings", "audit_logs"]:
        cur.execute(f"PRAGMA table_info({table})")
        columns = [c["name"] for c in cur.fetchall()]
        if "network_id" not in columns:
            cur.execute(f"ALTER TABLE {table} ADD COLUMN network_id TEXT DEFAULT 'net3_valves'")

    # Seed default users (including v2 demo accounts)
    default_users = [
        ("admin", "admin123", "Admin", "Municipal Director"),
        ("operator", "operator123", "Operator", "Central Control Desk Officer"),
        ("engineer", "engineer123", "Engineer", "Field Repair Specialist"),
        ("viewer", "viewer123", "Viewer", "Public Auditor / Observer"),
        ("admin1", "admin123", "Admin", "Chief Municipal Commissioner"),
        ("operator1", "operator123", "Operator", "Duty Desk Officer"),
        ("engineer1", "engineer123", "Engineer", "Senior Mains Technician"),
        ("engineer2", "engineer123", "Engineer", "Rapid Response Technician"),
        ("viewer1", "viewer123", "Viewer", "State Jal Board Auditor")
    ]
    for u, p, r, name in default_users:
        cur.execute(
            "INSERT OR IGNORE INTO users (username, password_hash, role, full_name, created_at) VALUES (?, ?, ?, ?, ?)",
            (u, hash_password(p), r, name, datetime.utcnow().isoformat())
        )

    # Seed default global settings
    default_settings = [
        ("water_cost_per_kl_inr", "25.0"),
        ("hospital_min_pressure_m", "15.0"),
        ("critical_priority_threshold", "75.0"),
        ("weight_critical_facility", "0.40"),
        ("weight_people_affected", "0.25"),
        ("weight_water_loss", "0.20"),
        ("weight_urgency", "0.15")
    ]
    for k, v in default_settings:
        cur.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))

    # Seed library networks if networks table is empty
    cur.execute("SELECT COUNT(*) FROM networks")
    if cur.fetchone()[0] == 0:
        seed_networks = [
            (
                "net3_valves", "Net3 Arterial Grid (with Real Valves)", "Central Municipal District",
                "Primary municipal water distribution twin with 19 verified isolation valves.",
                "Net3_valves.inp", "seed_net3_valves_hash", 1, "GPM", "H-W",
                117, 92, 19, 3, 2, 2, 214.5, 345.8, "ACTIVE", "system", datetime.utcnow().isoformat()
            ),
            (
                "net1", "Net1 Distribution Demo", "Ward 1 Sector A",
                "Compact introductory distribution system (9 junctions, 1 tank, 1 pump).",
                "Net1.inp", "seed_net1_hash", 1, "GPM", "H-W",
                12, 9, 0, 1, 1, 1, 18.2, 55.0, "INACTIVE", "system", datetime.utcnow().isoformat()
            ),
            (
                "net2", "Net2 Regional Feeder", "East Metropolitan Corridor",
                "Medium-scale transmission network (36 junctions, 40 pipes).",
                "Net2.inp", "seed_net2_hash", 1, "GPM", "H-W",
                40, 36, 0, 0, 1, 0, 85.6, 120.4, "INACTIVE", "system", datetime.utcnow().isoformat()
            )
        ]
        cur.executemany("""
            INSERT INTO networks (
                id, name, area_name, description, filename, file_hash, version,
                flow_units, headloss_formula, num_pipes, num_junctions, num_valves,
                num_tanks, num_reservoirs, num_pumps, total_length_km, total_base_demand_lps,
                status, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, seed_networks)

    # Seed initial incidents for Net3 if none exist
    cur.execute("SELECT COUNT(*) FROM incidents WHERE network_id = 'net3_valves'")
    if cur.fetchone()[0] == 0:
        seed_incidents = [
            ("INC-2026-001", "net3_valves", "113", "113", "Suspected Burst", "CRITICAL", 92.5, 0.035, "2026-11-29T08:30:00", None, None, "Severe rupture on Pipe 113 near City Central Hospital corridor. High urgency."),
            ("INC-2026-002", "net3_valves", "161", "161", "Suspected Burst", "HIGH", 68.0, 0.025, "2026-11-29T09:15:00", None, None, "Pressure drop on Pipe 161 affecting East Sector residential distribution."),
            ("INC-2026-003", "net3_valves", "211", "211", "Suspected Burst", "MEDIUM", 38.5, 0.015, "2026-11-29T09:40:00", None, None, "Moderate fissure detected on South feeder line 211.")
        ]
        cur.executemany("""
            INSERT INTO incidents (id, network_id, suspected_pipe_id, actual_pipe_id, status, priority, priority_score, leak_size, detected_at, closed_at, approved_by, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, seed_incidents)

    conn.commit()
    conn.close()


def log_audit(username: str, action: str, entity_type: str, entity_id: str, details: str, user_id: str = "", network_id: str = "net3_valves"):
    """Appends an immutable audit log entry."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO audit_logs (network_id, user_id, username, action, entity_type, entity_id, details, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (network_id, user_id, username, action, entity_type, entity_id, details, datetime.utcnow().isoformat())
    )
    conn.commit()
    conn.close()


def get_audit_logs(limit: int = 100, network_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Retrieves recent audit logs, optionally filtered by network."""
    conn = get_db()
    cur = conn.cursor()
    if network_id:
        cur.execute("SELECT * FROM audit_logs WHERE network_id = ? ORDER BY id DESC LIMIT ?", (network_id, limit))
    else:
        cur.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?", (limit,))
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def get_user_by_username(username: str) -> Optional[Dict[str, Any]]:
    """Fetches user record by username."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM users WHERE username = ?", (username,))
    row = cur.fetchone()
    conn.close()
    return dict(row) if row else None


def get_all_users() -> List[Dict[str, Any]]:
    """Retrieves all users for admin management (omitting password hash)."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT id, username, role, full_name, created_at FROM users ORDER BY id ASC")
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def create_user(username: str, password: str, role: str, full_name: str) -> Dict[str, Any]:
    """Admin creates a new user."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute(
        "INSERT INTO users (username, password_hash, role, full_name, created_at) VALUES (?, ?, ?, ?, ?)",
        (username, hash_password(password), role, full_name, datetime.utcnow().isoformat())
    )
    conn.commit()
    user_id = cur.lastrowid
    conn.close()
    return {"id": user_id, "username": username, "role": role, "full_name": full_name}


def update_user_password(username: str, new_password: str):
    """Admin resets a user password."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("UPDATE users SET password_hash = ? WHERE username = ?", (hash_password(new_password), username))
    conn.commit()
    conn.close()


# --- Network Management Helpers ---

def get_networks() -> List[Dict[str, Any]]:
    """Returns all registered network models."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM networks ORDER BY created_at DESC")
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def get_network(network_id: str) -> Optional[Dict[str, Any]]:
    """Fetches a single network model by ID."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM networks WHERE id = ?", (network_id,))
    row = cur.fetchone()
    conn.close()
    return dict(row) if row else None


def get_active_network() -> Optional[Dict[str, Any]]:
    """Returns the currently active network."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM networks WHERE status = 'ACTIVE' LIMIT 1")
    row = cur.fetchone()
    conn.close()
    if row:
        return dict(row)
    # Fallback to net3_valves if none explicitly marked
    return get_network("net3_valves")


def set_active_network(network_id: str):
    """Sets a network as ACTIVE and marks all others INACTIVE."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("UPDATE networks SET status = 'INACTIVE' WHERE status = 'ACTIVE'")
    cur.execute("UPDATE networks SET status = 'ACTIVE' WHERE id = ?", (network_id,))
    conn.commit()
    conn.close()


def save_network(net_data: Dict[str, Any]):
    """Inserts or replaces a network record."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO networks (
            id, name, area_name, description, filename, file_hash, version,
            flow_units, headloss_formula, num_pipes, num_junctions, num_valves,
            num_tanks, num_reservoirs, num_pumps, total_length_km, total_base_demand_lps,
            status, created_by, created_at
        ) VALUES (
            :id, :name, :area_name, :description, :filename, :file_hash, :version,
            :flow_units, :headloss_formula, :num_pipes, :num_junctions, :num_valves,
            :num_tanks, :num_reservoirs, :num_pumps, :total_length_km, :total_base_demand_lps,
            :status, :created_by, :created_at
        )
    """, net_data)
    conn.commit()
    conn.close()


def update_network(network_id: str, updates: Dict[str, Any]):
    """Updates fields on a network record."""
    conn = get_db()
    cur = conn.cursor()
    set_clauses = [f"{k} = ?" for k in updates.keys()]
    values = list(updates.values()) + [network_id]
    cur.execute(f"UPDATE networks SET {', '.join(set_clauses)} WHERE id = ?", values)
    conn.commit()
    conn.close()


def delete_network(network_id: str):
    """Deletes a network record."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("DELETE FROM networks WHERE id = ?", (network_id,))
    cur.execute("DELETE FROM network_assets WHERE network_id = ?", (network_id,))
    conn.commit()
    conn.close()


# --- Network Asset Helpers (Sensors, Proposed Valves, Facilities, Zones) ---

def save_network_asset(network_id: str, asset_type: str, asset_data: Any, version: int = 1, is_user_confirmed: int = 0):
    """Saves or updates network asset configuration (sensors, valves, facilities, zones)."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO network_assets (
            network_id, version, asset_type, asset_data, is_user_confirmed, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
    """, (network_id, version, asset_type, json.dumps(asset_data), is_user_confirmed, datetime.utcnow().isoformat()))
    conn.commit()
    conn.close()


def get_network_assets(network_id: str, asset_type: Optional[str] = None) -> Any:
    """Retrieves assets for a network. If asset_type is specified, returns parsed asset_data or None."""
    conn = get_db()
    cur = conn.cursor()
    if asset_type:
        cur.execute("SELECT asset_data FROM network_assets WHERE network_id = ? AND asset_type = ? ORDER BY version DESC LIMIT 1", (network_id, asset_type))
        row = cur.fetchone()
        conn.close()
        return json.loads(row["asset_data"]) if row else None
    else:
        cur.execute("SELECT * FROM network_assets WHERE network_id = ?", (network_id,))
        rows = [dict(r) for r in cur.fetchall()]
        conn.close()
        res = {}
        for r in rows:
            res[r["asset_type"]] = json.loads(r["asset_data"])
        return res


# --- Real-Time Event Journal Helpers ---

def log_event(network_id: str, event_type: str, payload: Any, target_roles: Optional[List[str]] = None) -> int:
    """Logs an event in the sequential events journal for replay and returns event ID."""
    conn = get_db()
    cur = conn.cursor()
    target_roles = target_roles or ["*"]
    cur.execute("""
        INSERT INTO events (network_id, event_type, payload, target_roles, timestamp)
        VALUES (?, ?, ?, ?, ?)
    """, (network_id, event_type, json.dumps(payload), json.dumps(target_roles), datetime.utcnow().isoformat()))
    conn.commit()
    event_id = cur.lastrowid
    conn.close()
    return event_id


def get_events(network_id: Optional[str] = None, since_id: int = 0, limit: int = 100) -> List[Dict[str, Any]]:
    """Retrieves events for replay after since_id."""
    conn = get_db()
    cur = conn.cursor()
    if network_id:
        cur.execute("SELECT * FROM events WHERE id > ? AND (network_id = ? OR network_id = 'all') ORDER BY id ASC LIMIT ?", (since_id, network_id, limit))
    else:
        cur.execute("SELECT * FROM events WHERE id > ? ORDER BY id ASC LIMIT ?", (since_id, limit))
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    for r in rows:
        r["payload"] = json.loads(r["payload"])
        r["target_roles"] = json.loads(r["target_roles"])
    return rows


# --- Push Subscriptions & Location Helpers ---

def save_push_subscription(user_id: str, role: str, endpoint: str, p256dh: str, auth: str):
    """Saves a Web Push subscription endpoint."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO push_subscriptions (user_id, role, endpoint, p256dh, auth, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (user_id, role, endpoint, p256dh, auth, datetime.utcnow().isoformat()))
    conn.commit()
    conn.close()


def get_push_subscriptions(role: Optional[str] = None) -> List[Dict[str, Any]]:
    """Retrieves push subscriptions, optionally filtered by role."""
    conn = get_db()
    cur = conn.cursor()
    if role:
        cur.execute("SELECT * FROM push_subscriptions WHERE role = ?", (role,))
    else:
        cur.execute("SELECT * FROM push_subscriptions")
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def delete_push_subscription(endpoint: str):
    """Removes an invalid or expired push subscription."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))
    conn.commit()
    conn.close()


def update_engineer_location(user_id: str, latitude: float, longitude: float, accuracy_m: float):
    """Updates the consented live location of a field engineer."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO engineer_locations (user_id, latitude, longitude, accuracy_m, updated_at)
        VALUES (?, ?, ?, ?, ?)
    """, (user_id, latitude, longitude, accuracy_m, datetime.utcnow().isoformat()))
    conn.commit()
    conn.close()


def get_engineer_locations() -> List[Dict[str, Any]]:
    """Retrieves latest engineer coordinates for control room display."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM engineer_locations ORDER BY updated_at DESC")
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


# --- Citizen Complaints & Public Notices Helpers ---

def create_citizen_complaint(complaint: Dict[str, Any]):
    """Stores a citizen complaint."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT INTO citizen_complaints (id, network_id, citizen_name, phone, ward, issue_type, description, status, attached_incident_id, timestamp)
        VALUES (:id, :network_id, :citizen_name, :phone, :ward, :issue_type, :description, :status, :attached_incident_id, :timestamp)
    """, complaint)
    conn.commit()
    conn.close()


def get_citizen_complaints(network_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Retrieves citizen complaints."""
    conn = get_db()
    cur = conn.cursor()
    if network_id:
        cur.execute("SELECT * FROM citizen_complaints WHERE network_id = ? ORDER BY timestamp DESC", (network_id,))
    else:
        cur.execute("SELECT * FROM citizen_complaints ORDER BY timestamp DESC")
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def update_citizen_complaint(complaint_id: str, updates: Dict[str, Any]):
    """Updates complaint status or attached incident."""
    conn = get_db()
    cur = conn.cursor()
    set_clauses = [f"{k} = ?" for k in updates.keys()]
    values = list(updates.values()) + [complaint_id]
    cur.execute(f"UPDATE citizen_complaints SET {', '.join(set_clauses)} WHERE id = ?", values)
    conn.commit()
    conn.close()


def create_public_notice(notice: Dict[str, Any]):
    """Creates a public outage notice."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO public_notices (id, network_id, incident_id, title, affected_zones, expected_restoration, tanker_note, status, updated_at)
        VALUES (:id, :network_id, :incident_id, :title, :affected_zones, :expected_restoration, :tanker_note, :status, :updated_at)
    """, notice)
    conn.commit()
    conn.close()


def get_public_notices(network_id: Optional[str] = None, active_only: bool = True) -> List[Dict[str, Any]]:
    """Retrieves public notices for the public portal."""
    conn = get_db()
    cur = conn.cursor()
    query = "SELECT * FROM public_notices WHERE 1=1"
    params = []
    if network_id:
        query += " AND network_id = ?"
        params.append(network_id)
    if active_only:
        query += " AND status = 'ACTIVE'"
    query += " ORDER BY updated_at DESC"
    cur.execute(query, params)
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    for r in rows:
        try:
            r["affected_zones"] = json.loads(r["affected_zones"])
        except Exception:
            pass
    return rows


# --- Incident & Work Order Helpers (Network-Aware) ---

def get_incidents(network_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Returns all incidents, optionally filtered by active network, ranked by priority score descending."""
    conn = get_db()
    cur = conn.cursor()
    if network_id:
        cur.execute("SELECT * FROM incidents WHERE network_id = ? ORDER BY priority_score DESC", (network_id,))
    else:
        cur.execute("SELECT * FROM incidents ORDER BY priority_score DESC")
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def get_incident(incident_id: str) -> Optional[Dict[str, Any]]:
    """Fetches a single incident by ID."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,))
    row = cur.fetchone()
    conn.close()
    return dict(row) if row else None


def create_incident(incident_data: Dict[str, Any]):
    """Creates a new incident record."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO incidents (
            id, network_id, suspected_pipe_id, actual_pipe_id, status, priority,
            priority_score, leak_size, detected_at, closed_at, approved_by, notes
        ) VALUES (
            :id, :network_id, :suspected_pipe_id, :actual_pipe_id, :status, :priority,
            :priority_score, :leak_size, :detected_at, :closed_at, :approved_by, :notes
        )
    """, incident_data)
    conn.commit()
    conn.close()


def update_incident(incident_id: str, updates: Dict[str, Any]):
    """Updates fields on an incident."""
    conn = get_db()
    cur = conn.cursor()
    set_clauses = [f"{k} = ?" for k in updates.keys()]
    values = list(updates.values()) + [incident_id]
    cur.execute(f"UPDATE incidents SET {', '.join(set_clauses)} WHERE id = ?", values)
    conn.commit()
    conn.close()


def save_valve_plan(plan: Dict[str, Any]):
    """Saves an evaluated valve plan associated with an incident."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT OR REPLACE INTO valve_plans (
            id, incident_id, plan_type, valves_closed, water_wasted_lps,
            homes_unsupplied, min_pressure_m, isolated_bool, hospital_safe_bool,
            estimated_cost_inr, litres_saved_vs_donothing, is_feasible, why_explanation, created_at
        ) VALUES (
            :id, :incident_id, :plan_type, :valves_closed, :water_wasted_lps,
            :homes_unsupplied, :min_pressure_m, :isolated_bool, :hospital_safe_bool,
            :estimated_cost_inr, :litres_saved_vs_donothing, :is_feasible, :why_explanation, :created_at
        )
    """, plan)
    conn.commit()
    conn.close()


def get_valve_plan_by_incident(incident_id: str) -> Optional[Dict[str, Any]]:
    """Fetches the latest valve plan for an incident."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM valve_plans WHERE incident_id = ? ORDER BY created_at DESC LIMIT 1", (incident_id,))
    row = cur.fetchone()
    conn.close()
    return dict(row) if row else None


def create_workorder(workorder: Dict[str, Any]):
    """Creates a field work order for an assigned engineer."""
    conn = get_db()
    cur = conn.cursor()
    if "network_id" not in workorder:
        workorder["network_id"] = "net3_valves"
    cur.execute("""
        INSERT OR REPLACE INTO workorders (id, network_id, incident_id, assigned_engineer_id, status, engineer_notes, actual_pipe_confirmed, updated_at)
        VALUES (:id, :network_id, :incident_id, :assigned_engineer_id, :status, :engineer_notes, :actual_pipe_confirmed, :updated_at)
    """, workorder)
    conn.commit()
    conn.close()


def get_workorders(assigned_engineer_id: Optional[str] = None, network_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Retrieves work orders."""
    conn = get_db()
    cur = conn.cursor()
    query = "SELECT * FROM workorders WHERE 1=1"
    params = []
    if assigned_engineer_id:
        query += " AND assigned_engineer_id = ?"
        params.append(assigned_engineer_id)
    if network_id:
        query += " AND network_id = ?"
        params.append(network_id)
    query += " ORDER BY updated_at DESC"
    cur.execute(query, params)
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def update_workorder(workorder_id: str, updates: Dict[str, Any]):
    """Updates work order status or notes."""
    conn = get_db()
    cur = conn.cursor()
    set_clauses = [f"{k} = ?" for k in updates.keys()]
    values = list(updates.values()) + [workorder_id]
    cur.execute(f"UPDATE workorders SET {', '.join(set_clauses)} WHERE id = ?", values)
    conn.commit()
    conn.close()


def add_evidence(incident_id: str, evidence_type: str, content_or_path: str, submitted_by: str):
    """Adds field evidence (photo, note, citizen report) to an incident."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("""
        INSERT INTO evidence (incident_id, evidence_type, content_or_path, submitted_by, timestamp)
        VALUES (?, ?, ?, ?, ?)
    """, (incident_id, evidence_type, content_or_path, submitted_by, datetime.utcnow().isoformat()))
    conn.commit()
    conn.close()


def get_evidence(incident_id: str) -> List[Dict[str, Any]]:
    """Retrieves all evidence associated with an incident."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT * FROM evidence WHERE incident_id = ? ORDER BY id ASC", (incident_id,))
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows


def get_settings() -> Dict[str, str]:
    """Retrieves global system configuration settings."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT key, value FROM settings")
    settings = {r["key"]: r["value"] for r in cur.fetchall()}
    conn.close()
    return settings


def get_network_setting(network_id: str, key: str, default: Any = None) -> Any:
    """Retrieves a network-specific setting key."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("SELECT value FROM network_settings WHERE network_id = ? AND key = ?", (network_id, key))
    row = cur.fetchone()
    conn.close()
    if row:
        val = row["value"]
        try:
            return json.loads(val)
        except Exception:
            return val
    return default


def set_network_setting(network_id: str, key: str, value: Any):
    """Sets a network-specific setting key (stored as JSON if dict/list)."""
    conn = get_db()
    cur = conn.cursor()
    val_str = json.dumps(value) if isinstance(value, (dict, list, bool)) else str(value)
    cur.execute("INSERT OR REPLACE INTO network_settings (network_id, key, value) VALUES (?, ?, ?)", (network_id, key, val_str))
    conn.commit()
    conn.close()


def update_setting(key: str, value: str):
    """Updates a global setting key."""
    conn = get_db()
    cur = conn.cursor()
    cur.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (key, str(value)))
    conn.commit()
    conn.close()


def insert_sensor_readings_batch(readings: List[Dict[str, Any]], network_id: str = "net3_valves"):
    """Bulk inserts sensor readings from live stream or CSV upload."""
    conn = get_db()
    cur = conn.cursor()
    for r in readings:
        if "network_id" not in r:
            r["network_id"] = network_id
    cur.executemany("""
        INSERT INTO sensor_readings (network_id, timestamp, node_id, metric, value, is_anomaly, source)
        VALUES (:network_id, :timestamp, :node_id, :metric, :value, :is_anomaly, :source)
    """, readings)
    conn.commit()
    conn.close()


def get_sensor_readings(node_id: Optional[str] = None, network_id: Optional[str] = None, limit: int = 100) -> List[Dict[str, Any]]:
    """Retrieves recent sensor records."""
    conn = get_db()
    cur = conn.cursor()
    query = "SELECT * FROM sensor_readings WHERE 1=1"
    params = []
    if network_id:
        query += " AND network_id = ?"
        params.append(network_id)
    if node_id:
        query += " AND node_id = ?"
        params.append(node_id)
    query += " ORDER BY id DESC LIMIT ?"
    params.append(limit)
    cur.execute(query, params)
    rows = [dict(r) for r in cur.fetchall()]
    conn.close()
    return rows
