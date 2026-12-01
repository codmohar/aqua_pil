# AquaPilot V2.2 — User Roles & Operational Responsibilities

## Overview
AquaPilot implements **strict role-based access control (RBAC)** enforced at the HTTP API layer (returning `403 Forbidden` for unauthorized mutations) and matched against the user's registered account in SQLite on login.

---

## 👥 Responsibility Matrix

| Role | Target Interface | Core Responsibilities | Specific Powers | Restricted / Blocked Powers |
| :--- | :--- | :--- | :--- | :--- |
| **🛡️ System Admin** (`admin1`) | Control Room Console (`/console`), System Settings (`/api/settings`) | Global governance, digital model integrity, user lifecycle management, regulatory compliance. | • Upload and validate new EPANET `.inp` networks.<br>• Set GIS 2-point anchor georeferencing & coordinate transforms.<br>• Create and manage staff accounts and role allocations.<br>• Adjust municipal parameters (cost/kL, pressure limits, weights).<br>• Access cryptographically sealed audit logs. | • None. Has administrative oversight over all municipal operations. |
| **⚙️ Grid Operator** (`operator1`) | Control Room Console (`/console`), Universal Burst Controller | 24/7 network surveillance, burst event response, valve isolation decision-making, field dispatch. | • Trigger and schedule burst simulations (click pipe, random, multi-burst).<br>• Review relative anomaly alerts ("Suspected Burst").<br>• Compare isolation options in Decision Arena (water savings vs customer loss).<br>• Ensure critical hospital pressure safety ($\ge 15\text{m}$).<br>• Authorize optimal valve plans and dispatch field engineers.<br>• Review field evidence photos and sign off incident closures. | • Cannot delete networks or create/demote Admin user accounts.<br>• Cannot modify immutable historical audit logs. |
| **📱 Field Response Engineer** (`engineer1`) | Mobile-First Field PWA (`/engineer`) | On-site investigation, physical damage confirmation, valve operation, mechanical repair, photo documentation. | • Receive real-time siren & vibration dispatch alerts.<br>• Navigate to burst site using georeferenced mobile map with GPS tracking.<br>• Execute the 7-step repair lifecycle (*Assigned → Accepted → En Route → On Site → Inspecting → Repairing → Completed*).<br>• Confirm physical pipe damage (*"Suspected" $\rightarrow$ "Confirmed"*).<br>• Take and upload compressed photo evidence of pipe repair.<br>• Operate completely offline with local queue auto-flush upon reconnection. | • Cannot author or activate new `.inp` networks.<br>• Cannot trigger simulation bursts.<br>• Cannot declare an incident "Closed" (only "Completed" — closed status requires Operator hydraulic verification). |
| **👁️ Council Auditor & Public Viewer** (`viewer1`) | Read-Only Console (`/console`), Public Web Portal (`/`) | Public accountability, municipal council oversight, water security monitoring, transparency verification. | • Observe live network pressures, tanks, pumps, and sensor telemetry.<br>• View real-world georeferenced pipe maps and historical baseline curves.<br>• Audit Decision Arena scorecards and AMRUT 2.0 / JJM indicators.<br>• Verify digital model versions, file hashes, and mathematical formulas. | • **STRICTLY READ-ONLY**.<br>• All write/mutating endpoints return `403 Forbidden`.<br>• Cannot trigger bursts, operate valves, dispatch workers, or edit settings. |
| **🌐 Citizen / General Public** | Public Civic Portal (`/`) | Grievance reporting, outage awareness, civic engagement. | • View live ward outage notices and estimated restoration times.<br>• Submit citizen rupture complaints with ward, pipe, and photo.<br>• Access emergency helpline contacts. | • No access to internal control room or engineer PWA without credentials. |

---

## 🔐 Honesty Rules Enforced by System
1. **Blind Localisation**: Localisation signature NEVER receives the ground-truth injected pipe ID.
2. **Suspected vs Confirmed**: A pressure drop is strictly marked as a *"Suspected Burst"*. Only a field engineer's physical report can mark it as *"Confirmed Damage"*.
3. **Completed $\neq$ Closed**: Field engineer marks a work order *"Completed"*. The incident remains *"Open"* until the control room runs EPANET verification proving hydraulic pressure recovery.
4. **No Imaginary Valves**: If an uploaded `.inp` file has 0 valves, Decision Arena only permits proposed valves on candidate boundary pipes.
5. **Fresh Model per Scenario**: Every burst and valve simulation runs on an isolated copy of the network model.
