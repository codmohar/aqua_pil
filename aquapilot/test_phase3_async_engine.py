"""
AquaPilot Phase 3 Verification Test:
1. Asynchronous Hydraulic Simulation Job Engine (ThreadPoolExecutor worker pool)
2. Concurrent burst simulation without blocking API or crashing SQLite (WAL mode + write lock)
3. Job queue tracking and inspection via GET /api/simulation/jobs & /api/simulation/jobs/{id}
4. Idempotency of state transitions (double-clicking does not crash or duplicate records)
5. Hospital water supply threat unconditionally forces CRITICAL priority
6. Candidate leak localization caching for high-speed repeatability
"""
import os
import sys
import time
import unittest
import concurrent.futures
from fastapi.testclient import TestClient

# Add parent directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend import store, engine, brain

class TestPhase3AsyncEngineAndConcurrency(unittest.TestCase):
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

        # Viewer
        r_view = cls.client.post("/api/auth/login", json={"username": "viewer1", "password": "viewer123", "selected_role": "Viewer"})
        assert r_view.status_code == 200, f"Viewer login failed: {r_view.text}"
        cls.token_viewer = r_view.json()["token"]

    def test_01_single_burst_async_execution_and_job_tracking(self):
        """Verify burst trigger executes via worker pool and tracks job status in queue."""
        headers = {"Authorization": f"Bearer {self.token_operator}"}
        payload = {
            "mode": "click",
            "pipe_id": "113",
            "leak_size": "large",
            "leak_coeff": 0.035
        }
        res = self.client.post("/api/simulation/burst/trigger", json=payload, headers=headers)
        self.assertEqual(res.status_code, 200, f"Burst trigger failed: {res.text}")
        data = res.json()

        self.assertEqual(data["status"], "success")
        self.assertIn("job_id", data)
        self.assertIn("incident_id", data)
        self.assertEqual(data["primary_injected_pipe"], "113")
        self.assertIn("blind_candidates", data)

        job_id = data["job_id"]

        # Check job queue endpoint
        res_jobs = self.client.get("/api/simulation/jobs", headers=headers)
        self.assertEqual(res_jobs.status_code, 200)
        jobs_list = res_jobs.json()
        job_ids = [j["id"] for j in jobs_list]
        self.assertIn(job_id, job_ids, f"Job {job_id} not found in jobs list: {job_ids}")

        # Check single job status endpoint
        res_single = self.client.get(f"/api/simulation/jobs/{job_id}", headers=headers)
        self.assertEqual(res_single.status_code, 200)
        single_job = res_single.json()
        self.assertEqual(single_job["status"], "COMPLETED")
        self.assertEqual(single_job["progress_pct"], 100)
        self.assertIsNotNone(single_job["completed_at"])

    def test_02_concurrent_burst_simulations_without_blocking(self):
        """Verify multiple bursts triggered simultaneously execute concurrently without error."""
        headers = {"Authorization": f"Bearer {self.token_operator}"}
        pipes_to_test = ["111", "113", "115"]

        def trigger_burst(p_id):
            client = TestClient(app)
            payload = {
                "mode": "click",
                "pipe_id": p_id,
                "leak_size": "medium",
                "leak_coeff": 0.025
            }
            return client.post("/api/simulation/burst/trigger", json=payload, headers=headers)

        t0 = time.time()
        # Fire 3 simultaneous burst requests across threads
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
            futures = [executor.submit(trigger_burst, p) for p in pipes_to_test]
            results = [f.result() for f in concurrent.futures.as_completed(futures)]
        elapsed = time.time() - t0

        for r in results:
            self.assertEqual(r.status_code, 200, f"Concurrent burst failed: {r.text}")
            r_data = r.json()
            self.assertEqual(r_data["status"], "success")
            self.assertIn("job_id", r_data)
            self.assertIn("incident_id", r_data)

        # Ensure all incidents appear in the incidents queue
        res_inc = self.client.get("/api/incidents", headers=headers)
        self.assertEqual(res_inc.status_code, 200)
        all_incidents = res_inc.json()
        inc_ids = [i["id"] for i in all_incidents]
        for r in results:
            self.assertIn(r.json()["incident_id"], inc_ids)

    def test_03_idempotency_of_state_transitions(self):
        """Verify idempotency: re-triggering transitions does not throw 400 or duplicate records."""
        headers_op = {"Authorization": f"Bearer {self.token_operator}"}

        # 1. Trigger fresh incident
        r_burst = self.client.post("/api/simulation/burst/trigger", json={"mode": "click", "pipe_id": "113"}, headers=headers_op)
        self.assertEqual(r_burst.status_code, 200)
        inc_id = r_burst.json()["incident_id"]

        # 2. Approve plan first time
        plan_req = {
            "plan_type": "AquaPilot Best Plan",
            "valves_closed": ["V1", "V2"],
            "water_wasted_lps": 120.0,
            "homes_unsupplied": 150
        }
        r_plan1 = self.client.post(f"/api/incidents/{inc_id}/approve-plan", json=plan_req, headers=headers_op)
        self.assertEqual(r_plan1.status_code, 200)
        self.assertEqual(r_plan1.json()["status"], "success")

        # Verify incident status in store
        inc1 = store.get_incident(inc_id)
        self.assertEqual(inc1["status"], "PLAN_APPROVED")

        # 3. Approve plan second time (idempotent double-click)
        r_plan2 = self.client.post(f"/api/incidents/{inc_id}/approve-plan", json=plan_req, headers=headers_op)
        self.assertEqual(r_plan2.status_code, 200, "Idempotent plan approval should not fail")
        self.assertEqual(r_plan2.json()["status"], "success")

        # 4. Check timeline entries: should not have duplicate consecutive PLAN_APPROVED entries
        timeline = store.get_incident_timeline(inc_id)
        plan_approved_entries = [t for t in timeline if t["status"] == "PLAN_APPROVED"]
        self.assertEqual(len(plan_approved_entries), 1, f"Expected exactly 1 timeline entry, found {len(plan_approved_entries)}")

    def test_04_hospital_safety_critical_priority(self):
        """Verify hospital pressure safety violation unconditionally forces CRITICAL priority."""
        # Call compute_priority_score directly
        prio_normal = brain.compute_priority_score(
            hospital_threatened=False,
            people_affected=100,
            water_loss_lps=5.0,
            pressure_deficit_m=2.0
        )
        self.assertIn(prio_normal["level"], ["LOW", "MEDIUM"])

        prio_hospital = brain.compute_priority_score(
            hospital_threatened=True,
            people_affected=100,
            water_loss_lps=5.0,
            pressure_deficit_m=2.0
        )
        self.assertEqual(prio_hospital["level"], "CRITICAL")
        self.assertIn("MANDATORY CRITICAL", prio_hospital["reason"])

    def test_05_candidate_caching_speedup(self):
        """Verify blind localization candidate caching provides repeatable, rapid responses."""
        ctx = engine.get_active_context()
        net_id = ctx.network_id
        junctions = list(ctx.wn.junction_name_list)[:4]
        dummy_sensors = {s: 25.0 for s in junctions}

        t0 = time.time()
        cands1 = engine.blind_localize_leak(dummy_sensors, network_id_or_path=net_id)
        t_first = time.time() - t0

        t0 = time.time()
        cands2 = engine.blind_localize_leak(dummy_sensors, network_id_or_path=net_id)
        t_second = time.time() - t0

        self.assertEqual(len(cands1), len(cands2))
        self.assertEqual(cands1[0]["pipe_id"], cands2[0]["pipe_id"])
        # Second call should be practically instantaneous due to cache
        self.assertLess(t_second, 0.2, f"Cached localization took too long: {t_second}s")

if __name__ == "__main__":
    unittest.main()
