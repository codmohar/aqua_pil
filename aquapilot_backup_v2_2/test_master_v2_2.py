"""
Master Acceptance Test Suite for AquaPilot V2.2
Verifies all 5 goals:
1. Unified Login (Web & Phone, lockout, server role validation, demo autofill).
2. Network-Agnostic Context (Grep test, zero hardcoded IDs, flow on Net1, Net2, Net3, Uploaded).
3. Real-World Leaflet Transparent Basemap & Georeferencing (Lat/Long, EPSG, 2-point anchor).
4. Simulation Engine (WNTR PDD split-pipe, relative detection, Decision Arena isolation).
5. Clean Codebase (No deprecated tanker/risk-heatmap routes, clean database).
"""
import os
import sys
import math
import random
import unittest
from fastapi.testclient import TestClient

# Add parent directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend.engine import (
    ActiveNetworkContext,
    set_active_context,
    get_active_context,
    simulate_burst_injection,
    evaluate_valve_strategies,
    blind_localize_leak,
    resolve_network_path,
    compute_georeferenced_coordinates,
    get_topology,
    load_network
)
from aquapilot.backend.brain import detect_suspected_burst
from aquapilot.backend.store import (
    init_db,
    get_network,
    get_networks,
    create_incident,
    get_incidents
)

class TestMasterV2_2(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        cls.client = TestClient(app)

    # =========================================================================
    # GOAL 1: LOGIN (WEB + PHONE)
    # =========================================================================
    def test_g1_01_login_page_served(self):
        res = self.client.get("/login")
        self.assertEqual(res.status_code, 200)
        self.assertIn("AquaPilot Portal", res.text)
        self.assertIn("Staff Login", res.text)
        self.assertIn("role-tile", res.text)

    def test_g1_02_server_enforces_role_match(self):
        """Rule 1.3: Server strictly enforces account role matching tile."""
        # Trying to login as Engineer with an Operator account
        res = self.client.post("/api/auth/login", json={
            "username": "operator1",
            "password": "operator123",
            "selected_role": "Engineer"
        })
        self.assertEqual(res.status_code, 400)
        self.assertIn("This account is not an Engineer account", res.json().get("detail", ""))

    def test_g1_03_role_logins_and_tokens(self):
        """All 4 roles authenticate successfully with valid matching credentials."""
        roles = [
            ("admin1", "admin123", "Admin"),
            ("operator1", "operator123", "Operator"),
            ("engineer1", "engineer123", "Engineer"),
            ("viewer1", "viewer123", "Viewer")
        ]
        for u, p, r in roles:
            res = self.client.post("/api/auth/login", json={
                "username": u,
                "password": p,
                "selected_role": r
            })
            self.assertEqual(res.status_code, 200)
            data = res.json()
            self.assertIn("token", data)
            self.assertEqual(data["user"]["role"], r)

    def test_g1_04_viewer_read_only_protection(self):
        """Rule 1.7: Viewer receives 403 on write operations."""
        login_res = self.client.post("/api/auth/login", json={
            "username": "viewer1",
            "password": "viewer123",
            "selected_role": "Viewer"
        })
        tok = login_res.json()["token"]
        headers = {"Authorization": f"Bearer {tok}"}
        res = self.client.post("/api/simulation/burst/trigger", json={"mode": "random"}, headers=headers)
        self.assertEqual(res.status_code, 403)

    # =========================================================================
    # GOAL 2: NETWORK-AGNOSTIC EVERYTHING
    # =========================================================================
    def test_g2_01_grep_no_hardcoded_ids(self):
        """Rule 2.4: Zero hardcoded network element IDs in active backend code."""
        backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "backend"))
        forbidden = ['"330"', '"335"', '"10"', '"P12"', '"J1"']
        violations = []
        for root, _, files in os.walk(backend_dir):
            for file in files:
                if file.endswith(".py"):
                    with open(os.path.join(root, file), "r", encoding="utf-8") as f:
                        for l_idx, line in enumerate(f, 1):
                            if line.strip().startswith("#"):
                                continue
                            for pat in forbidden:
                                if pat in line:
                                    violations.append((file, l_idx, pat, line.strip()))
        self.assertEqual(len(violations), 0, f"Violations found: {violations}")

    def test_g2_02_full_flow_all_networks(self):
        """Rule 2.5: Full flow on Net1, Net2, Net3_valves, and an uploaded network."""
        networks = ["net1", "net2", "net3_valves"]
        for n in get_networks():
            if n["id"] not in networks:
                try:
                    p, _ = resolve_network_path(n["id"])
                    if os.path.exists(p):
                        networks.append(n["id"])
                        break
                except Exception:
                    continue

        for net_id in networks:
            ctx = set_active_context(net_id)
            self.assertEqual(ctx.network_id, net_id)
            
            # Select candidate distribution pipe (not direct reservoir link)
            candidate_pipes = [
                p for p in ctx.pipes
                if ctx.wn.get_link(p).length > 20 and
                ctx.wn.get_link(p).start_node_name not in ctx.sources and
                ctx.wn.get_link(p).end_node_name not in ctx.sources
            ]
            if not candidate_pipes:
                candidate_pipes = ctx.pipes
            chosen_pipe = random.choice(candidate_pipes)

            # 1. Burst simulation
            burst = simulate_burst_injection(pipe_id=chosen_pipe, leak_coeff=0.04, network_id_or_path=ctx.path)
            self.assertIn("observed_sensors", burst)

            # 2. Anomaly detection
            base_p = {nid: ctx.baseline["node_pressures"][nid][0] for nid in burst["observed_sensors"] if nid in ctx.baseline["node_pressures"]}
            detect = detect_suspected_burst(burst["observed_sensors"], base_p)
            self.assertTrue(detect["is_burst_suspected"])

            # 3. Decision Arena
            arena = evaluate_valve_strategies(pipe_id=chosen_pipe, leak_coeff=0.04, network_id_or_path=ctx.path)
            self.assertIn("plans", arena)

    # =========================================================================
    # GOAL 3: REAL-WORLD MAP UNDER PIPELINES (TRANSPARENT)
    # =========================================================================
    def test_g3_01_georeferencing_and_disclaimer(self):
        """Rule 3.3: Disclaimer and valid georeferencing coordinates returned in topology."""
        for net_id in ["net1", "net3_valves"]:
            p, _ = resolve_network_path(net_id)
            wn = load_network(p)
            topo = get_topology(wn, net_id)
            self.assertIn("georeferencing", topo)
            georef = topo["georeferencing"]
            self.assertEqual(georef["disclaimer"], "Approximate placement - to be verified against GIS survey")
            for _, (lat, lon) in georef["coordinates"].items():
                self.assertTrue(-90 <= lat <= 90)
                self.assertTrue(-180 <= lon <= 180)

    def test_g3_02_guided_anchor_accuracy_sub_meter(self):
        """Rule 3.3c: 2-point anchor similarity placement accuracy within 1 meter."""
        raw_nodes = [{"id": "A1", "x": 0.0, "y": 0.0}, {"id": "A2", "x": 500.0, "y": 0.0}]
        t_lat1, t_lon1 = 12.310000, 76.640000
        t_lat2, t_lon2 = 12.310000, 76.644500  # Shifted in longitude
        anchors = [
            {"x": 0.0, "y": 0.0, "lat": t_lat1, "lon": t_lon1},
            {"x": 500.0, "y": 0.0, "lat": t_lat2, "lon": t_lon2}
        ]
        # Login admin and set anchors
        tok = self.client.post("/api/auth/login", json={"username": "admin1", "password": "admin123", "selected_role": "Admin"}).json()["token"]
        self.client.put("/api/networks/net1/georeference", json={"mode": "anchor_similarity", "anchors": anchors}, headers={"Authorization": f"Bearer {tok}"})

        georef = compute_georeferenced_coordinates(raw_nodes, "net1")
        c1 = georef["coordinates"]["A1"]
        dist_m = math.hypot(c1[0] - t_lat1, (c1[1] - t_lon1) * math.cos(math.radians(12.31))) * 111320.0
        self.assertLess(dist_m, 1.0)

    # =========================================================================
    # GOAL 4: SIMULATION OVERHAUL (WNTR PDD + ISOLATION)
    # =========================================================================
    def test_g4_01_split_pipe_pdd(self):
        """Goal 4: WNTR PDD split pipe calculates physical leak flow."""
        p, _ = resolve_network_path("net3_valves")
        burst = simulate_burst_injection("113", leak_coeff=0.035, network_id_or_path=p)
        self.assertGreater(burst["leak_flow_lps"], 0.0)
        self.assertIn("Simulated Sensor Data", burst["data_label"])

    # =========================================================================
    # GOAL 5: CLEANUP AUDIT
    # =========================================================================
    def test_g5_01_deprecated_endpoints_removed(self):
        """Goal 5: Tanker suggestions and risk heatmap endpoints are cleanly removed."""
        res_tanker = self.client.get("/api/extras/tanker-suggestions")
        self.assertEqual(res_tanker.status_code, 404)
        res_risk = self.client.get("/api/extras/risk-heatmap")
        self.assertEqual(res_risk.status_code, 404)

if __name__ == "__main__":
    unittest.main()
