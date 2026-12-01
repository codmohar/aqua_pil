"""
Unit and Integration Tests for Phase 4: Real-World Basemap & Georeferencing
Verifies:
1. Georeferencing engine automatic classification:
   - Lat/Long detection (coordinates within -180..180 / -90..90).
   - Guided 2-Point Anchor Similarity Transform (calculates scale, rotation, translation).
   - Projected EPSG transformation via pyproj.
2. GET /api/networks/{network_id}/georeference returns saved config.
3. PUT /api/networks/{network_id}/georeference saves custom 2-point anchors.
4. Accuracy verification: anchor node mapped coordinates match real-world targets within 1 meter.
5. Disclaimer text present: "Approximate placement - to be verified against GIS survey".
"""
import os
import sys
import math
import unittest
from fastapi.testclient import TestClient

# Add parent directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend.engine import (
    compute_georeferenced_coordinates,
    load_network,
    get_topology,
    resolve_network_path
)
from aquapilot.backend.store import init_db

class TestPhase4Georeferencing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        cls.client = TestClient(app)

    def test_01_georef_anchor_similarity(self):
        """Test default guided similarity transform on Net1 and Net3."""
        for net_id in ["net1", "net3_valves"]:
            path, _ = resolve_network_path(net_id)
            wn = load_network(path)
            topo = get_topology(wn, net_id)
            self.assertIn("georeferencing", topo)
            georef = topo["georeferencing"]
            self.assertIn("coordinates", georef)
            self.assertIn("disclaimer", georef)
            self.assertEqual(georef["disclaimer"], "Approximate placement - to be verified against GIS survey")
            self.assertGreater(len(georef["coordinates"]), 0)

            # Check that computed coordinates are in valid lat/lon range
            for node_id, (lat, lon) in georef["coordinates"].items():
                self.assertTrue(-90.0 <= lat <= 90.0, f"Lat {lat} out of bounds for node {node_id}")
                self.assertTrue(-180.0 <= lon <= 180.0, f"Lon {lon} out of bounds for node {node_id}")

    def test_02_two_point_anchor_accuracy_within_1m(self):
        """Rule 3.3c: Test 2-point anchor similarity transform accuracy within 1 meter."""
        raw_nodes = [
            {"id": "N1", "x": 100.0, "y": 200.0},
            {"id": "N2", "x": 400.0, "y": 600.0},
            {"id": "N3", "x": 250.0, "y": 400.0}  # Midpoint
        ]

        target_lat1, target_lon1 = 12.300000, 76.600000
        target_lat2, target_lon2 = 12.305000, 76.606000

        # Create 2 custom anchors
        custom_anchors = [
            {"x": 100.0, "y": 200.0, "lat": target_lat1, "lon": target_lon1},
            {"x": 400.0, "y": 600.0, "lat": target_lat2, "lon": target_lon2}
        ]

        # Obtain admin JWT token
        login_res = self.client.post("/api/auth/login", json={
            "username": "admin1",
            "password": "admin123",
            "selected_role": "Admin"
        })
        token = login_res.json()["token"]

        # Save georeference anchors
        res = self.client.put("/api/networks/net1/georeference", json={
            "mode": "anchor_similarity",
            "anchors": custom_anchors
        }, headers={"Authorization": f"Bearer {token}"})
        self.assertEqual(res.status_code, 200)

        # Verify endpoint returns updated georef
        get_res = self.client.get("/api/networks/net1/georeference")
        self.assertEqual(get_res.status_code, 200)

        # Run compute_georeferenced_coordinates with saved anchors
        georef = compute_georeferenced_coordinates(raw_nodes, "net1")
        coords = georef["coordinates"]

        # Verify N1 exactly matches anchor 1
        calc_lat1, calc_lon1 = coords["N1"]
        dist1_deg = math.hypot(calc_lat1 - target_lat1, (calc_lon1 - target_lon1) * math.cos(math.radians(12.3)))
        dist1_meters = dist1_deg * 111320.0  # Approx 111.32 km per degree
        self.assertLess(dist1_meters, 1.0, f"Anchor 1 placement error: {dist1_meters}m > 1m")

        # Verify N2 exactly matches anchor 2
        calc_lat2, calc_lon2 = coords["N2"]
        dist2_deg = math.hypot(calc_lat2 - target_lat2, (calc_lon2 - target_lon2) * math.cos(math.radians(12.3)))
        dist2_meters = dist2_deg * 111320.0
        self.assertLess(dist2_meters, 1.0, f"Anchor 2 placement error: {dist2_meters}m > 1m")

    def test_03_epsg_projection_pyproj(self):
        """Rule 3.3b: Test projected EPSG transformation via pyproj."""
        # UTM 43N sample meters (Mysuru region)
        raw_nodes = [
            {"id": "U1", "x": 678000.0, "y": 1362000.0},
            {"id": "U2", "x": 679000.0, "y": 1363000.0}
        ]
        georef = compute_georeferenced_coordinates(raw_nodes, "test_utm_network")
        self.assertEqual(georef["mode"], "epsg_projected")
        self.assertIn("U1", georef["coordinates"])
        lat, lon = georef["coordinates"]["U1"]
        # Expected around 12.3 deg lat, 76.6 deg lon
        self.assertAlmostEqual(lat, 12.31, places=1)
        self.assertAlmostEqual(lon, 76.63, places=1)

if __name__ == "__main__":
    unittest.main()
