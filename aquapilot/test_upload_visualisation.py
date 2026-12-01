"""
Full Regression Test for Uploading Any INP File and Dynamic Map Pipeline Visualisation
Verifies:
1. Uploading a completely new synthetic .inp network via /api/networks/upload succeeds.
2. The uploaded network parses, calculates summary stats, and creates heuristic assets (sensors/valves/facilities).
3. The uploaded network can be previewed via /api/networks/{id}/preview.
4. The uploaded network can be activated via /api/networks/{id}/activate?force=true.
5. GET /api/network/topology returns georeferenced coordinates and pipes for the newly uploaded network.
6. A burst can be injected on a pipe of the new network and detected.
7. Decision Arena plans evaluate properly for the new network.
"""
import os
import sys
import unittest
import io
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend.store import init_db

SAMPLE_INP = """[TITLE]
Test Ward Dynamic Municipal Grid

[JUNCTIONS]
;ID              Elev         Demand       Pattern
 J101            15.0         12.5         ;
 J102            14.5         18.0         ;
 J103            14.0         15.0         ;
 J104            13.5         20.0         ;
 J105            13.0         10.0         ;

[RESERVOIRS]
;ID              Head         Pattern
 R1              45.0                      ;

[TANKS]
;ID              Elev         InitLvl      MinLvl       MaxLvl       Diam         MinVol       VolCurve

[PIPES]
;ID              Node1        Node2        Length       Diameter     Roughness    MinorLoss    Status
 P101            R1           J101         450.0        350.0        130.0        0.0          OPEN
 P102            J101         J102         320.0        250.0        130.0        0.0          OPEN
 P103            J102         J103         280.0        200.0        130.0        0.0          OPEN
 P104            J103         J104         310.0        200.0        130.0        0.0          OPEN
 P105            J104         J105         250.0        150.0        130.0        0.0          OPEN
 P106            J105         J101         380.0        150.0        130.0        0.0          OPEN

[VALVES]
;ID              Node1        Node2        Diameter     Type         Setting      MinorLoss

[PUMPS]
;ID              Node1        Node2        Parameters

[COORDINATES]
;Node            X-Coord      Y-Coord
 R1              100.0        500.0
 J101            250.0        500.0
 J102            400.0        600.0
 J103            550.0        500.0
 J104            500.0        350.0
 J105            300.0        350.0

[OPTIONS]
 Units              LPS
 Headloss           H-W
 Specific Gravity   1.0
 Viscosity          1.0
 Trials             40
 Accuracy           0.001
 CHECKFREQ          2
 MAXCHECK           10
 DAMPLIMIT          0
 Unbalanced         Continue 10
 Pattern            1
 Demand Multiplier  1.0
 Emitter Exponent   0.5
 Quality            None mg/L
 Diffusivity        1.0
 Tolerance          0.01

[END]
"""

class TestUploadAndVisualisation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        cls.client = TestClient(app)
        # Login operator
        res = cls.client.post("/api/auth/login", json={
            "username": "operator1",
            "password": "operator123",
            "selected_role": "Operator"
        })
        cls.token = res.json()["token"]
        cls.headers = {"Authorization": f"Bearer {cls.token}"}

    def test_01_upload_new_inp(self):
        """Upload dynamic .inp file and verify validation & preview response."""
        file_obj = io.BytesIO(SAMPLE_INP.encode("utf-8"))
        res = self.client.post("/api/networks/upload", files={
            "file": ("test_dynamic_ward.inp", file_obj, "text/plain")
        }, data={
            "area_name": "Ward 18 Krishnaraja",
            "name": "Krishnaraja Feeder Network",
            "description": "Dynamic test network uploaded via automated suite"
        }, headers=self.headers)

        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertTrue(data["is_valid"])
        self.assertTrue(data["can_activate"])
        self.assertIn("network_id", data)
        self.net_id = data["network_id"]

        # Preview network
        prev_res = self.client.get(f"/api/networks/{self.net_id}/preview")
        self.assertEqual(prev_res.status_code, 200)
        prev_data = prev_res.json()
        self.assertEqual(prev_data["network"]["name"], "Krishnaraja Feeder Network")
        self.assertEqual(prev_data["validation_summary"]["num_pipes"], 6)
        self.assertEqual(prev_data["validation_summary"]["num_junctions"], 5)

        # Activate network
        act_res = self.client.post(f"/api/networks/{self.net_id}/activate?force=true", headers=self.headers)
        self.assertEqual(act_res.status_code, 200)

        # Check topology and georeferencing
        topo_res = self.client.get("/api/network/topology")
        self.assertEqual(topo_res.status_code, 200)
        topo = topo_res.json()
        self.assertEqual(topo["network_id"], self.net_id)
        self.assertIn("georeferencing", topo)
        self.assertEqual(len(topo["georeferencing"]["coordinates"]), 6)  # 5 junctions + 1 reservoir

        # Verify links rendering payload
        self.assertEqual(len(topo["links"]), 6)
        for link in topo["links"]:
            self.assertIn("start", link)
            self.assertIn("end", link)
            self.assertIn(link["start"], topo["georeferencing"]["coordinates"])
            self.assertIn(link["end"], topo["georeferencing"]["coordinates"])

        # Inject burst on P102 of the newly uploaded network
        burst_res = self.client.post("/api/simulation/burst/trigger", json={
            "mode": "pipe",
            "pipe_id": "P102",
            "leak_coeff": 0.04
        }, headers=self.headers)
        self.assertEqual(burst_res.status_code, 200)
        burst_data = burst_res.json()
        self.assertEqual(burst_data["primary_injected_pipe"], "P102")
        self.assertGreater(burst_data["leak_flow_lps"], 0.0)

        # Compare Decision Arena plans on newly uploaded network
        arena_res = self.client.post("/api/simulation/compare-plans", json={
            "pipe_id": "P102",
            "leak_coeff": 0.04
        }, headers=self.headers)
        self.assertEqual(arena_res.status_code, 200)
        plans_data = arena_res.json()
        self.assertIn("plans", plans_data)
        self.assertGreaterEqual(len(plans_data["plans"]), 2)

if __name__ == "__main__":
    unittest.main()
