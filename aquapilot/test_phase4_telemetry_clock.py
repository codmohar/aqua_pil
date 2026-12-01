"""
AquaPilot Phase 4 Verification Test:
1. Simulation Clock Control API (play, pause, set_speed, tick, reset)
2. Live Telemetry Endpoint (/api/sensors/live) with nominal baseline comparison
3. Simulated Telemetry honesty label verification
4. Physical burst reflection in telemetry: affected sensors drop visibly and flag abnormal (WARNING/CRITICAL)
5. Simulation reset restores telemetry to nominal clean baseline
"""
import os
import sys
import unittest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend import store, brain, engine

class TestPhase4TelemetryAndSimulationClock(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        store.init_db()
        cls.client = TestClient(app)

        # Login tokens
        r_op = cls.client.post("/api/auth/login", json={"username": "operator1", "password": "operator123", "selected_role": "Operator"})
        assert r_op.status_code == 200, f"Operator login failed: {r_op.text}"
        cls.token_operator = r_op.json()["token"]

    def test_01_simulation_clock_controls(self):
        """Verify play, pause, speed setting, and tick advance on simulation clock."""
        headers = {"Authorization": f"Bearer {self.token_operator}"}

        # 1. Reset clock
        r_reset = self.client.post("/api/simulation/reset", headers=headers)
        self.assertEqual(r_reset.status_code, 200)
        clock = self.client.get("/api/simulation/clock").json()
        self.assertEqual(clock["sim_time_seconds"], 28800) # 08:00
        self.assertEqual(clock["speed_multiplier"], 1)

        # 2. Pause
        r_pause = self.client.post("/api/simulation/clock/control", json={"action": "pause"}, headers=headers)
        self.assertEqual(r_pause.status_code, 200)
        self.assertTrue(r_pause.json()["is_paused"])

        # 3. Play
        r_play = self.client.post("/api/simulation/clock/control", json={"action": "play"}, headers=headers)
        self.assertEqual(r_play.status_code, 200)
        self.assertFalse(r_play.json()["is_paused"])

        # 4. Set speed to 5x
        r_speed = self.client.post("/api/simulation/clock/control", json={"action": "set_speed", "speed": 5}, headers=headers)
        self.assertEqual(r_speed.status_code, 200)
        self.assertEqual(r_speed.json()["speed_multiplier"], 5)

        # 5. Tick advance by 1 hour (3600 seconds)
        prev_time = self.client.get("/api/simulation/clock").json()["sim_time_seconds"]
        r_tick = self.client.post("/api/simulation/clock/control", json={"action": "tick", "step_seconds": 3600}, headers=headers)
        self.assertEqual(r_tick.status_code, 200)
        curr_time = self.client.get("/api/simulation/clock").json()["sim_time_seconds"]
        self.assertEqual((curr_time - prev_time) % 86400, (3600 * 5) % 86400)

    def test_02_live_telemetry_snapshot_and_honesty_label(self):
        """Verify live telemetry snapshot returns nominal pressures with honesty label."""
        # Ensure clean reset first
        headers = {"Authorization": f"Bearer {self.token_operator}"}
        self.client.post("/api/simulation/reset", headers=headers)

        res = self.client.get("/api/sensors/live")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["status"], "success")
        self.assertIn("telemetry", data)

        telemetry = data["telemetry"]
        self.assertIn("pressures", telemetry)
        self.assertIn("nominal_pressures", telemetry)
        self.assertFalse(telemetry["has_abnormal"])
        self.assertEqual(len(telemetry["abnormal_sensors"]), 0)

        # Verify honesty label rule
        self.assertIn("Simulated", telemetry["data_label"])
        self.assertIn("Gaussian", telemetry["data_label"])

    def test_03_physical_burst_drops_and_abnormal_detection(self):
        """Verify that triggering a burst physically drops telemetry pressure and raises abnormal status."""
        headers = {"Authorization": f"Bearer {self.token_operator}"}

        # 1. Trigger large burst on Pipe 113
        payload = {
            "mode": "click",
            "pipe_id": "113",
            "leak_size": "large",
            "leak_coeff": 0.035
        }
        res_burst = self.client.post("/api/simulation/burst/trigger", json=payload, headers=headers)
        self.assertEqual(res_burst.status_code, 200)

        # 2. Inspect live telemetry stream immediately after burst
        res_live = self.client.get("/api/sensors/live")
        self.assertEqual(res_live.status_code, 200)
        data = res_live.json()
        telemetry = data["telemetry"]

        self.assertGreaterEqual(telemetry["active_bursts_count"], 1)
        self.assertTrue(telemetry["has_abnormal"], "Expected has_abnormal to be True after burst injection")
        self.assertGreater(len(telemetry["abnormal_sensors"]), 0, "Expected abnormal sensors list to be non-empty")

        # Verify the abnormal sensors have valid drop metrics
        abnormal = telemetry["abnormal_sensors"][0]
        self.assertIn(abnormal["status"], ["WARNING", "CRITICAL"])
        self.assertGreaterEqual(abnormal["drop_m"], 2.0)
        self.assertLess(abnormal["live_pressure_m"], abnormal["nominal_pressure_m"])

    def test_04_reset_clears_burst_and_restores_nominal_telemetry(self):
        """Verify simulation reset restores all sensors back to normal nominal pressures."""
        headers = {"Authorization": f"Bearer {self.token_operator}"}
        res_reset = self.client.post("/api/simulation/reset", headers=headers)
        self.assertEqual(res_reset.status_code, 200)

        res_live = self.client.get("/api/sensors/live")
        self.assertEqual(res_live.status_code, 200)
        telemetry = res_live.json()["telemetry"]

        self.assertEqual(telemetry["active_bursts_count"], 0)
        self.assertFalse(telemetry["has_abnormal"])
        self.assertEqual(len(telemetry["abnormal_sensors"]), 0)

if __name__ == "__main__":
    unittest.main()
