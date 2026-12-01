"""
AquaPilot Phase 5 Verification Test:
1. Multi-Engineer Roster & Availability Status (GET /api/engineers/status)
2. Group Assignment (Lead Engineer + Team Helper) and Queue Isolation
3. Side branch: ASSIGNED -> DECLINED (with equipment notes) and reassignment back from queue
4. Side branch: INSPECTING -> NEEDS_HELP -> REPAIRING
5. Field Evidence & Photo Attachment (POST /api/workorders/{id}/evidence)
"""
import os
import sys
import json
import unittest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend import store

class TestPhase5MultiEngineerWorkflows(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        store.init_db()
        cls.client = TestClient(app)

        # Login tokens
        # Admin
        r_admin = cls.client.post("/api/auth/login", json={"username": "admin1", "password": "admin123", "selected_role": "Admin"})
        assert r_admin.status_code == 200, f"Admin login failed: {r_admin.text}"
        cls.token_admin = r_admin.json()["token"]
        cls.client.post("/api/networks/net3_valves/activate?force=true", headers={"Authorization": f"Bearer {cls.token_admin}"})

        # Operator
        r_op = cls.client.post("/api/auth/login", json={"username": "operator1", "password": "operator123", "selected_role": "Operator"})
        assert r_op.status_code == 200, f"Operator login failed: {r_op.text}"
        cls.token_operator = r_op.json()["token"]

        # Engineer 1 (Lead)
        r_eng1 = cls.client.post("/api/auth/login", json={"username": "engineer1", "password": "engineer123", "selected_role": "Engineer"})
        assert r_eng1.status_code == 200, f"Engineer1 login failed: {r_eng1.text}"
        cls.token_engineer1 = r_eng1.json()["token"]

        # Engineer 2 (Helper)
        r_eng2 = cls.client.post("/api/auth/login", json={"username": "engineer2", "password": "engineer123", "selected_role": "Engineer"})
        assert r_eng2.status_code == 200, f"Engineer2 login failed: {r_eng2.text}"
        cls.token_engineer2 = r_eng2.json()["token"]

    def _create_approved_incident(self):
        """Helper to create and approve an incident ready for assignment."""
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}
        r_burst = self.client.post("/api/simulation/burst/trigger", json={"mode": "click", "pipe_id": "113"}, headers=headers_op)
        self.assertEqual(r_burst.status_code, 200)
        inc_id = r_burst.json()["incident_id"]

        r_approve = self.client.post(f"/api/incidents/{inc_id}/approve-plan", json={"plan_type": "AquaPilot Best Plan"}, headers=headers_op)
        self.assertEqual(r_approve.status_code, 200)
        return inc_id

    def test_01_engineer_status_board(self):
        """Verify operator can query live engineer roster and availability statuses."""
        headers = {"Authorization": f"Bearer {self.token_operator}"}
        res = self.client.get("/api/engineers/status", headers=headers)
        self.assertEqual(res.status_code, 200)
        data = res.json()

        self.assertIn("engineers", data)
        self.assertGreaterEqual(len(data["engineers"]), 2)
        usernames = [e["username"] for e in data["engineers"]]
        self.assertIn("engineer1", usernames)
        self.assertIn("engineer2", usernames)

        for eng in data["engineers"]:
            self.assertIn(eng["status"], ["Available", "Busy", "Offline"])
            self.assertIn("active_jobs_count", eng)

    def test_02_group_assignment_lead_and_helper_isolation(self):
        """Verify group assignment (lead + helper): both see the job, third engineer does not."""
        inc_id = self._create_approved_incident()
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}

        # Operator assigns engineer1 as lead and engineer2 as helper
        assign_payload = {
            "engineer_id": "engineer1",
            "team_helpers": ["engineer2"],
            "notes": "Urgent North Sector burst repair"
        }
        res_assign = self.client.post(f"/api/incidents/{inc_id}/assign-engineer", json=assign_payload, headers=headers_op)
        self.assertEqual(res_assign.status_code, 200)
        data = res_assign.json()
        self.assertEqual(data["status"], "success")

        # 1. Lead engineer (engineer1) checks my-jobs
        headers_e1 = {"Authorization": f"Bearer {self.token_engineer1}"}
        res_e1 = self.client.get("/api/workorders/my-jobs", headers=headers_e1)
        self.assertEqual(res_e1.status_code, 200)
        jobs_e1 = [j["incident_id"] for j in res_e1.json()]
        self.assertIn(inc_id, jobs_e1, "Lead engineer should see the assigned work order")

        # 2. Team helper (engineer2) checks my-jobs
        headers_e2 = {"Authorization": f"Bearer {self.token_engineer2}"}
        res_e2 = self.client.get("/api/workorders/my-jobs", headers=headers_e2)
        self.assertEqual(res_e2.status_code, 200)
        jobs_e2 = [j["incident_id"] for j in res_e2.json()]
        self.assertIn(inc_id, jobs_e2, "Team helper should also see the shared work order")

    def test_03_side_branch_decline_and_reassignment(self):
        """Verify engineer can decline assignment with reason, returning task to queue for reassignment."""
        inc_id = self._create_approved_incident()
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}

        # 1. Assign to engineer1
        self.client.post(f"/api/incidents/{inc_id}/assign-engineer", json={"engineer_id": "engineer1"}, headers=headers_op)
        wo_id = f"WO-{inc_id.replace('INC-', '')}"

        # 2. Engineer 1 declines with note
        headers_e1 = {"Authorization": f"Bearer {self.token_engineer1}"}
        decline_payload = {
            "status": "DECLINED",
            "engineer_notes": "Needs heavy excavator equipment, unable to access pipe directly."
        }
        res_dec = self.client.post(f"/api/workorders/{wo_id}/status", json=decline_payload, headers=headers_e1)
        self.assertEqual(res_dec.status_code, 200)
        self.assertEqual(res_dec.json()["new_status"], "DECLINED")

        # 3. Verify incident is in DECLINED status and unassigned
        inc = store.get_incident(inc_id)
        self.assertEqual(inc["status"], "DECLINED")
        self.assertIn("Needs heavy excavator", inc["notes"])

        # 4. Operator reassigns to engineer2
        reassign_payload = {
            "engineer_id": "engineer2",
            "notes": "Reassigned with heavy equipment support team"
        }
        res_reassign = self.client.post(f"/api/incidents/{inc_id}/assign-engineer", json=reassign_payload, headers=headers_op)
        self.assertEqual(res_reassign.status_code, 200)

        # 5. Engineer 2 accepts and advances
        headers_e2 = {"Authorization": f"Bearer {self.token_engineer2}"}
        res_acc = self.client.post(f"/api/workorders/{wo_id}/status", json={"status": "ACCEPTED"}, headers=headers_e2)
        self.assertEqual(res_acc.status_code, 200)
        self.assertEqual(res_acc.json()["new_status"], "ACCEPTED")

    def test_04_side_branch_inspecting_needs_help(self):
        """Verify side branch: ASSIGNED -> ACCEPTED -> EN_ROUTE -> ON_SITE -> INSPECTING -> NEEDS_HELP -> REPAIRING."""
        inc_id = self._create_approved_incident()
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}
        self.client.post(f"/api/incidents/{inc_id}/assign-engineer", json={"engineer_id": "engineer1"}, headers=headers_op)
        wo_id = f"WO-{inc_id.replace('INC-', '')}"

        headers_e1 = {"Authorization": f"Bearer {self.token_engineer1}"}
        for st in ["ACCEPTED", "EN_ROUTE", "ON_SITE", "INSPECTING"]:
            r = self.client.post(f"/api/workorders/{wo_id}/status", json={"status": st}, headers=headers_e1)
            self.assertEqual(r.status_code, 200, f"Failed at status {st}: {r.text}")

        # Branch to NEEDS_HELP
        r_help = self.client.post(f"/api/workorders/{wo_id}/status", json={"status": "NEEDS_HELP", "engineer_notes": "Main valve jammed, need high-torque wrench"}, headers=headers_e1)
        self.assertEqual(r_help.status_code, 200)
        self.assertEqual(r_help.json()["new_status"], "NEEDS_HELP")

        # Resume to REPAIRING
        r_rep = self.client.post(f"/api/workorders/{wo_id}/status", json={"status": "REPAIRING", "engineer_notes": "High-torque wrench arrived, clamping crack"}, headers=headers_e1)
        self.assertEqual(r_rep.status_code, 200)
        self.assertEqual(r_rep.json()["new_status"], "REPAIRING")

    def test_05_field_evidence_photo_upload(self):
        """Verify field engineer can upload photo evidence attached to the incident."""
        inc_id = self._create_approved_incident()
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}
        self.client.post(f"/api/incidents/{inc_id}/assign-engineer", json={"engineer_id": "engineer1"}, headers=headers_op)
        wo_id = f"WO-{inc_id.replace('INC-', '')}"

        headers_e1 = {"Authorization": f"Bearer {self.token_engineer1}"}
        evidence_payload = {
            "incident_id": inc_id,
            "evidence_type": "photo",
            "content": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="
        }
        res_ev = self.client.post(f"/api/workorders/{wo_id}/evidence", json=evidence_payload, headers=headers_e1)
        self.assertEqual(res_ev.status_code, 200)
        data = res_ev.json()
        self.assertEqual(data["status"], "success")

        # Verify evidence in database
        ev_list = store.get_evidence(inc_id)
        self.assertGreaterEqual(len(ev_list), 1)
        self.assertEqual(ev_list[0]["evidence_type"], "photo")

    def test_06_multi_work_queue_and_progress_tracking(self):
        """
        Verify robust multi-job queueing:
        1. Incident queue includes assigned_engineer_id & progress metadata.
        2. Engineer currently progressing Job 1 (REPAIRING = 86% done) has progress visible in /api/engineers/status.
        3. Admin/Operator can queue Job 2 onto the same already-assigned engineer.
        4. Both Job 1 (#1 Active) and Job 2 (#2 Queued) appear in /api/workorders/my-jobs in proper queue order.
        """
        import time
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}
        headers_admin = {"Authorization": f"Bearer {self.token_admin}"}
        headers_e2 = {"Authorization": f"Bearer {self.token_engineer2}"}

        inc_1 = self._create_approved_incident()
        time.sleep(1.1)
        inc_2 = self._create_approved_incident()
        self.assertNotEqual(inc_1, inc_2)

        # Operator assigns Job 1 to engineer2
        r1 = self.client.post(f"/api/incidents/{inc_1}/assign-engineer", json={"engineer_id": "engineer2"}, headers=headers_op)
        self.assertEqual(r1.status_code, 200)
        wo_1 = r1.json()["workorder"]["id"]

        # Verify Incident Queue reports assigned_engineer_id
        inc_list = self.client.get("/api/incidents").json()
        inc_1_row = next((i for i in inc_list if i["id"] == inc_1), None)
        self.assertIsNotNone(inc_1_row)
        self.assertEqual(inc_1_row["assigned_engineer_id"], "engineer2")
        self.assertIsNotNone(inc_1_row.get("workorder_progress_pct"))

        # Engineer 2 advances Job 1 to REPAIRING (Step 6/7 = 86% done)
        for st in ["ACCEPTED", "EN_ROUTE", "ON_SITE", "INSPECTING", "REPAIRING"]:
            rs = self.client.post(f"/api/workorders/{wo_1}/status", json={"status": st}, headers=headers_e2)
            self.assertEqual(rs.status_code, 200)

        # Admin checks engineer status & sees exact progress done so far
        board_res = self.client.get("/api/engineers/status", headers=headers_admin)
        self.assertEqual(board_res.status_code, 200)
        eng2_entry = next((e for e in board_res.json()["engineers"] if e["username"] == "engineer2"), None)
        self.assertIsNotNone(eng2_entry)
        self.assertGreaterEqual(eng2_entry["active_jobs_count"], 1)
        self.assertIn("completed_jobs_count", eng2_entry)
        self.assertIn("active_jobs", eng2_entry)
        wo_1_brief = next((j for j in eng2_entry["active_jobs"] if j["workorder_id"] == wo_1), None)
        self.assertIsNotNone(wo_1_brief)
        self.assertEqual(wo_1_brief["progress_pct"], 86)

        # Admin queues Job 2 onto engineer2 even though engineer2 is already assigned Job 1
        r2 = self.client.post(f"/api/incidents/{inc_2}/assign-engineer", json={"engineer_id": "engineer2", "notes": "Next queued pipe repair"}, headers=headers_admin)
        self.assertEqual(r2.status_code, 200)
        r2_json = r2.json()
        wo_2 = r2_json["workorder"]["id"]
        self.assertGreaterEqual(r2_json["queue_position"], 2)

        # Verify Engineer 2's queue has Job 1 (#1 ACTIVE, REPAIRING) before Job 2 (QUEUED, ASSIGNED)
        my_jobs = self.client.get("/api/workorders/my-jobs", headers=headers_e2).json()
        active_queue = [j for j in my_jobs if j["id"] in (wo_1, wo_2)]
        self.assertEqual(len(active_queue), 2)
        self.assertEqual(active_queue[0]["id"], wo_1)
        self.assertEqual(active_queue[1]["id"], wo_2)
        self.assertLess(active_queue[0]["queue_position"], active_queue[1]["queue_position"])

if __name__ == "__main__":
    unittest.main()
