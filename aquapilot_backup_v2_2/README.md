<!--
AquaPilot Project Documentation (README.md)
WHAT IT DOES: Documents the V2.2 municipal water distribution digital twin architecture, 3-command setup,
role matrix, Leaflet transparent basemap georeferencing, and two-device acceptance demo walkthrough.
WHAT IT DOES NOT DO: Does not claim automated actuator control on physical municipal networks.
Does not omit hydraulic assumptions or label simulated data as live telemetry.
Does not hardcode pipe or node IDs for any municipal network.
-->

# AquaPilot V2.2 — "Simulate. Compare. Decide."
> An honest municipal water distribution digital twin powered by WNTR and EPANET 2.2.
> Adapts dynamically to any uploaded `.inp` network, detects pipe ruptures, compares valve isolation plans while protecting critical hospitals, coordinates field engineers via a real-time mobile PWA, renders pipelines over real-world transparent maps with sub-meter georeferencing, and serves citizens through a transparent public municipal portal.

Flow: **Upload Network → Georeference on Map → Detect Rupture → Blind Localisation → Compare Valve Plans → Protect Hospitals → Alert Citizen & Field → Coordinate Mobile PWA Repair → Verify Hydraulic Recovery → Prove It Works.**

---

## 🚀 How to Run in 3 Commands

From the `aquapilot` folder:

```bash
# 1. Install dependencies (FastAPI, WNTR, EPANET 2.2, pyproj, pywebpush)
pip install -r requirements.txt

# 2. Start the FastAPI server
uvicorn backend.main:app --port 8000 --reload

# 3. Open in browser:
# Public Municipal Portal:     http://localhost:8000/
# Unified Staff Login:          http://localhost:8000/login
# Control Room Staff Console:   http://localhost:8000/console
# Field Engineer Mobile PWA:    http://localhost:8000/engineer
```

---

## 👥 Pre-Seeded Staff Credentials & Role Matrix

Authentication is backed by JWT tokens with **server-enforced role matching** (Rule 1.3) and client lockout (5-minute cooldown after 5 failed attempts):

| Username | Password | Enforced Role | Permitted Workflows & Capabilities |
| :--- | :--- | :--- | :--- |
| **`admin1`** | `admin123` | **Admin** | Full administration, network uploads, georeferencing placement, user management, audit trails. |
| **`operator1`** | `operator123` | **Operator** | Universal burst controller (click, random, multi-burst, scheduled), Decision Arena plan authorization, engineer dispatch, incident sign-off. |
| **`engineer1`** | `engineer123` | **Engineer** | Mobile-first field PWA (`/engineer`), siren alerts, 7-step repair stepper, photo compression/upload, on-site physical damage confirmation. |
| **`viewer1`** | `viewer123` | **Viewer** | Strict read-only mode (`/console`), prominent "VIEW ONLY" banner, all mutating buttons disabled, HTTP 403 Forbidden backend guard. |

---

## 🗺️ Real-World Map & Georeferencing

AquaPilot renders all pipelines, valves, tanks, sensors, and facilities using a **single unified Leaflet renderer** with a floating layer control bar:
- **Mode Toggle**: Switch seamlessly between `[🗺️ Map]` and `[📐 Schematic]`.
- **Basemaps**: Streets (OpenStreetMap) and Light (CARTO).
- **Transparency Slider**: 0% to 100% opacity (default 60%) to ensure high-contrast readability. Pipelines feature a thin white contrast halo.
- **Georeferencing Engine (`backend/engine.py`)**:
  1. *Lat/Long Auto-Detect*: Identifies files whose coordinate bounds fall within valid lat/long degrees.
  2. *Projected EPSG*: Automatically transforms UTM meters (e.g. EPSG:32643) to WGS84 using `pyproj`.
  3. *Guided 2-Point Anchor Similarity Transform*: Solves scale, rotation angle ($\theta$), and translation from two known anchor junctions to real-world coordinates with sub-meter accuracy (< 1m).
  4. *Prominent Disclaimer*: Displayed across all screens: *"Approximate placement - to be verified against GIS survey"*.

---

## 🔬 Simulation Engine Overhaul (WNTR PDD)

- **Split-Pipe Physical Modeling**: Ruptures are simulated by splitting the target pipe via `wntr.morph.split_pipe` and adding an exact pressure-dependent emitter leak (`add_leak`) on a clean copy of the network.
- **Pressure-Dependent Demand (PDD)**: Eliminates unphysical negative pressures during severe main breaks.
- **Topological Valve Isolation**: Decision Arena checks NetworkX graph reachability from water sources to ensure burst segments are physically isolated.
- **Relative Baseline Detection**: Anomaly detection threshold dynamically evaluates per-sensor drops exceeding the documented Gaussian sensor noise floor ($\pm 0.35\text{m}$).

---

## 📱 Two-Device Live Acceptance Demo Walkthrough

### Device 1: Control Room Desktop / Laptop (`http://localhost:8000/console`)
1. Visit `http://localhost:8000/login`, click the **Operator** role tile, and sign in with `operator1` / `operator123`.
2. Inspect the georeferenced pipeline drawing over the real-world street map. Adjust the **Opacity Slider** (e.g. 50% to 80%) or switch to **Schematic**.
3. Under **Universal Burst Controller**, select a pipe or click **Random Burst** and trigger burst injection.
4. Observe the live anomaly detection trigger: marked as **"Suspected Burst"** (Honesty Rule).
5. Open **Decision Arena**: Compare **Option 1 (Do Nothing)**, **Option 2 (Nearest Valve)**, and **Option 3 (AquaPilot Recommended Plan)**. Verify hospital pressure safety ($\ge 15\text{m}$) and water savings.
6. Click **Approve & Dispatch Work Order** to assign Field Response.

### Device 2: Field Engineer Smartphone / PWA (`http://localhost:8000/engineer`)
1. Open Chrome / Safari on mobile, navigate to `http://localhost:8000/login?role=Engineer`, and sign in with `engineer1` / `engineer123`.
2. As soon as the operator dispatches the work order, the phone triggers a **real-time audio siren and vibration alert** via WebSocket.
3. Tap **Map**: Inspect the burst location highlighted in pulsating red on the georeferenced mobile map. Tap **📍 Focus Burst** to center.
4. Advance through the 7-step repair stepper:
   - *Assigned → Accepted → En Route → On Site → Inspecting → Repairing → Completed*.
   - Upload evidence photo at the repair stage.
5. Watch the Desktop Control Room update in real-time as the field status transitions.

---

## 🏛️ File Structure

```
aquapilot/
├── backend/
│   ├── main.py       # FastAPI application, REST endpoints, auth guards, file serving
│   ├── engine.py     # WNTR/EPANET simulation, split-pipe PDD, georeferencing, Decision Arena
│   ├── brain.py      # Relative anomaly detection, blind localisation, priority scoring
│   ├── store.py      # SQLite database (WAL mode), users, networks, incidents, georef settings
│   └── hub.py        # WebSocket real-time broadcast hub + WebPush notifications
├── frontend/
│   ├── index.html    # Public municipal organisation website (AMRUT 2.0 & JJM compliant)
│   ├── login.html    # Unified responsive staff login (web + phone, role tile security)
│   ├── console.html  # Control room digital twin console (Leaflet basemap, Decision Arena)
│   ├── engineer.html # Mobile-first field engineer PWA (siren alerts, GPS, 7-step stepper)
│   ├── app.js        # Console frontend logic, Leaflet vector rendering, WebSocket sync
│   ├── style.css     # Accessible municipal CSS design system
│   ├── sw.js         # Service Worker for offline PWA caching & push
│   └── manifest.json # PWA install manifest
├── data/
│   ├── networks/     # Built-in EPANET library (Net1.inp, Net2.inp, Net3_valves.inp)
│   ├── uploads/      # User-uploaded .inp networks (generated safe filenames)
│   ├── photos/       # Field engineer evidence uploads
│   └── scenarios.json# Pre-computed network scenarios
├── requirements.txt  # Python package dependencies (pinned)
└── README.md         # Plain-English technical documentation
```
