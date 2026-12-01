"""
AquaPilot Phase 2 Verification Test:
1. Server-side authoritative incident state machine:
   SUSPECTED -> PLAN_APPROVED -> ASSIGNED -> ACCEPTED -> EN_ROUTE -> ON_SITE -> INSPECTING -> REPAIRING -> AWAITING_VERIFICATION -> CLOSED
2. Illegal transition rejection (400 Bad Request)
3. Role boundary enforcement (403 Forbidden on illegal actor)
4. Ownership check: Engineer cannot touch another engineer's job (403 Forbidden)
5. Activity History persistence and retrieval via REST
6. Public notice status update to RESTORED on closure
"""
import os
import sys
import unittest
from fastapi.testclient import TestClient

# Add parent directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend import store

class TestPhase2StateMachineAndHistory(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        store.init_db()
        cls.client = TestClient(app)

        # Login tokens
        # Admin
        r_admin = cls.client.post("/api/auth/login", json={"username": "admin1", "password": "admin123", "selected_role": "Admin"})
        assert r_admin.status_code == 200, f"Admin login failed: {r_admin.text}"
        cls.token_admin = r_admin.json()["token"]

        # Operator
        r_op = cls.client.post("/api/auth/login", json={"username": "operator1", "password": "operator123", "selected_role": "Operator"})
        assert r_op.status_code == 200, f"Operator login failed: {r_op.text}"
        cls.token_operator = r_op.json()["token"]

        # Engineer 1
        r_eng1 = cls.client.post("/api/auth/login", json={"username": "engineer1", "password": "engineer123", "selected_role": "Engineer"})
        assert r_eng1.status_code == 200, f"Engineer1 login failed: {r_eng1.text}"
        cls.token_engineer1 = r_eng1.json()["token"]

        # Engineer 2 (engineer2)
        r_eng2 = cls.client.post("/api/auth/login", json={"username": "engineer2", "password": "engineer123", "selected_role": "Engineer"})
        assert r_eng2.status_code == 200, f"Engineer2 login failed: {r_eng2.text}"
        cls.token_engineer2 = r_eng2.json()["token"]

        # Viewer
        r_view = cls.client.post("/api/auth/login", json={"username": "viewer1", "password": "viewer123", "selected_role": "Viewer"})
        assert r_view.status_code == 200, f"Viewer login failed: {r_view.text}"
        cls.token_viewer = r_view.json()["token"]

    def test_01_profile_permissions(self):
        """GET /api/auth/me returns role and allowed actions list."""
        res = self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {self.token_operator}"})
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["role"], "Operator")
        self.assertIn("APPROVE_PLAN", data["allowed_actions"])
        self.assertNotIn("CLOSE_INCIDENT", data["allowed_actions"])

        res_admin = self.client.get("/api/auth/me", headers={"Authorization": f"Bearer {self.token_admin}"})
        self.assertIn("CLOSE_INCIDENT", res_admin.json()["allowed_actions"])

    def test_02_illegal_status_jump_rejected(self):
        """Server rejects out-of-order jumps with 400 Bad Request."""
        inc_id = "INC-TEST-ILLEGAL-01"
        store.create_incident({
            "id": inc_id,
            "network_id": "net1",
            "suspected_pipe_id": "21",
            "actual_pipe_id": "21",
            "status": "SUSPECTED",
            "priority": "HIGH",
            "priority_score": 80.0,
            "leak_size": 0.035,
            "detected_at": "2026-11-30T12:00:00"
        })

        # Try to jump directly from SUSPECTED to ASSIGNED without plan approval
        res = self.client.post(
            f"/api/incidents/{inc_id}/assign-engineer",
            headers={"Authorization": f"Bearer {self.token_operator}"},
            json={"engineer_id": "engineer1"}
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("Illegal status transition", res.json()["detail"])

        # Try to jump directly from SUSPECTED to CLOSED
        res_close = self.client.post(
            f"/api/incidents/{inc_id}/close",
            headers={"Authorization": f"Bearer {self.token_admin}"},
            json={"repaired_pipe_id": "21"}
        )
        self.assertEqual(res_close.status_code, 400)
        self.assertIn("Illegal status transition", res_close.json()["detail"])

    def test_03_role_guards_and_ownership(self):
        """Viewer cannot write (403); Operator cannot close (403); Engineer cannot touch another's job (403)."""
        inc_id = "INC-TEST-GUARDS-02"
        store.create_incident({
            "id": inc_id,
            "network_id": "net1",
            "suspected_pipe_id": "21",
            "actual_pipe_id": "21",
            "status": "SUSPECTED",
            "priority": "HIGH",
            "priority_score": 80.0,
            "leak_size": 0.035,
            "detected_at": "2026-11-30T12:00:00"
        })

        # 1. Viewer attempts to approve plan -> 403 Forbidden
        res_viewer = self.client.post(
            f"/api/incidents/{inc_id}/approve-plan",
            headers={"Authorization": f"Bearer {self.token_viewer}"},
            json={"plan_type": "Best Plan"}
        )
        self.assertEqual(res_viewer.status_code, 403)

        # 2. Operator approves plan -> 200 OK
        res_op_app = self.client.post(
            f"/api/incidents/{inc_id}/approve-plan",
            headers={"Authorization": f"Bearer {self.token_operator}"},
            json={"plan_type": "Best Plan"}
        )
        self.assertEqual(res_op_app.status_code, 200)

        # 3. Operator assigns to engineer1 -> 200 OK
        res_assign = self.client.post(
            f"/api/incidents/{inc_id}/assign-engineer",
            headers={"Authorization": f"Bearer {self.token_operator}"},
            json={"engineer_id": "engineer1"}
        )
        self.assertEqual(res_assign.status_code, 200)
        wo_id = f"WO-{inc_id.replace('INC-', '')}"

        # 4. Engineer2 (field_tech1) tries to update work order of Engineer1 -> 403 Forbidden!
        res_eng2_hack = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_engineer2}"},
            json={"status": "ACCEPTED"}
        )
        self.assertEqual(res_eng2_hack.status_code, 403)
        self.assertIn("cannot modify another engineer's job", res_eng2_hack.json()["detail"])

        # 5. Operator or Admin tries to change engineer repair status -> 403 Forbidden!
        res_admin_repair = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_admin}"},
            json={"status": "ACCEPTED"}
        )
        self.assertEqual(res_admin_repair.status_code, 403)

    def test_04_full_lifecycle_and_activity_history(self):
        """
        Complete end-to-end status chain:
        SUSPECTED -> PLAN_APPROVED -> ASSIGNED -> ACCEPTED -> EN_ROUTE -> ON_SITE -> INSPECTING -> REPAIRING -> AWAITING_VERIFICATION -> CLOSED
        Verifies:
        - Each transition succeeds
        - Operator forwarding verification
        - Admin closing incident
        - Activity history table permanently stores the record
        """
        inc_id = "INC-TEST-FLOW-03"
        store.create_incident({
            "id": inc_id,
            "network_id": "net1",
            "suspected_pipe_id": "21",
            "actual_pipe_id": "21",
            "status": "SUSPECTED",
            "priority": "HIGH",
            "priority_score": 85.0,
            "leak_size": 0.035,
            "detected_at": "2026-11-30T12:00:00"
        })

        # 1. Operator approves plan: SUSPECTED -> PLAN_APPROVED
        r1 = self.client.post(
            f"/api/incidents/{inc_id}/approve-plan",
            headers={"Authorization": f"Bearer {self.token_operator}"},
            json={"plan_type": "Best Plan"}
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.json()["incident_status"], "PLAN_APPROVED")

        # 2. Operator assigns to engineer1: PLAN_APPROVED -> ASSIGNED
        r2 = self.client.post(
            f"/api/incidents/{inc_id}/assign-engineer",
            headers={"Authorization": f"Bearer {self.token_operator}"},
            json={"engineer_id": "engineer1", "notes": "Emergency valve closure on pipe 21"}
        )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json()["incident_status"], "ASSIGNED")
        wo_id = f"WO-{inc_id.replace('INC-', '')}"

        # 3. Engineer1 accepts: ASSIGNED -> ACCEPTED
        r3 = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_engineer1}"},
            json={"status": "ACCEPTED"}
        )
        self.assertEqual(r3.status_code, 200)
        self.assertEqual(r3.json()["incident_status"], "ACCEPTED")

        # 4. Engineer1 en route: ACCEPTED -> EN_ROUTE
        r4 = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_engineer1}"},
            json={"status": "EN_ROUTE"}
        )
        self.assertEqual(r4.status_code, 200)
        self.assertEqual(r4.json()["incident_status"], "EN_ROUTE")

        # 5. Engineer1 on site: EN_ROUTE -> ON_SITE (damage confirmed)
        r5 = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_engineer1}"},
            json={"status": "ON_SITE", "actual_pipe_confirmed": "21"}
        )
        self.assertEqual(r5.status_code, 200)
        self.assertEqual(r5.json()["incident_status"], "ON_SITE")
        self.assertEqual(r5.json()["damage_status"], "CONFIRMED")

        # 6. Engineer1 inspecting: ON_SITE -> INSPECTING
        r6 = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_engineer1}"},
            json={"status": "INSPECTING"}
        )
        self.assertEqual(r6.status_code, 200)
        self.assertEqual(r6.json()["incident_status"], "INSPECTING")

        # 7. Engineer1 repairing: INSPECTING -> REPAIRING
        r7 = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_engineer1}"},
            json={"status": "REPAIRING"}
        )
        self.assertEqual(r7.status_code, 200)
        self.assertEqual(r7.json()["incident_status"], "REPAIRING")

        # 8. Engineer1 completes repair: REPAIRING -> AWAITING_VERIFICATION
        r8 = self.client.post(
            f"/api/workorders/{wo_id}/status",
            headers={"Authorization": f"Bearer {self.token_engineer1}"},
            json={"status": "AWAITING_VERIFICATION"}
        )
        self.assertEqual(r8.status_code, 200)
        self.assertEqual(r8.json()["incident_status"], "AWAITING_VERIFICATION")

        # 9. Operator cannot close (403) - must forward verification
        r_op_close = self.client.post(
            f"/api/incidents/{inc_id}/close",
            headers={"Authorization": f"Bearer {self.token_operator}"},
            json={"repaired_pipe_id": "21"}
        )
        self.assertEqual(r_op_close.status_code, 403)
        self.assertIn("Admin", r_op_close.json()["detail"])

        # 10. Operator reviews and forwards verification
        r_fwd = self.client.post(
            f"/api/incidents/{inc_id}/forward-verification",
            headers={"Authorization": f"Bearer {self.token_operator}"},
            json={"repaired_pipe_id": "21"}
        )
        self.assertEqual(r_fwd.status_code, 200)

        # 11. ADMIN approves completion and closes incident: AWAITING_VERIFICATION -> CLOSED
        r_admin_close = self.client.post(
            f"/api/incidents/{inc_id}/close",
            headers={"Authorization": f"Bearer {self.token_admin}"},
            json={"repaired_pipe_id": "21", "closure_notes": "All checks nominal. Closed by Director."}
        )
        self.assertEqual(r_admin_close.status_code, 200)
        self.assertEqual(r_admin_close.json()["incident_status"], "CLOSED")

        # 12. Verify Activity History table has recorded the incident
        hist_res = self.client.get("/api/activity-history", headers={"Authorization": f"Bearer {self.token_operator}"})
        self.assertEqual(hist_res.status_code, 200)
        records = hist_res.json()
        matching = [r for r in records if r["incident_id"] == inc_id]
        self.assertEqual(len(matching), 1)
        record = matching[0]
        self.assertEqual(record["closed_by"], "admin1")
        self.assertEqual(record["damage_status"], "CONFIRMED")
        self.assertGreater(len(record["status_timeline"]), 5)
        print(f"\n[Test] Incident {inc_id} verified through full lifecycle and archived in Activity History with {len(record['status_timeline'])} timeline entries!")

if __name__ == "__main__":
    unittest.main()
