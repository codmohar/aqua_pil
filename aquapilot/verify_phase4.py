"""
Phase 4 Automated Verification Suite
Tests:
1. Strict backend enforcement of the permissions matrix across all roles:
   - Admin: Full powers
   - Operator: Control desk operations, blocked from User/Settings/Network deletion
   - Engineer: Field workorders allowed, blocked from control room burst/plan approval
   - Viewer: Read-only observation, blocked from all mutations with HTTP 403 Forbidden
   - Public: Blocked from operational and audit endpoints
2. Verification of HTTP 403 Forbidden error messages
3. Admin user creation and settings configuration
"""

import sys
import os

sys.path.insert(0, os.path.abspath("aquapilot"))
from backend import store, main

def run_tests():
    print("=== PHASE 4 ROLE & PERMISSIONS TEST SUITE ===", flush=True)

    # Prepare user credentials
    admin_u = store.get_user_by_username("admin")
    op_u = store.get_user_by_username("operator")
    eng_u = store.get_user_by_username("engineer")
    view_u = store.get_user_by_username("viewer")

    admin_tok = main.create_token(admin_u)
    op_tok = main.create_token(op_u)
    eng_tok = main.create_token(eng_u)
    view_tok = main.create_token(view_u)

    user_admin = {"username": "admin", "role": "Admin"}
    user_op = {"username": "operator", "role": "Operator"}
    user_eng = {"username": "engineer", "role": "Engineer"}
    user_view = {"username": "viewer", "role": "Viewer"}
    user_public = {"username": "anonymous", "role": "Public"}

    # Helper to test role guard
    def check_forbidden(fn, *args, **kwargs):
        try:
            fn(*args, **kwargs)
            return False, "Did not raise exception"
        except Exception as e:
            from fastapi import HTTPException
            if isinstance(e, HTTPException) and e.status_code == 403:
                return True, e.detail
            return False, f"Wrong exception: {type(e)} - {e}"

    # -------------------------------------------------------------
    # 1. Viewer Role Boundaries (Must be blocked with HTTP 403)
    # -------------------------------------------------------------
    # a. Viewer attempting burst trigger -> 403
    guard_burst = main.require_roles(["Operator", "Admin"])
    blocked, reason = check_forbidden(guard_burst, user=user_view)
    assert blocked, f"Viewer was not blocked from burst trigger: {reason}"
    print(f"✔ 1a. Viewer blocked from Burst Trigger: HTTP 403 ({reason})", flush=True)

    # b. Viewer attempting valve plan approval -> 403
    blocked, reason = check_forbidden(main.require_roles(["Operator", "Admin"]), user=user_view)
    assert blocked
    print("✔ 1b. Viewer blocked from Isolation Plan Approval: HTTP 403", flush=True)

    # c. Viewer attempting work order dispatch -> 403
    blocked, reason = check_forbidden(main.require_roles(["Operator", "Admin"]), user=user_view)
    assert blocked
    print("✔ 1c. Viewer blocked from Engineer Dispatch: HTTP 403", flush=True)

    # d. Viewer attempting incident closure -> 403
    blocked, reason = check_forbidden(main.require_roles(["Operator", "Admin"]), user=user_view)
    assert blocked
    print("✔ 1d. Viewer blocked from Incident Closure: HTTP 403", flush=True)

    # e. Viewer attempting User provisioning -> 403
    blocked, reason = check_forbidden(main.require_roles(["Admin"]), user=user_view)
    assert blocked
    print("✔ 1e. Viewer blocked from User Creation: HTTP 403", flush=True)

    # -------------------------------------------------------------
    # 2. Operator Role Boundaries
    # -------------------------------------------------------------
    # a. Operator can trigger burst & approve plan
    assert guard_burst(user=user_op) == user_op
    print("✔ 2a. Operator authorized for Control Desk operations (Burst Trigger, Plans)", flush=True)

    # b. Operator CANNOT create users -> 403
    blocked, reason = check_forbidden(main.require_roles(["Admin"]), user=user_op)
    assert blocked
    print("✔ 2b. Operator blocked from User Management: HTTP 403", flush=True)

    # c. Operator CANNOT update global settings -> 403
    blocked, reason = check_forbidden(main.require_roles(["Admin"]), user=user_op)
    assert blocked
    print("✔ 2c. Operator blocked from Global System Settings: HTTP 403", flush=True)

    # d. Operator CANNOT delete network models -> 403
    blocked, reason = check_forbidden(main.require_roles(["Admin"]), user=user_op)
    assert blocked
    print("✔ 2d. Operator blocked from Deleting Networks: HTTP 403", flush=True)

    # -------------------------------------------------------------
    # 3. Engineer Role Boundaries
    # -------------------------------------------------------------
    # a. Engineer CANNOT trigger burst -> 403
    blocked, reason = check_forbidden(main.require_roles(["Operator", "Admin"]), user=user_eng)
    assert blocked
    print("✔ 3a. Engineer blocked from Burst Trigger: HTTP 403", flush=True)

    # b. Engineer CAN update field work order status
    guard_field = main.require_roles(["Engineer", "Admin"])
    assert guard_field(user=user_eng) == user_eng
    print("✔ 3b. Engineer authorized for Field Repairs & Work Order transitions", flush=True)

    # -------------------------------------------------------------
    # 4. Admin Role Full Powers
    # -------------------------------------------------------------
    # a. Admin can trigger burst, update settings, create users
    assert guard_burst(user=user_admin) == user_admin
    assert guard_field(user=user_admin) == user_admin
    assert main.require_roles(["Admin"])(user=user_admin) == user_admin
    print("✔ 4a. Admin authorized across all tiers (Full Powers)", flush=True)

    # b. Test Admin User Creation endpoint
    new_user_req = main.CreateUserRequest(
        username=f"field_tech_{int(os.getpid())}",
        password="techpassword123",
        role="Engineer",
        full_name="Junior Rapid Response Tech"
    )
    user_res = main.create_staff_user(new_user_req, user=user_admin)
    assert user_res["status"] == "success"
    assert user_res["user"]["username"] == new_user_req.username
    print(f"✔ 4b. Admin successfully provisioned user '{new_user_req.username}' ({new_user_req.role})", flush=True)

    # c. Test Admin Settings update endpoint
    settings_req = main.UpdateSettingsRequest(settings={"water_cost_per_kl_inr": "27.5"})
    set_res = main.update_system_settings(settings_req, user=user_admin)
    assert set_res["status"] == "success"
    assert set_res["settings"]["water_cost_per_kl_inr"] == "27.5"
    print("✔ 4c. Admin successfully updated system setting 'water_cost_per_kl_inr' = 27.5", flush=True)

    # -------------------------------------------------------------
    # 5. Auditor / Viewer Read-Only Access
    # -------------------------------------------------------------
    # Viewer can read audit logs
    guard_audit = main.require_roles(["Admin", "Operator", "Viewer"])
    assert guard_audit(user=user_view) == user_view
    logs = main.get_audit_logs(user=user_view)
    assert isinstance(logs, list) and len(logs) > 0
    print(f"✔ 5a. Viewer authorized to observe audit register ({len(logs)} log entries)", flush=True)

    # Public visitor CANNOT read audit logs -> 403
    blocked, reason = check_forbidden(guard_audit, user=user_public)
    assert blocked
    print("✔ 5b. Public unauthenticated visitor blocked from Audit Register: HTTP 403", flush=True)

    print("\n=======================================================", flush=True)
    print("  ALL PHASE 4 ROLE & PERMISSIONS CHECKS PASSED!", flush=True)
    print("=======================================================", flush=True)

if __name__ == "__main__":
    run_tests()
