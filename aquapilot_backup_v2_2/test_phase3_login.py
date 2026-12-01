"""
Unit and Integration Tests for Phase 3: Unified Login (Web & Phone)
Verifies:
1. Login with correct role tile succeeds and returns valid JWT token and user info.
2. Rule 1.3: Login with mismatched role tile is rejected with 400:
   "This account is not an [X] account. Please choose the right role."
3. Login with wrong password rejected with 400: "Wrong username or password"
4. Viewer write operations return 403 Forbidden.
5. GET /login serves 200 OK.
6. GET /api/auth/config returns demo_mode boolean.
"""
import os
import sys
import unittest
from fastapi.testclient import TestClient

# Add parent directory to path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend.main import app
from aquapilot.backend.store import init_db

class TestPhase3Login(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        cls.client = TestClient(app)

    def test_01_serve_login_page(self):
        """GET /login returns 200 OK with html content."""
        res = self.client.get("/login")
        self.assertEqual(res.status_code, 200)
        self.assertIn("text/html", res.headers.get("content-type", ""))
        self.assertIn("AquaPilot Portal", res.text)
        self.assertIn("Staff Login", res.text)
        self.assertIn("role-tile", res.text)

    def test_02_auth_config(self):
        """GET /api/auth/config returns demo_mode."""
        res = self.client.get("/api/auth/config")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("demo_mode", data)
        self.assertIsInstance(data["demo_mode"], bool)

    def test_03_login_matching_role_succeeds(self):
        """Valid credentials with matching role tile succeeds."""
        # Operator
        res = self.client.post("/api/auth/login", json={
            "username": "operator1",
            "password": "operator123",
            "selected_role": "Operator"
        })
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn("token", data)
        self.assertEqual(data["user"]["role"], "Operator")

        # Engineer
        res_eng = self.client.post("/api/auth/login", json={
            "username": "engineer1",
            "password": "engineer123",
            "selected_role": "Engineer"
        })
        self.assertEqual(res_eng.status_code, 200)
        data_eng = res_eng.json()
        self.assertEqual(data_eng["user"]["role"], "Engineer")

        # Admin
        res_adm = self.client.post("/api/auth/login", json={
            "username": "admin1",
            "password": "admin123",
            "selected_role": "Admin"
        })
        self.assertEqual(res_adm.status_code, 200)
        data_adm = res_adm.json()
        self.assertEqual(data_adm["user"]["role"], "Admin")

        # Viewer
        res_view = self.client.post("/api/auth/login", json={
            "username": "viewer1",
            "password": "viewer123",
            "selected_role": "Viewer"
        })
        self.assertEqual(res_view.status_code, 200)
        data_view = res_view.json()
        self.assertEqual(data_view["user"]["role"], "Viewer")

    def test_04_rule_1_3_mismatched_role_rejected(self):
        """Rule 1.3: If selected tile does not match account role, server rejects."""
        # Trying to login as Engineer with an Operator account
        res = self.client.post("/api/auth/login", json={
            "username": "operator1",
            "password": "operator123",
            "selected_role": "Engineer"
        })
        self.assertEqual(res.status_code, 400)
        detail = res.json().get("detail", "")
        self.assertIn("This account is not an Engineer account. Please choose the right role.", detail)

        # Trying to login as Admin with a Viewer account
        res2 = self.client.post("/api/auth/login", json={
            "username": "viewer1",
            "password": "viewer123",
            "selected_role": "Admin"
        })
        self.assertEqual(res2.status_code, 400)
        detail2 = res2.json().get("detail", "")
        self.assertIn("This account is not an Admin account. Please choose the right role.", detail2)

    def test_05_wrong_password_rejected(self):
        """Plain error message for wrong password."""
        res = self.client.post("/api/auth/login", json={
            "username": "operator1",
            "password": "incorrect_password",
            "selected_role": "Operator"
        })
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.json().get("detail"), "Wrong username or password")

    def test_06_viewer_role_write_forbidden(self):
        """Rule 1.7: Viewer role receives 403 Forbidden on write operations."""
        # Login as viewer to obtain token
        login_res = self.client.post("/api/auth/login", json={
            "username": "viewer1",
            "password": "viewer123",
            "selected_role": "Viewer"
        })
        token = login_res.json()["token"]
        auth_header = {"Authorization": f"Bearer {token}"}

        # Attempt to trigger burst (Operator/Admin only)
        burst_res = self.client.post("/api/simulation/burst/trigger", json={"mode": "random"}, headers=auth_header)
        self.assertEqual(burst_res.status_code, 403)
        self.assertIn("Access forbidden", burst_res.json().get("detail", ""))

        # Attempt to activate network (Admin/Operator only)
        act_res = self.client.post("/api/networks/net1/activate", headers=auth_header)
        self.assertEqual(act_res.status_code, 403)
        self.assertIn("Access forbidden", act_res.json().get("detail", ""))

if __name__ == "__main__":
    unittest.main()
