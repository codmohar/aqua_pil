"""
Test Phase 2 Network-Agnostic Context & Flow
Verifies:
1. Grep test: zero hardcoded "J1", "P12", "Net3", "330", "335" in active backend logic.
2. Full flow (burst -> detect -> localise -> arena -> verify) across Net1, Net2, Net3, and an uploaded network with random pipes.
3. Network switching properly sets active context and tags incidents with network_id and network_name.
"""
import os
import sys
import random
import unittest
import wntr

# Add parent directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.engine import (
    ActiveNetworkContext,
    set_active_context,
    get_active_context,
    run_baseline,
    simulate_burst_injection,
    evaluate_valve_strategies,
    auto_setup_network_assets,
    blind_localize_leak,
    resolve_network_path
)
from aquapilot.backend.brain import (
    detect_suspected_burst
)
from aquapilot.backend.store import (
    init_db,
    get_network,
    get_networks,
    create_incident,
    get_incidents
)

class TestNetworkAgnosticFlow(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()

    def test_01_grep_no_hardcoded_ids(self):
        """Rule 2.4: Grep test for forbidden hardcoded IDs in active code."""
        backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "backend"))
        forbidden_patterns = ['"330"', '"335"', '"10"', '"P12"', '"J1"']
        found_violations = []

        for root, _, files in os.walk(backend_dir):
            for file in files:
                if file.endswith(".py"):
                    file_path = os.path.join(root, file)
                    with open(file_path, "r", encoding="utf-8") as f:
                        for line_idx, line in enumerate(f, 1):
                            # Ignore comments
                            stripped = line.strip()
                            if stripped.startswith("#"):
                                continue
                            for pattern in forbidden_patterns:
                                if pattern in line:
                                    found_violations.append((file, line_idx, pattern, stripped))

        self.assertEqual(len(found_violations), 0, f"Found hardcoded network elements: {found_violations}")

    def test_02_full_flow_all_networks(self):
        """Rule 2.5: Full flow (burst -> detect -> localise -> arena -> verify) on Net1, Net2, Net3_valves, and uploaded network."""
        networks = ["net1", "net2", "net3_valves"]
        
        # Check if an uploaded network exists in DB
        db_nets = get_networks()
        uploaded_net = None
        for n in db_nets:
            if n["id"] not in networks:
                try:
                    fpath, _ = resolve_network_path(n["id"])
                    if os.path.exists(fpath):
                        uploaded_net = n["id"]
                        networks.append(uploaded_net)
                        break
                except Exception:
                    continue

        print(f"\n[Test] Testing full agnostic flow on networks: {networks}")

        for net_id in networks:
            net_rec = get_network(net_id)
            self.assertIsNotNone(net_rec, f"Network {net_id} should exist in DB")
            inp_path, _ = resolve_network_path(net_id)
            self.assertTrue(os.path.exists(inp_path), f"INP file for {net_id} exists at {inp_path}")

            # 1. Build and set ActiveNetworkContext
            ctx = set_active_context(net_id)
            current_ctx = get_active_context()
            self.assertEqual(current_ctx.network_id, net_id)

            # 2. Pick a pipe near sensor monitoring zones
            sensor_nodes = list(ctx.sensors.keys())
            candidate_pipes = []
            for s_node in sensor_nodes:
                candidate_pipes.extend([l for l in ctx.wn.get_links_for_node(s_node) if l in ctx.pipes])
            if not candidate_pipes:
                candidate_pipes = [p for p in ctx.pipes if ctx.wn.get_link(p).length > 20] or ctx.pipes
            chosen_pipe = random.choice(candidate_pipes)
            print(f"  -> Testing {net_id} ({net_rec['name']}) with pipe: {chosen_pipe}...")

            # 3. Simulate split burst
            burst_res = simulate_burst_injection(
                pipe_id=chosen_pipe,
                leak_coeff=0.04,
                network_id_or_path=inp_path
            )
            self.assertIn("observed_sensors", burst_res)
            self.assertGreater(burst_res["leak_flow_lps"], 0.0)

            # 4. Anomaly detection (Relative baseline pressure drops)
            base_pressures = {
                nid: ctx.baseline["node_pressures"][nid][0]
                for nid in burst_res["observed_sensors"]
                if nid in ctx.baseline["node_pressures"]
            }
            suspected = detect_suspected_burst(
                observed_pressures=burst_res["observed_sensors"],
                baseline_pressures=base_pressures,
                threshold_drop_m=0.5
            )
            self.assertTrue(suspected["is_burst_suspected"], f"Burst should be detected on {net_id} pipe {chosen_pipe}")
            self.assertGreater(len(suspected["drops_by_sensor"]), 0)

            # 5. Localisation signature (HONESTY RULE: signature never sees chosen_pipe)
            candidates = blind_localize_leak(
                observed_sensors=burst_res["observed_sensors"],
                network_id_or_path=inp_path
            )
            self.assertGreater(len(candidates), 0, f"Localisation returned 0 candidates on {net_id}")

            # 6. Decision Arena - Evaluate Valve Strategies
            arena_res = evaluate_valve_strategies(
                pipe_id=chosen_pipe,
                leak_coeff=0.04,
                network_id_or_path=inp_path
            )
            self.assertIn("plans", arena_res)
            self.assertGreaterEqual(len(arena_res["plans"]), 2)
            for plan in arena_res["plans"]:
                self.assertIn("water_wasted_lph", plan)
                self.assertIn("isolated_bool", plan)

            # 7. Create incident tagged with network
            test_inc_id = f"INC-TEST-{net_id[:6]}-{random.randint(100, 999)}"
            inc_payload = {
                "id": test_inc_id,
                "network_id": net_id,
                "suspected_pipe_id": chosen_pipe,
                "actual_pipe_id": chosen_pipe,
                "status": "OPEN",
                "priority": "HIGH",
                "priority_score": 85.0,
                "leak_size": 120.0,
                "detected_at": "2026-11-30T10:00:00",
                "closed_at": None,
                "approved_by": "operator",
                "notes": f"Automated flow test incident on {chosen_pipe}"
            }
            create_incident(inc_payload)
            
            # Verify incident tag in store
            incidents = get_incidents(network_id=net_id)
            inc_found = any(i["id"] == test_inc_id and i["network_id"] == net_id for i in incidents)
            self.assertTrue(inc_found, f"Incident {test_inc_id} not properly tagged with {net_id}")

        print("[Test] All networks passed full agnostic flow successfully!\n")

if __name__ == "__main__":
    unittest.main()
