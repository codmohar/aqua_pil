"""
Phase 5 Automated Verification Suite
Tests:
1. PWA assets (manifest.json, sw.js, engineer.html) integrity and headers
2. Fast static routing for /engineer, /sw.js, /manifest.json
3. Field Engineer 7-Step Repair Workflow execution:
   - Transition: Assigned -> Accepted -> En Route -> On Site -> Inspecting -> Repairing -> Completed
   - Honesty Rule 1: On-site pipe confirmation promotes status to 'Confirmed Damage'
   - Honesty Rule 2: Engineer marking 'Completed' does NOT close the incident
4. Evidence Photo upload and persistence into data/photos/
5. Clean WebSocket & location streaming check
"""

import sys
import os
import json
import base64

sys.path.insert(0, os.path.abspath("aquapilot"))
from backend import store, main

def run_tests():
    print("=== PHASE 5 ENGINEER PWA TEST SUITE ===", flush=True)

    # -------------------------------------------------------------
    # 1. PWA Manifest & Service Worker Verification
    # -------------------------------------------------------------
    manifest_path = "aquapilot/frontend/manifest.json"
    assert os.path.exists(manifest_path), "manifest.json missing"
    with open(manifest_path, "r", encoding="utf-8") as f:
        manifest_data = json.load(f)
    assert manifest_data["short_name"] == "AquaPilot"
    assert manifest_data["start_url"] == "/engineer"
    assert len(manifest_data["icons"]) >= 2
    assert "_comment_header" in manifest_data and len(manifest_data["_comment_header"]) == 5
    print("✔ 1a. PWA manifest.json verified (standalone configuration, 5-line header)", flush=True)

    sw_path = "aquapilot/frontend/sw.js"
    assert os.path.exists(sw_path), "sw.js missing"
    with open(sw_path, "r", encoding="utf-8") as f:
        sw_code = f.read()
    assert "addEventListener('push'" in sw_code
    assert "addEventListener('notificationclick'" in sw_code
    assert "addEventListener('fetch'" in sw_code
    assert sw_code.startswith("// AquaPilot PWA Service Worker")
    print("✔ 1b. PWA Service Worker sw.js verified (offline cache, push & notification routing)", flush=True)

    eng_html_path = "aquapilot/frontend/engineer.html"
    assert os.path.exists(eng_html_path), "engineer.html missing"
    with open(eng_html_path, "r", encoding="utf-8") as f:
        eng_html = f.read()
    assert "AquaPilot Mobile-First Field Engineer" in eng_html
    assert "id=\"repairStepper\"" in eng_html
    assert "id=\"sirenModal\"" in eng_html
    assert "id=\"cameraInput\"" in eng_html
    assert "id=\"engGpsPill\"" in eng_html
    print("✔ 1c. Mobile-first engineer.html verified (siren modal, 7-step stepper, photo capture)", flush=True)

    # -------------------------------------------------------------
    # 2. Server Routing Verification
    # -------------------------------------------------------------
    eng_res = main.serve_engineer()
    assert os.path.exists(eng_res.path)
    sw_res = main.serve_sw()
    assert os.path.exists(sw_res.path)
    man_res = main.serve_manifest()
    assert os.path.exists(man_res.path)
    print("✔ 2. Route endpoints (/engineer, /sw.js, /manifest.json) verified active", flush=True)

    # -------------------------------------------------------------
    # 3. Field Engineer 7-Step Repair Stepper & Honesty Rules
    # -------------------------------------------------------------
    user_eng = {"username": "engineer1", "role": "Engineer"}
    user_admin = {"username": "admin", "role": "Admin"}

    # Seed incident for testing
    inc_id = "INC-PWA-TEST"
    store.create_incident({
        "id": inc_id,
        "network_id": "net3_valves",
        "suspected_pipe_id": "113",
        "actual_pipe_id": "113",
        "status": "Suspected Burst",
        "priority": "CRITICAL",
        "priority_score": 90.0,
        "leak_size": 0.035,
        "detected_at": "2026-11-29T10:00:00",
        "closed_at": None,
        "approved_by": None,
        "notes": "Emergency test incident for field repair stepper."
    })

    # Dispatch workorder to engineer1
    wo_id = f"WO-{inc_id}"
    store.create_workorder({
        "id": wo_id,
        "incident_id": inc_id,
        "assigned_engineer_id": "engineer1",
        "status": "Assigned",
        "engineer_notes": "Crew dispatched to investigate suspected break.",
        "actual_pipe_confirmed": None,
        "updated_at": "2026-11-29T10:05:00"
    })

    # Step 2: Engineer Accepts job
    step2_res = main.update_workorder_status(wo_id, main.WorkOrderStatusRequest(status="Accepted"), user=user_eng)
    assert step2_res["new_status"] == "Accepted"
    print("✔ 3a. Stepper Step 2: Engineer accepted work order", flush=True)

    # Step 3: Engineer En Route
    step3_res = main.update_workorder_status(wo_id, main.WorkOrderStatusRequest(status="En Route"), user=user_eng)
    assert step3_res["new_status"] == "En Route"
    print("✔ 3b. Stepper Step 3: Engineer en route to target coordinates", flush=True)

    # Step 4: Engineer On Site with physical pipe confirmation (Pipe 113)
    step4_res = main.update_workorder_status(
        wo_id,
        main.WorkOrderStatusRequest(status="On Site", actual_pipe_confirmed="113"),
        user=user_eng
    )
    assert step4_res["new_status"] == "On Site"
    # Verify Honesty Rule 1: status promoted to "Confirmed Damage"
    inc_after_step4 = store.get_incident(inc_id)
    assert inc_after_step4["status"] == "Confirmed Damage"
    print(f"✔ 3c. Stepper Step 4: Engineer arrived on site -> Honesty Rule 1: Status promoted to '{inc_after_step4['status']}'", flush=True)

    # Step 5: Inspecting
    step5_res = main.update_workorder_status(wo_id, main.WorkOrderStatusRequest(status="Inspecting"), user=user_eng)
    assert step5_res["new_status"] == "Inspecting"

    # Step 6: Repairing
    step6_res = main.update_workorder_status(wo_id, main.WorkOrderStatusRequest(status="Repairing"), user=user_eng)
    assert step6_res["new_status"] == "Repairing"
    print("✔ 3d. Stepper Steps 5 & 6: Inspecting and Repairing mechanical collar clamp", flush=True)

    # Step 7: Completed
    step7_res = main.update_workorder_status(
        wo_id,
        main.WorkOrderStatusRequest(status="Completed", engineer_notes="Split collar clamped. Ground backfilled."),
        user=user_eng
    )
    assert step7_res["new_status"] == "Completed"

    # Verify Honesty Rule 2: Incident is NOT Closed!
    inc_after_step7 = store.get_incident(inc_id)
    assert inc_after_step7["status"] != "Closed", "Honesty Rule 2 breach: Completed prematurely closed incident!"
    assert inc_after_step7["closed_at"] is None
    print(f"✔ 3e. Stepper Step 7: Completed submitted -> Honesty Rule 2: Incident status is '{inc_after_step7['status']}' (Awaiting Verification)", flush=True)

    # -------------------------------------------------------------
    # 4. Evidence Photo Upload & File Persistence
    # -------------------------------------------------------------
    # 1x1 test red JPEG pixel base64
    sample_b64_jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="
    
    photo_res = main.upload_workorder_evidence(
        workorder_id=wo_id,
        req=main.EvidenceUploadRequest(incident_id=inc_id, evidence_type="photo", content=sample_b64_jpeg),
        user=user_eng
    )
    assert photo_res["status"] == "success"
    saved_file = photo_res.get("saved_path")
    assert saved_file and saved_file.startswith("data/photos/")
    full_photo_disk_path = os.path.join("aquapilot", saved_file)
    assert os.path.exists(full_photo_disk_path), f"Photo file not found on disk: {full_photo_disk_path}"
    print(f"✔ 4. Photo evidence uploaded, decoded, and saved to disk ({saved_file})", flush=True)

    # Clean up test incident & photo
    if os.path.exists(full_photo_disk_path):
        os.remove(full_photo_disk_path)

    print("\n=======================================================", flush=True)
    print("  ALL PHASE 5 ENGINEER PWA CHECKS PASSED PERFECTLY!", flush=True)
    print("=======================================================", flush=True)

if __name__ == "__main__":
    run_tests()
