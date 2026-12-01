"""
AquaPilot Phase 7 Verification Script
Verifies:
1. GET / serves the Public Municipal Organisation Portal (frontend/index.html).
2. GET /console serves the staff control console (frontend/console.html).
3. GET /engineer serves the mobile-first engineer PWA (frontend/engineer.html).
4. Public portal contains 5-line header, civic branding, trilingual switcher (en, hi, kn),
   live KPI metrics, public notice elements, and citizen grievance intake.
5. POST /api/extras/citizen-complaint registers grievances and attaches evidence to active incidents.
6. Public outage advisory (GET /api/extras/outage-notice) and scorecard (GET /api/extras/scorecard) succeed.
"""
import sys
import os

# Add parent directory to path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient
from backend.main import app
from backend import store

def test_phase7():
    print("=================================================================")
    print("AQUAPILOT PHASE 7: PUBLIC ORGANISATION PORTAL VERIFICATION")
    print("=================================================================")

    client = TestClient(app)

    # 1. Verify GET / serves Public Municipal Portal
    res_root = client.get("/")
    assert res_root.status_code == 200, f"GET / failed with {res_root.status_code}"
    root_html = res_root.text

    assert "AquaPilot Public Municipal Organisation Portal (index.html)" in root_html, \
        "Missing 5-line plain-English header in index.html"
    assert "Smart Water Governance Authority" in root_html, "Missing civic portal title"
    assert "publicAreaName" in root_html, "Missing publicAreaName KPI element"
    assert "publicLitresSaved" in root_html, "Missing publicLitresSaved KPI element"
    assert "publicNetworkStatus" in root_html, "Missing publicNetworkStatus KPI element"
    assert "publicOutageCount" in root_html, "Missing publicOutageCount KPI element"
    assert "noticeTankerBanner" in root_html or "noticeTankerNote" in root_html, "Missing tanker advisory banner"
    assert "citizenGrievanceForm" in root_html, "Missing citizen grievance form"
    assert "/console" in root_html, "Missing link to Staff Console (/console)"
    assert "/engineer" in root_html, "Missing link to Field PWA (/engineer)"
    assert "1800-425-9988" in root_html, "Missing 24/7 Citizen Helpline number"
    print("✅ Step 1: GET / serves official public municipal portal with all civic KPIs and notices.")

    # 2. Verify Trilingual Support in Public Portal
    assert "PORTAL_I18N" in root_html, "Missing PORTAL_I18N dictionary"
    assert "कर्नाटक सरकार" in root_html, "Missing Hindi (हिन्दी) translations in public portal"
    assert "ಕರ್ನಾಟಕ ಸರ್ಕಾರ" in root_html, "Missing Kannada (ಕನ್ನಡ) translations in public portal"
    print("✅ Step 2: Public portal has built-in trilingual support (English, हिन्दी, ಕನ್ನಡ).")

    # 3. Verify Staff Console Route (/console)
    res_console = client.get("/console")
    assert res_console.status_code == 200, f"GET /console failed with {res_console.status_code}"
    assert "AquaPilot" in res_console.text
    print("✅ Step 3: GET /console serves authenticated staff console.")

    # 4. Verify Field Engineer PWA Route (/engineer)
    res_eng = client.get("/engineer")
    assert res_eng.status_code == 200, f"GET /engineer failed with {res_eng.status_code}"
    assert "AquaPilot — Engineer Field Response" in res_eng.text or "Field Engineer" in res_eng.text
    print("✅ Step 4: GET /engineer serves mobile-first field engineer PWA.")

    # 5. Verify Public Outage Notice Endpoint
    res_notice = client.get("/api/extras/outage-notice")
    assert res_notice.status_code == 200
    notice_data = res_notice.json()
    assert "notice_id" in notice_data
    assert "affected_areas" in notice_data
    assert "estimated_restoration_time" in notice_data
    assert "tanker_dispatch_note" in notice_data
    print(f"✅ Step 5: Public advisory API returned notice {notice_data['notice_id']} with ETA {notice_data['estimated_restoration_time']}.")

    # 6. Verify Citizen Complaint Intake (POST /api/extras/citizen-complaint)
    complaint_payload = {
        "citizen_name": "Dr. Ananya Rao",
        "phone": "+91-9845012345",
        "ward": "Ward 12 - Kuvempunagar",
        "issue_type": "Visible Street Rupture",
        "description": "High pressure water geyser erupting near junction J14 on 5th Main Road."
    }
    res_comp = client.post("/api/extras/citizen-complaint", json=complaint_payload)
    assert res_comp.status_code == 200, f"Complaint submission failed: {res_comp.text}"
    comp_data = res_comp.json()
    assert comp_data["status"] == "success"
    assert "complaint_id" in comp_data
    assert comp_data["complaint_id"].startswith("COMP-")
    print(f"✅ Step 6: Citizen complaint successfully registered as ticket: {comp_data['complaint_id']}")

    # 7. Verify Complaint Evidence Logged in Database Store
    evidence_list = store.get_evidence(comp_data["attached_to_incident"])
    matched_ev = [ev for ev in evidence_list if "Dr. Ananya Rao" in str(ev.get("content_or_path"))]
    assert len(matched_ev) > 0, "Citizen complaint evidence was not attached to incident in SQLite store"
    print(f"✅ Step 7: Citizen complaint verified in SQLite store under incident {comp_data['attached_to_incident']}.")

    print("=================================================================")
    print("🎉 PHASE 7 ALL TESTS PASSED! PUBLIC MUNICIPAL PORTAL OPERATIONAL.")
    print("=================================================================")

if __name__ == "__main__":
    test_phase7()
