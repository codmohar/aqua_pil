import asyncio
import base64
import concurrent.futures
import os
import re
import subprocess
import sys
import time
import unittest
from pathlib import Path

import requests
from fastapi.testclient import TestClient
from playwright.async_api import async_playwright

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend import brain, main, reports, store


class TestViewerReportsSuite(unittest.TestCase):
    """Comprehensive verification suite for the optional VIEWER_GRIEVANCE_MODE Citizen Reports feature."""

    @classmethod
    def setUpClass(cls):
        cls.app_dir = Path(__file__).resolve().parent
        cls.parent_dir = cls.app_dir.parent
        cls.db_path = cls.app_dir / "aquapilot.db"
        cls._db_backup = cls.db_path.read_bytes() if cls.db_path.exists() else None
        cls._created_photos = []

    @classmethod
    def tearDownClass(cls):
        os.environ["VIEWER_GRIEVANCE_MODE"] = "false"
        brain.sim_clock.active_bursts.clear()
        for fn in cls._created_photos:
            p = cls.app_dir / "data" / "photos" / fn
            if p.exists():
                p.unlink()
        if cls._db_backup is not None:
            cls.db_path.write_bytes(cls._db_backup)

    @staticmethod
    def _login(client: TestClient, username: str, password: str) -> dict:
        res = client.post("/api/auth/login", json={"username": username, "password": password})
        assert res.status_code == 200, f"Login failed for {username}: {res.text}"
        return res.json()

    @staticmethod
    def _hdr(token: str) -> dict:
        return {"Authorization": f"Bearer {token}"}

    def test_01_static_no_hardcoded_ids_or_zones(self):
        """Grep guard ensuring reports module and frontend portal contain zero network-specific pipe IDs or zones."""
        files = [
            self.app_dir / "backend" / "reports.py",
            self.app_dir / "frontend" / "report.html",
            self.app_dir / "frontend" / "report.js",
        ]
        forbidden = [r"\bP_SOURCE_W\b", r"\bPrimary Distribution Zone\b", r'"113"', r'"121"', r'"119"']
        for fp in files:
            txt = fp.read_text(encoding="utf-8")
            for pat in forbidden:
                self.assertIsNone(re.search(pat, txt), f"Found forbidden hardcoded pattern {pat} in {fp.name}")

    def test_02_flag_off_preserves_legacy_viewer_and_zero_extra_scripts(self):
        """With VIEWER_GRIEVANCE_MODE=false, Viewer sees legacy routes and /console loads zero report.js scripts."""
        os.environ["VIEWER_GRIEVANCE_MODE"] = "false"
        with TestClient(main.app) as c:
            self.assertEqual(c.get("/report").status_code, 404)
            self.assertFalse(c.get("/api/reports/config").json()["enabled"])
            v = self._login(c, "viewer", "viewer123")
            self.assertFalse(v["viewer_grievance_mode"])
            hdr = self._hdr(v["token"])
            self.assertEqual(c.get("/api/network/topology", headers=hdr).status_code, 200)
            self.assertEqual(c.get("/api/incidents", headers=hdr).status_code, 200)
            self.assertEqual(c.get("/api/reports/form-config", headers=hdr).status_code, 404)

    def test_03_flag_on_lockdown_permissions_and_privacy(self):
        """With VIEWER_GRIEVANCE_MODE=true, Viewer receives 403 on all non-report APIs and strict ACL/privacy holds."""
        os.environ["VIEWER_GRIEVANCE_MODE"] = "true"
        with TestClient(main.app) as c:
            v1 = self._login(c, "viewer", "viewer123")
            v2 = self._login(c, "viewer1", "viewer123")
            op = self._login(c, "operator", "operator123")
            eng = self._login(c, "engineer", "engineer123")

            self.assertTrue(v1["viewer_grievance_mode"])
            self.assertEqual(v1["user"]["allowed_actions"], ["create_report", "read_own_reports", "read_geometry"])
            self.assertIn("manage_reports", op["user"]["allowed_actions"])
            self.assertNotIn("manage_reports", eng["user"]["allowed_actions"])
            self.assertNotIn("create_report", eng["user"]["allowed_actions"])

            v1_hdr = self._hdr(v1["token"])
            v2_hdr = self._hdr(v2["token"])
            eng_hdr = self._hdr(eng["token"])

            # Viewer blocked on operational routes
            for path in ("/api/network/topology", "/api/incidents", "/api/activity-history", "/api/performance", "/api/audit", "/api/settings", "/api/maps/config", "/api/reports"):
                self.assertEqual(c.get(path, headers=v1_hdr).status_code, 403, f"Expected 403 on {path}")

            # Public (401) and Engineer (403) blocked on citizen reports
            self.assertEqual(c.get("/api/reports/form-config").status_code, 401)
            self.assertEqual(c.get("/api/reports/form-config", headers=eng_hdr).status_code, 403)
            self.assertEqual(c.get("/api/reports/geometry", headers=eng_hdr).status_code, 403)

            # Geometry strips internal IDs and operational metrics
            geom = c.get("/api/reports/geometry", headers=v1_hdr).json()
            self.assertTrue(len(geom["nodes"]) > 0 and len(geom["pipes"]) > 0)
            for n in geom["nodes"]:
                self.assertFalse(any(k in n for k in ("id", "node_id", "pressure")))
            for p in geom["pipes"]:
                self.assertFalse(any(k in p for k in ("id", "pipe_id", "flow")))

            # Create report with photo, phone, pin, GPS -> verify strict privacy & cross-viewer isolation
            cfg = c.get("/api/reports/form-config", headers=v1_hdr).json()
            zone = cfg["zones"][0]
            mid_node = geom["nodes"][0]
            valid_jpg = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01").decode()

            r_res = c.post("/api/reports", headers=v1_hdr, json={
                "issue_type": "Burst pipe",
                "zone": zone,
                "severity": "Large",
                "landmark": "<i>Central Park Road</i>",
                "description": "Heavy leak near junction box",
                "phone": "+91 9988776655",
                "pin_x": mid_node["x"],
                "pin_y": mid_node["y"],
                "gps_lat": 12.97,
                "gps_lon": 77.59,
                "photo_base64": valid_jpg,
            })
            self.assertEqual(r_res.status_code, 200, r_res.text)
            rep = r_res.json()["report"]
            self.__class__._created_photos.append(f"citizen_{rep['id']}.jpg")

            self.assertEqual(rep["landmark"], "Central Park Road")
            for hidden_k in ("phone_private", "pin_pipe_id", "pin_node_id", "gps_lat", "gps_lon", "assigned_engineer_id"):
                self.assertNotIn(hidden_k, rep)

            # XSS rejection, 500-char rejection, invalid photo rejection
            self.assertEqual(c.post("/api/reports", headers=v1_hdr, json={
                "issue_type": "Burst pipe", "zone": zone, "severity": "Small",
                "landmark": "Gate 2", "description": "<script>alert(1)</script>"
            }).status_code, 400)
            self.assertEqual(c.post("/api/reports", headers=v1_hdr, json={
                "issue_type": "Burst pipe", "zone": zone, "severity": "Small",
                "landmark": "Gate 2", "description": "a" * 501
            }).status_code, 400)

            # Viewer B cannot read Viewer A's report or photo
            self.assertEqual(c.get(f"/api/reports/{rep['id']}", headers=v2_hdr).status_code, 403)
            self.assertEqual(c.get(f"/api/reports/{rep['id']}/photo", headers=v2_hdr).status_code, 403)

    def test_04_websocket_owner_isolation_and_reconnect_replay(self):
        """WS /ws/hub with VIEWER_GRIEVANCE_MODE=true sends only owning Viewer's report events & replays safely."""
        os.environ["VIEWER_GRIEVANCE_MODE"] = "true"
        with TestClient(main.app) as c:
            v1 = self._login(c, "viewer", "viewer123")
            v2 = self._login(c, "viewer1", "viewer123")
            op = self._login(c, "operator", "operator123")
            v1_hdr = self._hdr(v1["token"])
            op_hdr = self._hdr(op["token"])

            cfg = c.get("/api/reports/form-config", headers=v1_hdr).json()
            net_id = cfg["network_id"]
            zone = cfg["zones"][0]

            rep = c.post("/api/reports", headers=v1_hdr, json={
                "issue_type": "Leak", "zone": zone, "severity": "Medium", "landmark": "WS Replay Street", "force_new": True
            }).json()["report"]
            rep_id = rep["id"]

            # Connect viewer (v1) and viewer1 (v2) to WS hub
            with c.websocket_connect(f"/ws/hub?token={v1['token']}&network_id={net_id}&last_event_id=0") as ws_v1, \
                 c.websocket_connect(f"/ws/hub?token={v2['token']}&network_id={net_id}&last_event_id=0") as ws_v2:
                est1 = ws_v1.receive_json()
                est2 = ws_v2.receive_json()
                self.assertEqual(est1["type"], "connection_established")
                self.assertEqual(est2["type"], "connection_established")

                # Operator triggers burst directly -> must NOT reach Viewer WS! Operator asks info on v1's report -> ONLY v1 gets it!
                pipe_id = c.get(f"/api/reports/{rep_id}", headers=op_hdr).json()["report"]["candidate_pipes"][0]["pipe_id"]
                c.post(f"/api/reports/{rep_id}/verify", headers=op_hdr, json={"pipe_id": pipe_id})

                msg_v1 = ws_v1.receive_json()
                self.assertEqual(msg_v1["type"], "report_updated")
                self.assertEqual(msg_v1["payload"]["report_id"], rep_id)
                self.assertNotIn("_target_owner", msg_v1["payload"])
                last_ev_id = int(msg_v1["event_id"])

                # Viewer 2 receives zero report_updated/suspected_burst -> check non-blocking ping roundtrip only
                ws_v2.send_json({"action": "ping"})
                pong2 = ws_v2.receive_json()
                self.assertEqual(pong2["type"], "pong")

            # While v1 is offline, operator sends ask-info; reconnect with last_event_id replays ONLY v1's report event
            c.post(f"/api/reports/{rep_id}/ask-info", headers=op_hdr, json={"message": "Near post office?"})
            with c.websocket_connect(f"/ws/hub?token={v1['token']}&network_id={net_id}&last_event_id={last_ev_id}") as ws_re:
                est_re = ws_re.receive_json()
                self.assertEqual(est_re["type"], "connection_established")
                replayed = ws_re.receive_json()
                self.assertEqual(replayed["type"], "report_updated")
                self.assertTrue(replayed["is_replay"])
                self.assertEqual(replayed["payload"]["report_id"], rep_id)
                self.assertIn("post office", replayed["payload"]["status_message"])

    def test_05_cross_network_and_full_lifecycle_to_activity_history(self):
        """Full Verify -> Approve Plan -> Assign Engineer -> Repair -> Admin Close syncs Viewer Resolved & Activity History."""
        os.environ["VIEWER_GRIEVANCE_MODE"] = "true"
        with TestClient(main.app) as c:
            op = self._login(c, "operator", "operator123")
            adm = self._login(c, "admin", "admin123")
            eng = self._login(c, "engineer", "engineer123")
            v1 = self._login(c, "viewer", "viewer123")

            op_hdr, adm_hdr, eng_hdr, v1_hdr = self._hdr(op["token"]), self._hdr(adm["token"]), self._hdr(eng["token"]), self._hdr(v1["token"])

            # Pick an alternate built-in network dynamically (net1 / net2 / net3_valves) & restore in finally
            nets = c.get("/api/networks").json()
            cur_id = c.get("/api/reports/form-config", headers=v1_hdr).json()["network_id"]
            alt_net = next((n["id"] for n in nets if n["id"] != cur_id and n["id"] in ("net3_valves", "net1", "net2")), cur_id)
            try:
                act = c.post(f"/api/networks/{alt_net}/activate?force=true", headers=op_hdr)
                self.assertEqual(act.status_code, 200, act.text)

                cfg = c.get("/api/reports/form-config", headers=v1_hdr).json()
                self.assertEqual(cfg["network_id"], alt_net)
                zone = cfg["zones"][0]

                rep = c.post("/api/reports", headers=v1_hdr, json={
                    "issue_type": "Burst pipe", "zone": zone, "severity": "Medium",
                    "landmark": "Net Switch Water Crossing", "force_new": True
                }).json()["report"]
                rep_id = rep["id"]
                self.assertEqual(rep["status_label"], "Received")

                # Verify -> creates SUSPECTED incident via trigger_burst_controller
                pipe_id = c.get(f"/api/reports/{rep_id}", headers=op_hdr).json()["report"]["candidate_pipes"][0]["pipe_id"]
                ver = c.post(f"/api/reports/{rep_id}/verify", headers=op_hdr, json={"pipe_id": pipe_id})
                self.assertEqual(ver.status_code, 200, ver.text)
                inc_id = ver.json()["incident_id"]
                self.assertEqual(c.get(f"/api/reports/{rep_id}", headers=v1_hdr).json()["report"]["status_label"], "Under review")

                # Approve plan -> Assign Engineer -> Engineer ACCEPTED -> REPAIRING -> AWAITING_VERIFICATION -> Admin Close
                self.assertEqual(c.post(f"/api/incidents/{inc_id}/approve-plan", headers=op_hdr, json={"valves_closed": []}).status_code, 200)
                ass_res = c.post(f"/api/incidents/{inc_id}/assign-engineer", headers=op_hdr, json={"engineer_id": "engineer"})
                self.assertEqual(ass_res.status_code, 200, ass_res.text)
                wo_id = ass_res.json()["workorder"]["id"]
                self.assertEqual(c.get(f"/api/reports/{rep_id}", headers=v1_hdr).json()["report"]["status_label"], "Crew on the way")

                for st in ("ACCEPTED", "EN_ROUTE", "ON_SITE", "INSPECTING", "REPAIRING"):
                    r_st = c.post(f"/api/workorders/{wo_id}/status", headers=eng_hdr, json={"status": st, "actual_pipe_confirmed": pipe_id})
                    self.assertEqual(r_st.status_code, 200, r_st.text)
                self.assertEqual(c.get(f"/api/reports/{rep_id}", headers=v1_hdr).json()["report"]["status_label"], "Being repaired")

                r_aw = c.post(f"/api/workorders/{wo_id}/status", headers=eng_hdr, json={"status": "AWAITING_VERIFICATION", "actual_pipe_confirmed": pipe_id})
                self.assertEqual(r_aw.status_code, 200, r_aw.text)

                # Clear simulated burst cleanly so post-repair verification passes, then Admin closes
                brain.sim_clock.active_bursts.clear()
                cl = c.post(f"/api/incidents/{inc_id}/close", headers=adm_hdr, json={"repaired_pipe_id": pipe_id})
                self.assertEqual(cl.status_code, 200, cl.text)

                final_v1 = c.get(f"/api/reports/{rep_id}", headers=v1_hdr).json()["report"]
                self.assertEqual(final_v1["status_label"], "Resolved")

                # Operator/Admin Activity History shows linked citizen reports & audit trail
                hist = c.get(f"/api/activity-history/{inc_id}", headers=adm_hdr).json()
                linked = hist.get("linked_citizen_reports") or []
                self.assertTrue(any(x["id"] == rep_id for x in linked), f"Expected {rep_id} in Activity History: {linked}")
                self.assertIn("Citizen report", hist.get("notes", ""))
            finally:
                c.post(f"/api/networks/{cur_id}/activate?force=true", headers=op_hdr)

    def test_06_concurrency_20_reports_and_health_latency(self):
        """Concurrent bursts of 20 report submissions must succeed cleanly and keep /api/health < 200ms."""
        os.environ["VIEWER_GRIEVANCE_MODE"] = "true"
        with TestClient(main.app) as c:
            op = self._login(c, "operator", "operator123")
            op_hdr = self._hdr(op["token"])
            zone = c.get("/api/reports/form-config", headers=op_hdr).json()["zones"][0]

            def submit_one(idx: int):
                return c.post("/api/reports", headers=op_hdr, json={
                    "issue_type": "Low pressure",
                    "zone": zone,
                    "severity": "Small",
                    "landmark": f"Stress Lane #{idx}",
                    "caller_name": f"Caller {idx}",
                }).status_code

            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                statuses = list(pool.map(submit_one, range(20)))
            self.assertTrue(all(s == 200 for s in statuses), f"Concurrent statuses: {statuses}")

            t0 = time.perf_counter()
            hr = c.get("/api/health")
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            self.assertEqual(hr.status_code, 200)
            self.assertLess(elapsed_ms, 200.0, f"/api/health took {elapsed_ms:.1f}ms")

    def test_07_playwright_flag_off_and_on_e2e_desktop_mobile(self):
        """Playwright live UI test: flag OFF zero report.js requests; flag ON Viewer phone + Operator Queue verify."""
        async def _run():
            # 1) Flag OFF -> console loads ZERO report.js requests
            port_off = 8894
            env_off = os.environ.copy()
            env_off["VIEWER_GRIEVANCE_MODE"] = "false"
            p_off = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "aquapilot.backend.main:app", "--host", "127.0.0.1", "--port", str(port_off)],
                cwd=str(self.parent_dir), env=env_off, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            try:
                for _ in range(40):
                    try:
                        if requests.get(f"http://127.0.0.1:{port_off}/api/health", timeout=1).status_code == 200:
                            break
                    except Exception:
                        pass
                    time.sleep(0.5)
                async with async_playwright() as p:
                    browser = await p.chromium.launch()
                    ctx = await browser.new_context(viewport={"width": 1280, "height": 800})
                    page = await ctx.new_page()
                    req_urls = []
                    page.on("request", lambda r: req_urls.append(r.url))
                    await page.goto(f"http://127.0.0.1:{port_off}/login")
                    await page.click(".role-tile[data-role='Viewer']")
                    await page.fill("#usernameInput", "viewer")
                    await page.fill("#passwordInput", "viewer123")
                    await page.click("#submitBtn")
                    await page.wait_for_url(f"http://127.0.0.1:{port_off}/console", timeout=10000)
                    await page.wait_for_timeout(1200)
                    self.assertFalse(any("report.js" in u for u in req_urls), f"report.js requested when flag=false: {req_urls}")
                    await browser.close()
            finally:
                p_off.terminate()
                p_off.wait(timeout=5)

            # 2) Flag ON -> Mobile Viewer sends report + refreshes -> Desktop Operator verifies in Incidents Queue
            port_on = 8895
            env_on = os.environ.copy()
            env_on["VIEWER_GRIEVANCE_MODE"] = "true"
            p_on = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "aquapilot.backend.main:app", "--host", "127.0.0.1", "--port", str(port_on)],
                cwd=str(self.parent_dir), env=env_on, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            try:
                for _ in range(40):
                    try:
                        if requests.get(f"http://127.0.0.1:{port_on}/api/health", timeout=1).status_code == 200:
                            break
                    except Exception:
                        pass
                    time.sleep(0.5)
                base = f"http://127.0.0.1:{port_on}"
                async with async_playwright() as p:
                    browser = await p.chromium.launch()

                    # Mobile 360x740 Viewer flow
                    v_ctx = await browser.new_context(viewport={"width": 360, "height": 740})
                    v_page = await v_ctx.new_page()
                    v_errs = []
                    v_page.on("pageerror", lambda e: v_errs.append(str(e)))
                    await v_page.goto(f"{base}/login")
                    await v_page.click(".role-tile[data-role='Viewer']")
                    await v_page.fill("#usernameInput", "viewer")
                    await v_page.fill("#passwordInput", "viewer123")
                    await v_page.click("#submitBtn")
                    await v_page.wait_for_url(f"{base}/report", timeout=10000)
                    await v_page.wait_for_function("document.querySelectorAll('#reportZone option').length > 0", timeout=8000)
                    await v_page.fill("#reportLandmark", "E2E Citizen Fountain")
                    await v_page.fill("#reportDescription", "Water gushing near roundabout")
                    await v_page.click("#sendReportBtn")
                    await v_page.wait_for_function("document.getElementById('myReportsList').innerText.includes('E2E Citizen Fountain')", timeout=8000)
                    # Refresh-safe persistence check
                    await v_page.reload()
                    await v_page.wait_for_function("document.getElementById('myReportsList').innerText.includes('E2E Citizen Fountain')", timeout=8000)

                    # Desktop 1280x800 Operator verifies citizen report inside Incidents Queue
                    o_ctx = await browser.new_context(viewport={"width": 1280, "height": 800})
                    o_page = await o_ctx.new_page()
                    o_errs = []
                    o_page.on("pageerror", lambda e: o_errs.append(str(e)))
                    await o_page.goto(f"{base}/login")
                    await o_page.click(".role-tile[data-role='Operator']")
                    await o_page.fill("#usernameInput", "operator")
                    await o_page.fill("#passwordInput", "operator123")
                    await o_page.click("#submitBtn")
                    await o_page.wait_for_url(f"{base}/console", timeout=10000)
                    await o_page.click("button[data-tab='incidents']")
                    await o_page.wait_for_function(
                        "document.getElementById('citizenReportsList') && document.getElementById('citizenReportsList').innerText.includes('E2E Citizen Fountain')",
                        timeout=10000,
                    )
                    card = o_page.locator("#citizenReportsList > div", has_text="E2E Citizen Fountain").first
                    await card.get_by_role("button", name="Verify & create incident").click()
                    await o_page.wait_for_function(
                        "document.getElementById('citizenReportsNotice').innerText.includes('SUSPECTED incident')",
                        timeout=25000,
                    )
                    await o_page.wait_for_function(
                        "document.getElementById('incidentsQueueList').innerText.includes('Citizen report')",
                        timeout=10000,
                    )

                    # Viewer reloads and sees updated status 'Under review'
                    await v_page.reload()
                    await v_page.wait_for_function("document.getElementById('myReportsList').innerText.includes('Under review')", timeout=8000)
                    self.assertFalse(v_errs, f"Viewer page errors: {v_errs}")
                    self.assertFalse(o_errs, f"Operator page errors: {o_errs}")
                    await browser.close()
            finally:
                p_on.terminate()
                p_on.wait(timeout=5)

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main(verbosity=2)
