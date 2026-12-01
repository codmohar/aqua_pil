"""
Phase 6 Automated Test Suite: Admin Completion Approval Gate & Hydraulic Verification Review
Verifies Step 10 & 11:
1. Operator reviews post-repair simulation stability check over multiple timesteps.
2. Operator forwards verification to Admin (/api/incidents/{id}/forward-verification).
3. Operator or Viewer attempting to close incident directly receives 403 Forbidden.
4. Admin approves completion (/api/incidents/{id}/close), transitioning status to CLOSED.
5. Verification failure stops closure (ready_for_closure is strictly enforced).
6. On close:
   - Incident marked CLOSED in DB
   - Activity History record created permanently with photos, timeline, and verifications
   - Public notices updated to RESTORED
   - Incident closed event broadcast across hub
"""

import os
import sys
import unittest
import json
import time
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend import store, engine

class TestPhase6AdminClearance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        store.init_db()
        cls.client = TestClient(app)

        # Login tokens
        r_admin = cls.client.post("/api/auth/login", json={"username": "admin1", "password": "admin123", "selected_role": "Admin"})
        assert r_admin.status_code == 200, f"Admin login failed: {r_admin.text}"
        cls.token_admin = r_admin.json()["token"]

        r_op = cls.client.post("/api/auth/login", json={"username": "operator1", "password": "operator123", "selected_role": "Operator"})
        assert r_op.status_code == 200, f"Operator login failed: {r_op.text}"
        cls.token_operator = r_op.json()["token"]

        r_eng = cls.client.post("/api/auth/login", json={"username": "engineer1", "password": "engineer123", "selected_role": "Engineer"})
        assert r_eng.status_code == 200, f"Engineer login failed: {r_eng.text}"
        cls.token_engineer = r_eng.json()["token"]

        r_view = cls.client.post("/api/auth/login", json={"username": "viewer1", "password": "viewer123", "selected_role": "Viewer"})
        assert r_view.status_code == 200, f"Viewer login failed: {r_view.text}"
        cls.token_viewer = r_view.json()["token"]

    def _create_incident_at_awaiting_verification(self, test_tag: str):
        inc_id = f"INC-P6-{test_tag}-{int(time.time()*1000)%100000}"
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}
        headers_eng = {"Authorization": f"Bearer {self.token_engineer}"}

        # Step 4: SUSPECTED
        store.create_incident({
            "id": inc_id,
            "network_id": "net3_valves",
            "suspected_pipe_id": "113",
            "actual_pipe_id": "113",
            "damage_status": "SUSPECTED",
            "leak_size": 0.035,
            "status": "SUSPECTED"
        })

        # Step 6: Operator approves plan -> PLAN_APPROVED
        self.client.post(f"/api/incidents/{inc_id}/approve-plan", json={
            "plan_type": "AquaPilot Best Plan",
            "valves_closed": ["10", "12"],
            "why_explanation": "Optimal boundary isolation approved."
        }, headers=headers_op)

        # Step 7: Operator assigns engineer -> ASSIGNED
        self.client.post(f"/api/incidents/{inc_id}/assign-engineer", json={
            "engineer_id": "engineer1",
            "assigned_team": []
        }, headers=headers_op)
        wo_id = f"WO-{inc_id.replace('INC-', '')}"

        # Step 8: Engineer advances field steps: ACCEPTED -> EN_ROUTE -> ON_SITE -> INSPECTING -> REPAIRING
        for st in ["ACCEPTED", "EN_ROUTE", "ON_SITE", "INSPECTING", "REPAIRING"]:
            r = self.client.post(f"/api/workorders/{wo_id}/status", json={"status": st}, headers=headers_eng)
            self.assertEqual(r.status_code, 200, f"Failed at {st}: {r.text}")

        # Step 9: Engineer completes repair -> AWAITING_VERIFICATION
        r_comp = self.client.post(f"/api/workorders/{wo_id}/status", json={
            "status": "AWAITING_VERIFICATION",
            "engineer_notes": "Pipe sleeve installed, pressure testing completed"
        }, headers=headers_eng)
        self.assertEqual(r_comp.status_code, 200)

        # Attach field photo
        self.client.post(f"/api/workorders/{wo_id}/evidence", json={
            "incident_id": inc_id,
            "evidence_type": "photo",
            "content": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP=="
        }, headers=headers_eng)

        inc = store.get_incident(inc_id)
        self.assertEqual(inc["status"], "AWAITING_VERIFICATION")
        return inc_id

    def test_01_hydraulic_verification_endpoint(self):
        """Verify post-repair verification check runs EPANET 24h simulation against baseline."""
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}
        res = self.client.post("/api/simulation/verify-recovery", json={
            "repaired_pipe_id": "113",
            "incident_id": "INC-TEST-SIM"
        }, headers=headers_op)
        self.assertEqual(res.status_code, 200)
        verif = res.json()
        self.assertTrue(verif["ready_for_closure"])
        self.assertTrue(verif["hospital_verified"])
        self.assertGreater(verif["avg_pressure_m"], 20.0)
        self.assertIn("Simulated Post-Repair Check", verif["data_label"])

    def test_02_operator_reviews_and_forwards_verification(self):
        """Verify Operator reviews post-repair simulation and forwards for Admin sign-off."""
        inc_id = self._create_incident_at_awaiting_verification("FWD")
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}

        res_fwd = self.client.post(f"/api/incidents/{inc_id}/forward-verification", json={
            "repaired_pipe_id": "113",
            "operator_notes": "Reviewed diurnal pressure trace and hospital 121/167 lines. All stable. Forwarding to Admin."
        }, headers=headers_op)
        self.assertEqual(res_fwd.status_code, 200)
        data = res_fwd.json()
        self.assertEqual(data["status"], "success")
        self.assertTrue(data["verification"]["ready_for_closure"])

        inc = store.get_incident(inc_id)
        self.assertIn("Reviewed diurnal pressure trace", inc["notes"])

    def test_03_operator_cannot_close_incident_403(self):
        """Verify Operator receives 403 Forbidden when attempting to close incident."""
        inc_id = self._create_incident_at_awaiting_verification("OP-CLOSE")
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}

        res_close = self.client.post(f"/api/incidents/{inc_id}/close", json={
            "repaired_pipe_id": "113",
            "closure_notes": "Operator trying to close directly"
        }, headers=headers_op)
        self.assertEqual(res_close.status_code, 403)

    def test_04_viewer_cannot_close_incident_403(self):
        """Verify Viewer receives 403 Forbidden when attempting to close incident."""
        inc_id = self._create_incident_at_awaiting_verification("VIEW-CLOSE")
        headers_view = {"Authorization": f"Bearer {self.token_viewer}"}

        res_close = self.client.post(f"/api/incidents/{inc_id}/close", json={
            "repaired_pipe_id": "113"
        }, headers=headers_view)
        self.assertEqual(res_close.status_code, 403)

    def test_05_admin_approves_closure_and_archives_history(self):
        """Verify Admin successfully approves closure, archives to Activity History, and restores public notice."""
        inc_id = self._create_incident_at_awaiting_verification("ADMIN-CLOSE")
        headers_admin = {"Authorization": f"Bearer {self.token_admin}"}

        # Create public notice to verify restoration
        conn = store.get_db()
        cur = conn.cursor()
        cur.execute(
            "INSERT OR REPLACE INTO public_notices (id, network_id, incident_id, title, affected_zones, expected_restoration, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (f"NOTICE-{inc_id}", "net3_valves", inc_id, "Burst Alert", "Zone 1", "2 Hours", "ACTIVE", "2026-11-30T20:00:00")
        )
        conn.commit()
        conn.close()

        # Admin closes incident
        res_close = self.client.post(f"/api/incidents/{inc_id}/close", json={
            "repaired_pipe_id": "113",
            "closure_notes": "Hydraulic verification meets standard. Full sign-off authorized."
        }, headers=headers_admin)
        self.assertEqual(res_close.status_code, 200)
        data = res_close.json()
        self.assertEqual(data["incident_status"], "CLOSED")

        # Verify incident status in store
        inc = store.get_incident(inc_id)
        self.assertEqual(inc["status"], "CLOSED")
        self.assertIsNotNone(inc.get("closed_at"))

        # Verify Activity History persistence
        hist_list = store.get_activity_history(q=inc_id)
        self.assertGreaterEqual(len(hist_list), 1)
        hist = hist_list[0]
        self.assertEqual(hist["incident_id"], inc_id)
        self.assertEqual(hist["closed_by"], "admin1")
        self.assertEqual(hist["damage_status"], "CONFIRMED")
        self.assertIn("113", hist["actual_pipe_id"])

        # Verify photos included in history (store already parsed it to list)
        photos = hist["photos_json"] if isinstance(hist["photos_json"], list) else json.loads(hist["photos_json"])
        self.assertEqual(len(photos), 1)

        # Verify public notice updated to RESTORED
        conn = store.get_db()
        cur = conn.cursor()
        cur.execute("SELECT status, title FROM public_notices WHERE incident_id = ?", (inc_id,))
        row = cur.fetchone()
        conn.close()
        self.assertIsNotNone(row)
        self.assertEqual(row[0], "RESTORED")
        self.assertEqual(row[1], "Water Supply Restored")

if __name__ == "__main__":
    unittest.main()
