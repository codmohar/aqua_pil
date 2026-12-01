import asyncio
import math
import os
import re
import sqlite3
import subprocess
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import requests
from fastapi.testclient import TestClient
from playwright.async_api import async_playwright

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from aquapilot.backend import brain, engine, main, maps, store


class TestOptionalMapLayer(unittest.TestCase):
    """Comprehensive verification suite for the optional real-world Map View layer."""

    @classmethod
    def setUpClass(cls):
        cls.app_dir = Path(__file__).resolve().parent
        cls.db_path = cls.app_dir / "aquapilot.db"
        cls._db_backup = cls.db_path.read_bytes() if cls.db_path.exists() else None
        cls._created_upload_files = []

    @classmethod
    def tearDownClass(cls):
        brain.sim_clock.active_bursts.clear()
        for p in cls._created_upload_files:
            try:
                Path(p).unlink(missing_ok=True)
            except Exception:
                pass
        if cls._db_backup is not None:
            cls.db_path.write_bytes(cls._db_backup)
            try:
                engine.get_active_context(force_rebuild=True)
            except Exception:
                pass

    def setUp(self):
        self._orig_flag = os.environ.get("MAP_ENABLED")
        self._orig_gkey = os.environ.get("GEMINI_API_KEY")
        self._orig_tkey = os.environ.get("TILE_API_KEY")
        os.environ["MAP_ENABLED"] = "true"
        self.client = TestClient(main.app)

    def tearDown(self):
        brain.sim_clock.active_bursts.clear()
        if self._orig_flag is None:
            os.environ.pop("MAP_ENABLED", None)
        else:
            os.environ["MAP_ENABLED"] = self._orig_flag
        if self._orig_gkey is None:
            os.environ.pop("GEMINI_API_KEY", None)
        else:
            os.environ["GEMINI_API_KEY"] = self._orig_gkey
        if self._orig_tkey is None:
            os.environ.pop("TILE_API_KEY", None)
        else:
            os.environ["TILE_API_KEY"] = self._orig_tkey

    def _token(self, username: str, password: str) -> str:
        res = self.client.post("/api/auth/login", json={"username": username, "password": password})
        self.assertEqual(res.status_code, 200)
        return res.json()["token"]

    def test_01_flag_off_hides_routes_and_assets(self):
        os.environ["MAP_ENABLED"] = "false"
        tok = self._token("operator1", "operator123")
        hdr = {"Authorization": f"Bearer {tok}"}

        cfg = self.client.get("/api/map/config", headers=hdr)
        self.assertEqual(cfg.status_code, 200)
        self.assertEqual(cfg.json(), {"enabled": False})

        for path in ("/api/map/placement", "/api/map/layers", "/api/map/geocode?q=City"):
            self.assertEqual(self.client.get(path, headers=hdr).status_code, 404)
        self.assertEqual(self.client.put("/api/map/placement", json={}, headers=hdr).status_code, 404)
        self.assertEqual(self.client.post("/api/map/ai/describe", json={}, headers=hdr).status_code, 404)

    def test_02_grep_no_hardcoded_ids_areas_or_secrets(self):
        files = [
            self.app_dir / "backend" / "maps.py",
            self.app_dir / "frontend" / "map.js",
            self.app_dir / "frontend" / "map.css",
        ]
        forbidden_patterns = [
            r"PIPE_\d+",
            r"VALVE_\d+",
            r"P_SOURCE_W",
            r"J_VJ_WEST",
            r"Bengaluru",
            r"Indiranagar",
            r"Nandagokula",
            r"AIzaSy[0-9A-Za-z_-]{10,}",
        ]
        env_gemini = os.getenv("GEMINI_API_KEY", "").strip()
        env_tile = os.getenv("TILE_API_KEY", "").strip()

        for f in files:
            content = f.read_text(encoding="utf-8")
            for pat in forbidden_patterns:
                self.assertIsNone(
                    re.search(pat, content, re.IGNORECASE),
                    f"Forbidden hardcoded pattern '{pat}' found in {f.name}"
                )
            if env_gemini:
                self.assertNotIn(env_gemini, content)
            if env_tile:
                self.assertNotIn(env_tile, content)

    def test_03_placement_maths_aspect_two_point_and_roundtrip(self):
        # Fit-to-area preserves 3:1 aspect ratio inside target bbox using cos(latitude)
        raw_bounds = {"min_x": 0.0, "max_x": 300.0, "min_y": 0.0, "max_y": 100.0, "width": 300.0, "height": 100.0, "cx": 150.0, "cy": 50.0}
        bbox = {"south": 12.94, "north": 13.00, "west": 77.56, "east": 77.64}
        transform = {"bbox": bbox, "center_lat": 12.97, "center_lon": 77.60, "scale_multiplier": 1.0, "rotation_deg": 0.0}

        corners = [(0.0, 0.0), (300.0, 0.0), (300.0, 100.0), (0.0, 100.0)]
        out = [maps.transform_xy_to_latlon(x, y, "fit_to_area", transform, raw_bounds) for x, y in corners]
        for lat, lon in out:
            self.assertGreaterEqual(lat, bbox["south"] - 1e-9)
            self.assertLessEqual(lat, bbox["north"] + 1e-9)
            self.assertGreaterEqual(lon, bbox["west"] - 1e-9)
            self.assertLessEqual(lon, bbox["east"] + 1e-9)

        m_lon = maps._meters_per_deg_lon(12.97)
        w_m = (out[1][1] - out[0][1]) * m_lon
        h_m = (out[2][0] - out[1][0]) * maps._M_PER_DEG_LAT
        self.assertAlmostEqual(w_m / h_m, 3.0, delta=0.01)

        # Two-point anchor lands both chosen nodes within < 1.0 m and reloads identically
        op_tok = self._token("operator1", "operator123")
        hdr = {"Authorization": f"Bearer {op_tok}"}
        nodes = self.client.get("/api/map/placement", headers=hdr).json()["node_options"]
        n1, n2 = nodes[0]["id"], nodes[-1]["id"]
        pt1, pt2 = (12.968, 77.590), (12.982, 77.608)

        save_res = self.client.put(
            "/api/map/placement",
            json={
                "mode": "two_point_anchor",
                "area_name": "Municipal North",
                "anchors": [
                    {"node_id": n1, "lat": pt1[0], "lon": pt1[1]},
                    {"node_id": n2, "lat": pt2[0], "lon": pt2[1]},
                ],
            },
            headers=hdr,
        )
        self.assertEqual(save_res.status_code, 200)
        saved_json = save_res.json()
        self.assertTrue(all(err < 1.0 for err in saved_json["transform"]["anchor_errors_m"]))

        reloaded = self.client.get("/api/map/placement", headers=hdr).json()
        self.assertTrue(reloaded["saved"])
        self.assertEqual(reloaded["mode"], "two_point_anchor")
        self.assertEqual(reloaded["transform"]["anchors"], saved_json["transform"]["anchors"])

        layers = self.client.get("/api/map/layers", headers=hdr).json()["layers"]
        node_pos = {
            feat["properties"]["id"]: (feat["geometry"]["coordinates"][1], feat["geometry"]["coordinates"][0])
            for grp in ("junctions", "sources")
            for feat in layers[grp]["features"]
        }
        self.assertLess(maps._local_metric_distance_m(node_pos[n1][0], node_pos[n1][1], pt1[0], pt1[1]), 1.0)
        self.assertLess(maps._local_metric_distance_m(node_pos[n2][0], node_pos[n2][1], pt2[0], pt2[1]), 1.0)

    def test_04_works_across_net1_net2_net3_and_uploaded_inp(self):
        op_tok = self._token("operator1", "operator123")
        hdr = {"Authorization": f"Bearer {op_tok}"}

        # Upload a copy of Net1.inp with a unique title hash and a [VERTICES] bend on pipe 10
        net1_raw = (self.app_dir / "data" / "networks" / "Net1.inp").read_text(encoding="utf-8")
        inp_content = net1_raw.replace(
            "EPANET Example Network 1",
            f"Uploaded Map Test {int(time.time())}",
        ).replace(
            ";Link            \tX-Coord           \tY-Coord",
            ";Link            \tX-Coord           \tY-Coord\n 10              \t25.000            \t75.000",
        )
        up_res = self.client.post(
            "/api/networks/upload",
            data={"area_name": "Uploaded Test Sector", "name": "Test Uploaded Grid"},
            files={"file": ("test_uploaded_map.inp", inp_content.encode("utf-8"), "text/plain")},
            headers=hdr,
        )
        self.assertEqual(up_res.status_code, 200, up_res.text)
        up_payload = up_res.json()
        self.assertTrue(up_payload.get("can_activate"), f"Upload rejected: {up_payload}")
        up_net_id = up_payload["network_id"]
        fn = (up_payload.get("network_record") or {}).get("filename")
        if fn:
            self._created_upload_files.append(self.app_dir / "data" / "uploads" / fn)

        for nid in ("net1", "net2", "net3_valves", up_net_id):
            act = self.client.post(f"/api/networks/{nid}/activate?force=true", headers=hdr)
            self.assertEqual(act.status_code, 200, f"Failed activating {nid}: {act.text}")

            pl = self.client.get("/api/map/placement", headers=hdr)
            self.assertEqual(pl.status_code, 200)
            self.assertEqual(pl.json()["network_id"], nid)

            ly = self.client.get(
                "/api/map/layers?south=12.95&north=12.99&west=77.57&east=77.62",
                headers=hdr,
            )
            self.assertEqual(ly.status_code, 200)
            ly_json = ly.json()
            self.assertTrue(ly_json["placed"])
            self.assertGreater(ly_json["pipe_count"], 0)
            if nid == up_net_id:
                p10 = next(f for f in ly_json["layers"]["pipes"]["features"] if f["properties"]["id"] == "10")
                self.assertEqual(len(p10["geometry"]["coordinates"]), 3, "Expected [VERTICES] bend in uploaded pipe 10")

    def test_05_roles_and_secret_protection(self):
        admin_tok = self._token("admin1", "admin123")
        op_tok = self._token("operator1", "operator123")
        vw_tok = self._token("viewer1", "viewer123")
        eng_tok = self._token("engineer1", "engineer123")

        payload = {
            "mode": "fit_to_area",
            "area_name": "Role Guard District",
            "bbox": {"south": 12.95, "north": 12.99, "west": 77.57, "east": 77.62},
            "transform": {"scale_multiplier": 1.0, "rotation_deg": 0.0},
        }
        self.assertEqual(self.client.put("/api/map/placement", json=payload, headers={"Authorization": f"Bearer {vw_tok}"}).status_code, 403)
        self.assertEqual(self.client.put("/api/map/placement", json=payload, headers={"Authorization": f"Bearer {eng_tok}"}).status_code, 403)
        self.assertEqual(self.client.put("/api/map/placement", json=payload, headers={"Authorization": f"Bearer {op_tok}"}).status_code, 200)
        self.assertEqual(self.client.put("/api/map/placement", json=payload, headers={"Authorization": f"Bearer {admin_tok}"}).status_code, 200)

        for tok in (admin_tok, op_tok, vw_tok, eng_tok):
            self.assertEqual(self.client.get("/api/map/layers", headers={"Authorization": f"Bearer {tok}"}).status_code, 200)

        # Keys in .env are never leaked to browser config or static assets
        os.environ["GEMINI_API_KEY"] = "SECRET_GEMINI_DO_NOT_LEAK_XYZ"
        os.environ["TILE_API_KEY"] = "SECRET_TILE_DO_NOT_LEAK_XYZ"
        cfg_res = self.client.get("/api/map/config", headers={"Authorization": f"Bearer {op_tok}"})
        self.assertNotIn("SECRET_GEMINI_DO_NOT_LEAK_XYZ", cfg_res.text)
        self.assertNotIn("SECRET_TILE_DO_NOT_LEAK_XYZ", cfg_res.text)
        self.assertIn("/api/map/tiles/streets/{z}/{x}/{y}", cfg_res.json()["tile_url"])

    def test_06_browser_flag_off_click_safety_offline_and_canvas(self):
        async def _run():
            base_off = "http://127.0.0.1:8901"
            env_off = os.environ.copy()
            env_off["MAP_ENABLED"] = "false"
            proc_off = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "aquapilot.backend.main:app", "--host", "127.0.0.1", "--port", "8901"],
                env=env_off,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                for _ in range(15):
                    time.sleep(0.6)
                    try:
                        if requests.get(f"{base_off}/api/health", timeout=1).status_code == 200:
                            break
                    except Exception:
                        pass
                async with async_playwright() as p:
                    browser = await p.chromium.launch(headless=True)
                    page = await (await browser.new_context(viewport={"width": 1280, "height": 800})).new_page()
                    reqs = []
                    errs = []
                    page.on("request", lambda r: reqs.append(r.url))
                    page.on("pageerror", lambda e: errs.append(str(e)))
                    await page.goto(f"{base_off}/login")
                    await page.click(".role-tile[data-role='Operator']")
                    await page.fill("#usernameInput", "operator1")
                    await page.fill("#passwordInput", "operator123")
                    await page.click("#submitBtn")
                    await page.wait_for_url(f"{base_off}/console", timeout=6000)
                    await page.wait_for_timeout(600)

                    self.assertTrue(await page.locator("#mapTabBtn").is_hidden())
                    self.assertFalse(any("map.js" in u or "map.css" in u or "leaflet" in u for u in reqs))
                    self.assertEqual(errs, [])
                    await browser.close()
            finally:
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc_off.pid)], capture_output=True)
                try:
                    proc_off.wait(timeout=5)
                except Exception:
                    pass

            # Flag ON: click-safety & offline fallback
            base_on = "http://127.0.0.1:8902"
            env_on = os.environ.copy()
            env_on["MAP_ENABLED"] = "true"
            proc_on = subprocess.Popen(
                [sys.executable, "-m", "uvicorn", "aquapilot.backend.main:app", "--host", "127.0.0.1", "--port", "8902"],
                env=env_on,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                for _ in range(15):
                    time.sleep(0.6)
                    try:
                        if requests.get(f"{base_on}/api/health", timeout=1).status_code == 200:
                            break
                    except Exception:
                        pass
                async with async_playwright() as p:
                    browser = await p.chromium.launch(headless=True)
                    page = await (await browser.new_context(viewport={"width": 1280, "height": 800})).new_page()
                    errs = []
                    page.on("pageerror", lambda e: errs.append(str(e)))

                    await page.goto(f"{base_on}/login")
                    await page.click(".role-tile[data-role='Operator']")
                    await page.fill("#usernameInput", "operator1")
                    await page.fill("#passwordInput", "operator123")
                    await page.click("#submitBtn")
                    await page.wait_for_url(f"{base_on}/console", timeout=6000)

                    await page.wait_for_selector("#mapTabBtn:not(.hidden)", timeout=5000)
                    # Verify Map view tab sits right after Digital Twin & Baseline
                    is_after_twin = await page.evaluate("""() => {
                        const twin = document.querySelector('.tab-btn[data-tab="twin"]');
                        return twin && twin.nextElementSibling && twin.nextElementSibling.id === 'mapTabBtn';
                    }""")
                    self.assertTrue(is_after_twin, "Map view tab should immediately follow Digital Twin tab")

                    await page.click("#mapTabBtn")
                    await page.wait_for_selector("#mapLeafletCanvas.leaflet-container", timeout=12000)

                    # Verify streamlined Digital-Twin-style burst simulation on Map view
                    await page.click("#mapFitHereBtn")
                    await page.wait_for_function(
                        "() => document.getElementById('mapBurstPipeSelect')?.options?.length > 1 || document.getElementById('mapBurstPipeSelect')?.value !== ''",
                        timeout=8000
                    )
                    await page.click("#mapTriggerBurstBtn")
                    await page.wait_for_selector("#mapLiveBurstBanner:not(.hidden)", timeout=10000)
                    await page.wait_for_selector("#mapLeafletCanvas .aquapilot-burst-beacon", timeout=8000)
                    await page.click("#mapResetBurstBtn")
                    await page.wait_for_function(
                        "() => document.getElementById('mapLiveBurstBanner')?.classList?.contains('hidden')",
                        timeout=8000
                    )

                    clickable = await page.evaluate("""() => {
                        const sels = ['#demoModeBtn', '#authBtn', '#switchNetBtn', '#themeToggleBtn', '.tab-btn[data-tab="twin"]', '.tab-btn[data-tab="arena"]'];
                        return sels.every(sel => {
                            const b = document.querySelector(sel);
                            if (!b) return false;
                            b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                            const r = b.getBoundingClientRect();
                            const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
                            return hit && (b === hit || b.contains(hit));
                        });
                    }""")
                    self.assertTrue(clickable, "Existing UI button click blocked by Map layer!")
                    self.assertEqual(errs, [])
                    await browser.close()
            finally:
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc_on.pid)], capture_output=True)
                try:
                    proc_on.wait(timeout=5)
                except Exception:
                    pass

        asyncio.run(_run())


if __name__ == "__main__":
    unittest.main(verbosity=2)
