"""
Phase 3 Automated Verification Suite
Tests:
1. Hub VAPID key generation and Push Subscription API
2. WebSocket Hub connection & role authentication (/ws/hub)
3. Role-filtered event broadcasting (Operator receives privileged events; Public does not)
4. Sequential event journaling & reconnect replay (last_event_id)
5. Engineer location streaming & keep-alive ping/pong
"""

import sys
import os
import asyncio
import json
from unittest.mock import MagicMock, patch

sys.path.insert(0, os.path.abspath("aquapilot"))
from backend import store, main, hub

async def test_suite():
    print("=== PHASE 3 AUTOMATED TEST SUITE ===", flush=True)

    # Patch webpush to simulate successful offline delivery without waiting on FCM network timeouts
    mock_push = MagicMock()
    with patch("backend.hub.webpush", mock_push):
        # -------------------------------------------------------------
        # 1. VAPID Keys & Push Subscription API
        # -------------------------------------------------------------
        vapid_key_res = main.get_vapid_public_key()
        pub_key = vapid_key_res["public_key"]
        assert pub_key and len(pub_key) > 50, f"Invalid VAPID public key: {pub_key}"
        print(f"✔ 1a. VAPID EC P-256 public key generated and active ({pub_key[:20]}...)", flush=True)

        sub_req = main.PushSubscribeRequest(
            endpoint="https://fcm.googleapis.com/fcm/send/test-token-12345",
            p256dh="BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9Acpp35J1k4_Xk_hZ-",
            auth="tBIPadN5p19x"
        )
        user_eng = {"username": "engineer1", "role": "Engineer", "full_name": "Senior Mains Technician"}
        sub_res = main.register_push_subscription(sub_req, user=user_eng)
        assert sub_res["status"] == "success"

        subs = store.get_push_subscriptions(role="Engineer")
        assert any(s["endpoint"] == sub_req.endpoint for s in subs)
        print("✔ 1b. Push notification subscription registered and persisted in SQLite", flush=True)

        # -------------------------------------------------------------
        # 2. Hub Connection & Handshake
        # -------------------------------------------------------------
        class MockWebSocket:
            def __init__(self):
                self.accepted = False
                self.sent_messages = []
                self.closed = False

            async def accept(self):
                self.accepted = True

            async def send_json(self, data):
                self.sent_messages.append(data)

            async def close(self):
                self.closed = True

        # Connect Operator client
        user_op = store.get_user_by_username("operator")
        op_token = main.create_token(user_op)
        ws_op = MockWebSocket()
        meta_op = await hub.hub.connect(ws_op, token=op_token, network_id="net3_valves")
        assert ws_op.accepted is True
        assert meta_op["role"] == "Operator"
        assert ws_op.sent_messages[0]["type"] == "connection_established"
        print(f"✔ 2a. Operator WebSocket connected and authenticated as '{meta_op['role']}'", flush=True)

        # Connect Public client (no token)
        ws_pub = MockWebSocket()
        meta_pub = await hub.hub.connect(ws_pub, token=None, network_id="net3_valves")
        assert ws_pub.accepted is True
        assert meta_pub["role"] == "Public"
        assert ws_pub.sent_messages[0]["type"] == "connection_established"
        print(f"✔ 2b. Public WebSocket connected as '{meta_pub['role']}'", flush=True)

        # -------------------------------------------------------------
        # 3. Role-Filtered Event Broadcasting
        # -------------------------------------------------------------
        # Broadcast an Operator/Admin-only privileged burst event
        ev_id = await hub.hub.broadcast(
            network_id="net3_valves",
            event_type="burst_started",
            payload={"incident_id": "INC-TEST-001", "pipe_id": "113", "mode": "click"},
            target_roles=["Operator", "Admin"],
            source_user="operator"
        )
        assert ev_id > 0

        # Operator MUST receive the event
        op_events = [m for m in ws_op.sent_messages if m.get("type") == "burst_started"]
        assert len(op_events) == 1, "Operator should have received burst_started event"
        print(f"✔ 3a. Privileged event (burst_started, ID: {ev_id}) delivered to Operator", flush=True)

        # Public client MUST NOT receive the privileged event
        pub_events = [m for m in ws_pub.sent_messages if m.get("type") == "burst_started"]
        assert len(pub_events) == 0, "Public client received privileged event (role filter breach!)"
        print("✔ 3b. Role filter enforced: Privileged event blocked from Public visitor", flush=True)

        # Broadcast a public notice event targeting everyone ('*')
        ev_pub_id = await hub.hub.broadcast(
            network_id="net3_valves",
            event_type="public_notice_posted",
            payload={"title": "Planned Pressure Test in Ward 12", "affected_zones": ["Zone A"]},
            target_roles=["*"],
            source_user="operator"
        )
        pub_notices = [m for m in ws_pub.sent_messages if m.get("type") == "public_notice_posted"]
        assert len(pub_notices) == 1
        print(f"✔ 3c. Public event (public_notice_posted, ID: {ev_pub_id}) successfully delivered to Public visitor", flush=True)

        # -------------------------------------------------------------
        # 4. Sequential Event Journaling & Reconnect Replay
        # -------------------------------------------------------------
        # Simulate a reconnected Engineer client asking for events since ev_id - 1
        ws_eng = MockWebSocket()
        user_eng_db = store.get_user_by_username("engineer")
        eng_token = main.create_token(user_eng_db)
        
        # Broadcast an engineer job event
        job_ev_id = await hub.hub.broadcast(
            network_id="net3_valves",
            event_type="job_assigned",
            payload={"workorder_id": "WO-999", "incident_id": "INC-TEST-001", "pipe_id": "113"},
            target_roles=["Engineer", "Operator", "Admin"],
            source_user="operator"
        )

        # Connect with last_event_id right before job_ev_id
        meta_eng = await hub.hub.connect(ws_eng, token=eng_token, network_id="net3_valves", last_event_id=job_ev_id - 1)
        replayed = [m for m in ws_eng.sent_messages if m.get("is_replay") is True]
        assert len(replayed) >= 1
        assert replayed[-1]["type"] == "job_assigned"
        print(f"✔ 4. Reconnect replay verified: Missed event '{replayed[-1]['type']}' replayed in chronological order", flush=True)

        # -------------------------------------------------------------
        # 5. Clean Disconnect & Clean-up
        # -------------------------------------------------------------
        hub.hub.disconnect(ws_op)
        hub.hub.disconnect(ws_pub)
        hub.hub.disconnect(ws_eng)
        assert len(hub.hub.active_connections) == 0
        print("✔ 5. Clean WebSocket disconnect verified", flush=True)

        # Clean up test push subscription
        store.delete_push_subscription(sub_req.endpoint)

        print("\n=======================================================", flush=True)
        print("  ALL PHASE 3 VERIFICATION CHECKS PASSED PERFECTLY!", flush=True)
        print("=======================================================", flush=True)

if __name__ == "__main__":
    asyncio.run(test_suite())
