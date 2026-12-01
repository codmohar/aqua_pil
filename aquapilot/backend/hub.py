# AquaPilot Real-Time WebSocket Hub & Push Notification Engine
# Manages authenticated WebSocket client connections, role-based event dispatch, and replay.
# Dispatches asynchronous Web Push notifications and syncs digital twin updates across devices.
# Does NOT execute hydraulic solvers or compute pressure physics (delegates to engine.py).
# Does NOT broadcast privileged operator/admin control actions to unauthenticated public viewers.

import os
import json
import asyncio
import logging
from datetime import datetime
from typing import Dict, Any, List, Optional
from fastapi import WebSocket, WebSocketDisconnect

import jwt
from pywebpush import webpush, WebPushException
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization
import base64

from . import store

logger = logging.getLogger("aquapilot.hub")

SECRET_KEY = "aquapilot-national-hackathon-secure-key"
ALGORITHM = "HS256"


def get_or_create_vapid_keys() -> Dict[str, str]:
    """Retrieves or automatically generates persistent VAPID EC P-256 keys in settings."""
    settings = store.get_settings()
    priv_pem = settings.get("vapid_private_pem")
    pub_b64 = settings.get("vapid_public_b64")
    email = settings.get("vapid_claim_email", "admin@aquapilot.gov.in")

    if not priv_pem or not pub_b64:
        priv = ec.generate_private_key(ec.SECP256R1())
        priv_pem = priv.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption()
        ).decode("utf-8")

        pub = priv.public_key()
        pub_bytes = pub.public_bytes(
            encoding=serialization.Encoding.X962,
            format=serialization.PublicFormat.UncompressedPoint
        )
        pub_b64 = base64.urlsafe_b64encode(pub_bytes).decode("utf-8").rstrip("=")

        conn = store.get_db()
        cur = conn.cursor()
        cur.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('vapid_private_pem', ?)", (priv_pem,))
        cur.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('vapid_public_b64', ?)", (pub_b64,))
        cur.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('vapid_claim_email', ?)", (email,))
        conn.commit()
        conn.close()

    return {
        "private_pem": priv_pem,
        "public_b64": pub_b64,
        "email": email
    }


class RealTimeHub:
    """
    Central WebSocket Connection Manager for AquaPilot.
    Supports authenticated live streaming, role-filtered broadcasts,
    reconnect replay from SQLite events journal, and push notification dispatch.
    """
    def __init__(self):
        # Maps active WebSocket instance -> connection metadata dict
        self.active_connections: Dict[WebSocket, Dict[str, Any]] = {}

    async def connect(
        self,
        websocket: WebSocket,
        token: Optional[str] = None,
        network_id: Optional[str] = None,
        last_event_id: int = 0
    ) -> Dict[str, Any]:
        """Authenticates client, registers socket, and delivers missed replay events."""
        await websocket.accept()

        user_info = {"username": "anonymous", "role": "Public", "name": "Public Visitor"}
        if token:
            try:
                clean_tok = token.replace("Bearer ", "")
                payload = jwt.decode(clean_tok, SECRET_KEY, algorithms=[ALGORITHM])
                user_info = {
                    "username": payload.get("sub", "anonymous"),
                    "role": payload.get("role", "Public"),
                    "name": payload.get("name", "Staff Member")
                }
            except Exception:
                user_info = {"username": "anonymous", "role": "Public", "name": "Public Visitor"}

        active_net = network_id or "net3_valves"
        meta = {
            "username": user_info["username"],
            "role": user_info["role"],
            "name": user_info["name"],
            "network_id": active_net,
            "connected_at": datetime.utcnow().isoformat()
        }
        self.active_connections[websocket] = meta

        # 1. Send initial connection confirmation
        await websocket.send_json({
            "type": "connection_established",
            "user": meta,
            "server_time": datetime.utcnow().isoformat(),
            "message": f"Connected to AquaPilot Real-Time Hub as {meta['role']} ({meta['username']})"
        })

        # 2. Replay events missed during disconnection if last_event_id is specified
        if last_event_id > 0:
            from . import reports as _reports
            grievance_on = _reports.is_grievance_mode_enabled()
            missed = store.get_events(network_id=active_net, since_id=last_event_id, limit=50)
            role = meta["role"]
            uname = meta["username"]
            for ev in missed:
                target_roles = ev.get("target_roles", ["*"])
                payload_raw = ev.get("payload")
                owner = payload_raw.get("_target_owner") if isinstance(payload_raw, dict) else None
                if grievance_on and role == "Viewer":
                    if ev.get("event_type") not in ("report_updated", "report_resolved") or owner != uname:
                        continue
                if role == "Admin" or "*" in target_roles or "all" in target_roles or role in target_roles:
                    safe_payload = (
                        {k: v for k, v in payload_raw.items() if k != "_target_owner"}
                        if isinstance(payload_raw, dict)
                        else payload_raw
                    )
                    ev_msg = {
                        "event_id": ev["id"],
                        "network_id": ev["network_id"],
                        "type": ev["event_type"],
                        "payload": safe_payload,
                        "timestamp": ev["timestamp"],
                        "is_replay": True
                    }
                    await websocket.send_json(ev_msg)

        return meta

    def disconnect(self, websocket: WebSocket):
        """Removes a disconnected WebSocket client."""
        if websocket in self.active_connections:
            del self.active_connections[websocket]

    def update_connection_network(self, websocket: WebSocket, new_network_id: str):
        """Updates the active network context for a connected screen without re-authenticating."""
        if websocket in self.active_connections:
            self.active_connections[websocket]["network_id"] = new_network_id

    async def broadcast(
        self,
        network_id: str,
        event_type: str,
        payload: Any,
        target_roles: Optional[List[str]] = None,
        source_user: Optional[str] = None
    ) -> int:
        """
        Persists event in SQLite sequential journal and broadcasts to authorized connected clients.
        Prevents leaking operator or admin actions to unprivileged roles.
        """
        # 1. Log event to database for replay and audit
        event_id = store.log_event(network_id, event_type, payload, target_roles)

        event_msg = {
            "event_id": event_id,
            "network_id": network_id,
            "type": event_type,
            "payload": payload,
            "timestamp": datetime.utcnow().isoformat(),
            "source_user": source_user or "system",
            "is_replay": False
        }

        # 2. Transmit to active matching connections
        from . import reports as _reports
        grievance_on = _reports.is_grievance_mode_enabled()
        owner = payload.get("_target_owner") if isinstance(payload, dict) else None
        if isinstance(payload, dict) and "_target_owner" in payload:
            event_msg = dict(event_msg)
            event_msg["payload"] = {k: v for k, v in payload.items() if k != "_target_owner"}

        dead_sockets = []
        for ws, client_meta in list(self.active_connections.items()):
            # Filter by network (allow 'all' to pass to everyone)
            if network_id != "all" and client_meta.get("network_id") != "all":
                if client_meta.get("network_id") != network_id:
                    continue

            # Role-based visibility filtering
            client_role = client_meta.get("role", "Public")
            if grievance_on and client_role == "Viewer":
                is_authorized = (
                    event_type in ("report_updated", "report_resolved")
                    and owner == client_meta.get("username")
                )
            else:
                is_authorized = (
                    client_role == "Admin" or
                    not target_roles or
                    "*" in target_roles or
                    "all" in target_roles or
                    client_role in target_roles
                )

            if not is_authorized:
                continue

            try:
                await ws.send_json(event_msg)
            except Exception:
                dead_sockets.append(ws)

        for ws in dead_sockets:
            self.disconnect(ws)

        # 3. Trigger asynchronous Web Push for high-priority alerts
        if event_type in ["suspected_burst", "burst_started", "job_assigned", "critical_alert"]:
            push_roles = ["Engineer", "Operator"]
            if target_roles:
                push_roles = [r for r in push_roles if r in target_roles or "*" in target_roles]
            if push_roles:
                asyncio.create_task(self.dispatch_web_push(
                    roles=push_roles,
                    event_type=event_type,
                    payload=payload,
                    network_id=network_id
                ))

        return event_id

    async def dispatch_web_push(
        self,
        roles: List[str],
        event_type: str,
        payload: Any,
        network_id: str
    ):
        """Asynchronously dispatches Web Push notifications to field engineers and operators."""
        vapid_info = get_or_create_vapid_keys()

        title = "AquaPilot Water Alert"
        body = f"Event: {event_type} on network {network_id}"

        if event_type == "job_assigned":
            wo_id = payload.get("workorder_id", "WO-NEW")
            pipe_id = payload.get("pipe_id", "Unknown")
            prio = payload.get("priority", "HIGH")
            title = f"🚨 New Work Order Assigned: {wo_id}"
            body = f"Priority {prio} emergency on Pipe {pipe_id}. Open app to accept."
        elif event_type in ["suspected_burst", "burst_started"]:
            inc_id = payload.get("incident_id", "INC-ALERT")
            pipe_id = payload.get("pipe_id") or payload.get("pipes", ["Unknown"])[0]
            drop = payload.get("max_drop", 5.0)
            title = f"⚠️ Pressure Drop Alert: {inc_id}"
            body = f"Suspected rupture near Pipe {pipe_id} (-{drop:.1f}m drop). Isolation recommended."

        push_data = {
            "title": title,
            "body": body,
            "icon": "/static/icon-192.png",
            "badge": "/static/badge-72.png",
            "data": {
                "url": "/engineer",
                "event_type": event_type,
                "network_id": network_id,
                "payload": payload
            }
        }
        push_json = json.dumps(push_data)

        # Retrieve subscribers
        for r in roles:
            subs = store.get_push_subscriptions(role=r)
            for s in subs:
                sub_info = {
                    "endpoint": s["endpoint"],
                    "keys": {
                        "p256dh": s["p256dh"],
                        "auth": s["auth"]
                    }
                }
                try:
                    await asyncio.to_thread(
                        webpush,
                        subscription_info=sub_info,
                        data=push_json,
                        vapid_private_key=vapid_info["private_pem"],
                        vapid_claims={"sub": f"mailto:{vapid_info['email']}"},
                        timeout=1.5
                    )
                except WebPushException as ex:
                    # If endpoint is expired or unregistered (HTTP 410 / 404), purge from db
                    if ex.response and ex.response.status_code in [404, 410]:
                        store.delete_push_subscription(s["endpoint"])
                except Exception as e:
                    logger.debug(f"Push delivery failed to {s['endpoint'][:25]}: {e}")


# Singleton hub instance
hub = RealTimeHub()


def broadcast_sync(
    network_id: str,
    event_type: str,
    payload: Any,
    target_roles: Optional[List[str]] = None,
    source_user: Optional[str] = None
) -> int:
    """Synchronous helper that logs event to SQLite and broadcasts to active WebSockets."""
    event_id = store.log_event(network_id, event_type, payload, target_roles)
    if not hub.active_connections:
        return event_id
    try:
        loop = asyncio.get_event_loop()
        if loop.is_running():
            asyncio.create_task(hub.broadcast(network_id, event_type, payload, target_roles, source_user))
        else:
            loop.run_until_complete(hub.broadcast(network_id, event_type, payload, target_roles, source_user))
    except Exception:
        pass
    return event_id

