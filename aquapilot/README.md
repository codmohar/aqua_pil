<!--
AquaPilot Project Documentation (README.md)
WHAT IT DOES: Documents the municipal water distribution digital twin architecture, 3-command setup,
role matrix, native SVG schematic renderer, and two-device acceptance demo walkthrough.
WHAT IT DOES NOT DO: Does not claim automated actuator control on physical municipal networks.
Does not omit hydraulic assumptions or label simulated data as live telemetry.
Does not hardcode pipe or node IDs for any municipal network.
-->

# AquaPilot — "Simulate. Compare. Decide."
> An honest municipal water distribution digital twin powered by WNTR and EPANET 2.2.
> Adapts dynamically to any uploaded `.inp` network, detects pipe ruptures, compares valve isolation plans while protecting critical hospitals, coordinates field engineers via a real-time mobile PWA, renders pipeline topology using high-performance responsive SVG, and serves citizens through a transparent public municipal portal.

Flow: **Upload Network → Render Clean SVG Topology → Detect Rupture → Blind Localisation → Compare Valve Plans → Protect Hospitals → Alert Citizen & Field → Coordinate Mobile PWA Repair → Verify Hydraulic Recovery → Close Incident.**

---

## 🚀 How to Run in 3 Commands

From the `aquapilot` folder:

```bash
# 1. Install dependencies (FastAPI, WNTR, EPANET 2.2, pywebpush)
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

Authentication is backed by JWT tokens with **server-enforced role matching** (Rule 1.3) and client lockout:

| Username | Password | Enforced Role | Permitted Workflows & Capabilities |
| :--- | :--- | :--- | :--- |
| **`admin1`** | `admin123` | **Admin** | Full administration, network uploads & activation, user management, system parameters, audit trails. |
| **`operator1`** | `operator123` | **Operator** | Universal burst controller (click-to-burst, random, multi-burst, scheduled), Decision Arena plan authorization, engineer dispatch, incident verification & sign-off. |
| **`engineer1`** | `engineer123` | **Engineer** | Mobile-first field PWA (`/engineer`), siren alerts, 7-step repair stepper, photo upload, on-site physical damage confirmation (`Completed` triggers operator closure). |
| **`viewer1`** | `viewer123` | **Viewer** | Strict read-only mode (`/console`), prominent "VIEW ONLY" banner, mutating buttons disabled, HTTP 403 Forbidden backend guard. |
| **Public** | *(No login)* | **Citizen** | Public notices, water supply schedules, outage alerts, and public complaint submission (`/`). |

---

## 🎨 Clean SVG Network Renderer (Map Removal Recovery)

In this recovery release, the third-party GIS map overlay (Leaflet, external tile servers, EPSG projections, pyproj, and transparency sliders) has been **completely removed**. It has been replaced by a lightweight, zero-dependency, ultra-reliable **native SVG network renderer**:
- **Zero External Network Dependencies**: Operates 100% offline without failing on missing tile servers or CDN blocks.
- **Auto-Fit & Responsive Scaling**: Dynamically centers and scales any network coordinates to the viewport with zoom & pan controls (`[+]`, `[-]`, `[Reset View]`).
- **Interactive Pipe & Node Selection**: Hover tooltips show pipe ID, diameter, and baseline flow; click selects pipe for burst simulation.
- **Visual Status Layers**:
  - Nominal pipelines (cool slate / blue).
  - Ruptured / leaking pipe highlighted in pulsating red.
  - Closed isolation valves marked with red crosses.
  - Tanks, reservoirs, and pumps rendered with dedicated vector icons.
  - Critical facilities (Hospitals) marked with green emergency crosses and live residual pressure gauges.
- **Mobile Engineer SVG**: The field engineer smartphone screen (`/engineer`) renders the same SVG engine, automatically zoomed to the incident area.

---

## ⚖️ Honesty Rules & What is Simulated

AquaPilot is designed with strict municipal engineering honesty rules:
1. **Hydraulic Simulation (WNTR PDD)**:
   - All network hydraulics are simulated using EPANET 2.2 / WNTR with Pressure-Dependent Demand (PDD).
   - Pipe bursts are simulated physically: the target pipe is split with an emitter node (`wntr.morph.split_pipe`). Leaks are NOT faked.
   - Every scenario simulation is executed on a clean, isolated copy of the network model.
2. **Blind Localisation**:
   - The localisation algorithm receives ONLY observed sensor pressure values and topology.
   - The algorithm **never receives the injected pipe ID**. Ground truth comparison occurs strictly *after* residual ranking.
3. **No Imaginary Valves**:
   - Valve isolation plans in the Decision Arena strictly identify and operate real, existing valves from the `.inp` model. When none exist, nearest isolation junctions are recommended with physical validation.
4. **Suspected vs. Confirmed**:
   - SCADA pressure drops are labeled **"Suspected Burst"**.
   - Status transitions to **"Confirmed Damage"** only when a field engineer physically arrives on site and logs confirmation.
5. **Completed $\neq$ Closed**:
   - When a field engineer finishes physical repairs and marks the work order `Completed`, the incident status updates to `Awaiting Operator Closure`.
   - The control room operator must run hydraulic verification before closing the incident.

---

## 📱 Two-Device Live Acceptance Demo Walkthrough

### Device 1: Control Room Desktop / Laptop (`http://localhost:8000/console`)
1. Visit `http://localhost:8000/login`, select the **Operator** role tile, and sign in with `operator1` / `operator123`.
2. Inspect the interactive SVG pipeline drawing. Click any pipe or click **🎲 Random Burst** under the Simulation panel.
3. Observe the live anomaly detection trigger: marked as **"Suspected Burst"**.
4. Open **Decision Arena**: Compare **Option 1 (Do Nothing)**, **Option 2 (Nearest Valve)**, and **Option 3 (AquaPilot Recommended Plan)**. Verify hospital pressure safety ($\ge 15\text{m}$) and water savings.
5. Click **Approve Plan & Dispatch Work Order** to assign Field Response.

### Device 2: Field Engineer Smartphone / PWA (`http://localhost:8000/engineer`)
1. Open mobile browser on phone (or simulate 390px viewport), navigate to `http://localhost:8000/login`, select **Engineer**, and sign in with `engineer1` / `engineer123`.
2. As soon as the work order is dispatched, the phone receives real-time notification with audio alert.
3. Tap **Map** to view the incident area on the SVG pipe layout.
4. Advance through the 7-step repair stepper:
   - *Assigned → Accepted → En Route → On Site → Inspecting → Repairing → Completed*.
5. When `Completed` is reached, the Desktop Control Room updates in real-time to `Awaiting Operator Closure`.

---

## 🧪 Automated Click-Through Tests

The test suite validates the entire application end-to-end using headless Playwright with zero console error tolerance:

```bash
# Run Playwright E2E Click-Through Tests across all 4 roles:
python aquapilot/test_e2e_clickthrough.py

# Run Network-Agnostic Backend Tests (Net1, Net2, Net3, and custom uploads):
python -m unittest aquapilot/test_network_agnostic.py

# Run Optional Real-World Map View Tests (flag off/on, placement math, click-safety, roles):
python -m unittest aquapilot/test_map_layer.py
```

---

## 🗺️ Optional Real-World Map View (`MAP_ENABLED`)

AquaPilot includes an optional, strictly isolated geographic map overlay (`aquapilot/backend/maps.py`, `aquapilot/frontend/map.js`, `aquapilot/frontend/map.css`) controlled by `.env` configuration (`aquapilot/.env`, default `MAP_ENABLED=false`). When `MAP_ENABLED=false`, no map code loads and the application behaves identically to baseline.

### `.env` Configuration (Server-Side Only)
| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `MAP_ENABLED` | `false` | Enables the lazy **Map view** tab and `/api/map/*` routes when `true`. |
| `TILE_URL_TEMPLATE` | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` | Primary Streets tile template. |
| `TILE_API_KEY` | *(empty)* | Optional tile key; when set, tiles are proxied through `/api/map/tiles/*` so secrets never reach the browser (or restrict public browser keys by HTTP referrer domain). |
| `GEOCODER_USER_AGENT` | `AquaPilot/1.0 (municipal-water-twin)` | Required User-Agent sent to Nominatim (rate-limited to 1 req/s with caching). |
| `GEMINI_API_KEY` | *(empty)* | Optional server-side key enabling *"Describe my area in words"* and *"Explain this placement"* (`POST /api/map/ai/describe`, text-only, 10s timeout). Never exposed to the browser. |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Configurable Gemini model ID. |

### Placement Modes & Role Rules
- **WGS84 Auto-Detect**: Networks with valid real-world lat/long coordinates display directly; schematic networks default to **Fit to area** (uniform local metric `cos(latitude)` scaling preserving aspect ratio) with fine-tune move/scale/rotation handles.
- **Two-Point Anchor & Optional EPSG**: Align two selected nodes within `< 1 m` via similarity transform, or project using an EPSG code (shown only when `pyproj` is installed).
- **Disclaimer**: Non-survey overlays always show *"Approximate placement. Verify against a GIS survey before field use"*.
- **RBAC**: All signed-in roles can view the map; only **Admin** and **Operator** (`SAVE_MAP_PLACEMENT`) can save or edit placements (`Viewer` and `Engineer` receive HTTP `403`). **Engineers** see a read-only map focused on their assigned job pipe with optional opt-in *"Show My Location"*.

---

## 📣 Optional Citizen Reports (`VIEWER_GRIEVANCE_MODE`)

Set `VIEWER_GRIEVANCE_MODE=true` in `.env` (default `false`) to turn the **Viewer** role into a dedicated single-screen citizen grievance reporting portal while keeping all existing operator/engineer workflows unchanged:

- **Citizen Portal (`/report`)**: When enabled, signed-in Viewers land exclusively on `/report` (`report.html` + `report.js`) with a mobile-friendly `360px` layout, `English / हिन्दी / ಕನ್ನಡ` toggle, dynamic network zones & Admin-editable issue types, optional read-only street sketch pin (`GET /api/reports/geometry` with all pipe/node IDs stripped), opt-in browser geolocation, device-compressed photo upload (`JPEG`/`PNG`/`WebP`), private phone field, live `"My reports"` tracker (`Received` → `Under review` → `Crew on the way` → `Being repaired` → `Resolved`), and conditional helpline banner.
- **Strict Lockdown & Privacy**: With `VIEWER_GRIEVANCE_MODE=true`, Viewer tokens receive HTTP `403` on all non-report API routes (`/api/network/*`, `/api/incidents`, `/api/activity-history`, `/api/performance`, `/api/maps/*`, etc.), and `/ws/hub` delivers only the owning citizen's `report_updated` / `report_resolved` events (never burst/incident events or other citizens' reports). Phone numbers and GPS coordinates remain visible exclusively to Operator/Admin.
- **Operator/Admin Queue Panel**: Lazily loads inside the Incidents Queue (`#citizenReportsPanel`) with nearby duplicate counts, open zone sensor cross-references, and actions to **Verify & create incident** (via existing `trigger_burst_controller` keeping `SUSPECTED` until field confirmation), **Link to existing incident**, **Mark duplicate**, **Reject / Not confirmed**, or **Ask for more details**.
- **Configurable Settings**: `report_issue_types`, `report_helpline_number`, `report_helpline_text`, `report_rate_limit_per_hour`, and `report_priority_boost_per_link`.

---

## 🏛️ File Structure

```
aquapilot/
├── backend/
│   ├── main.py       # FastAPI application, REST endpoints, auth guards, file serving
│   ├── maps.py       # Optional real-world Map View router, geocoder proxy, placement math, Gemini helpers
│   ├── reports.py    # Optional citizen grievance reports router, validation, duplicate check & sync
│   ├── engine.py     # WNTR/EPANET simulation, split-pipe PDD, Decision Arena
│   ├── brain.py      # Relative anomaly detection, blind localisation, priority scoring
│   ├── store.py      # SQLite database (WAL mode), users, networks, incidents
│   └── hub.py        # WebSocket real-time broadcast hub + WebPush notifications
├── frontend/
│   ├── index.html    # Public municipal organisation website (AMRUT 2.0 & JJM compliant)
│   ├── login.html    # Unified responsive staff login (web + phone, role tile security)
│   ├── console.html  # Control room digital twin console (Native SVG renderer, Decision Arena)
│   ├── engineer.html # Mobile-first field engineer PWA (siren alerts, 7-step stepper, SVG field map)
│   ├── report.html   # Single-screen Citizen Water Report portal (VIEWER_GRIEVANCE_MODE=true)
│   ├── app.js        # Console frontend logic, SVG vector rendering, WebSocket sync, fetch auth
│   ├── map.js        # Lazy-loaded Leaflet real-world Map View controller (Canvas mode > 2,000 pipes)
│   ├── report.js     # Citizen portal + lazy Operator/Admin Citizen Reports queue controller
│   ├── map.css       # Scoped #tab-map styles
│   ├── style.css     # Accessible municipal CSS design system
│   ├── sw.js         # Service Worker for offline PWA caching & push
│   └── manifest.json # PWA install manifest
├── data/
│   ├── networks/     # Built-in EPANET library (Net1.inp, Net2.inp, Net3_valves.inp)
│   ├── uploads/      # User-uploaded .inp networks (generated safe filenames)
│   ├── photos/       # Field engineer & citizen report photo uploads
│   └── scenarios.json# Pre-computed network scenarios
├── test_e2e_clickthrough.py # Playwright automated click-through test suite
├── test_map_layer.py        # Optional real-world Map View verification suite
├── test_viewer_reports.py   # Citizen Reports verification, privacy, WS & E2E test suite
├── requirements.txt  # Python package dependencies (pinned)
└── README.md         # Plain-English technical documentation
```
