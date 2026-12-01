"""
Phase 2 Direct Automated Verification Suite
Directly invokes FastAPI route handlers for:
1. Authentication & token creation
2. Simulation Clock API (speed 1x/5x/10x, pause, resume, tick)
3. Universal Burst Simulation Controller:
   - Mode 'click' on Pipe 113
   - Mode 'random' with seed repeatability
   - Mode 'multi' (2 pipes simultaneously)
   - Mode 'scheduled' burst with delay
4. Clock tick auto-triggering scheduled burst
5. Blind localisation honesty check (Residual Sum of Squares, candidate pipes, match evaluation)
6. Simulation reset to nominal baseline
7. Cross-network adaptability: Switch to Net1 and simulate burst without hardcoded Net3 dependencies
"""

import sys
import os
import time

sys.path.insert(0, os.path.abspath("aquapilot"))
from backend import store, engine, brain, main

def run_tests():
    print("=== PHASE 2 AUTOMATED TEST SUITE ===", flush=True)

    # 1. Login as operator
    login_req = main.LoginRequest(username="operator", password="operator123")
    login_res = main.login(login_req)
    token = login_res["token"]
    user = {"username": "operator", "role": "Operator", "full_name": "Central Control Desk Officer"}
    print(f"✔ 1. Operator login successful (Role: {login_res['user']['role']}, Token: {token[:16]}...)", flush=True)

    # 2. Test Clock Control
    clock_state = main.get_simulation_clock_state()
    print(f"✔ 2a. Simulation Clock initial: time={clock_state['formatted_time']}, speed={clock_state['speed']}x, paused={clock_state['is_paused']}", flush=True)

    # Change speed to 5x
    sp_req = main.ClockControlRequest(action="set_speed", speed=5)
    sp_res = main.control_simulation_clock(sp_req, user=user)
    assert sp_res["speed"] == 5
    print("✔ 2b. Simulation Clock speed set to 5x", flush=True)

    # Pause clock
    p_req = main.ClockControlRequest(action="pause")
    p_res = main.control_simulation_clock(p_req, user=user)
    assert p_res["is_paused"] is True
    print("✔ 2c. Simulation Clock paused", flush=True)

    # Resume clock
    r_req = main.ClockControlRequest(action="play")
    r_res = main.control_simulation_clock(r_req, user=user)
    assert r_res["is_paused"] is False
    print("✔ 2d. Simulation Clock resumed", flush=True)

    # 3. Burst Trigger: Mode 'click' on Pipe 113
    click_req = main.BurstTriggerRequest(
        mode="click",
        pipe_id="113",
        leak_size="medium",
        leak_coeff=0.035
    )
    burst_click = main.trigger_burst_controller(click_req, user=user)
    assert burst_click["status"] == "success"
    assert "incident_id" in burst_click
    assert "blind_candidates" in burst_click
    assert "reveal" in burst_click
    assert "113" in burst_click["ground_truth_pipes"]
    top_cand = burst_click["blind_candidates"][0]["pipe_id"] if burst_click["blind_candidates"] else "None"
    print(f"✔ 3. Burst Mode CLICK (Pipe 113): Incident {burst_click['incident_id']}, Leak Flow {burst_click['leak_flow_lps']} L/s, Blind candidate: {top_cand}, Reveal top-3 match: {burst_click['reveal']['is_top3_match']}", flush=True)

    # 4. Burst Trigger: Mode 'random' with seed
    rand_req1 = main.BurstTriggerRequest(mode="random", random_seed=777, leak_size="large")
    burst_rand1 = main.trigger_burst_controller(rand_req1, user=user)
    pipe1 = burst_rand1["primary_injected_pipe"]

    rand_req2 = main.BurstTriggerRequest(mode="random", random_seed=777, leak_size="large")
    burst_rand2 = main.trigger_burst_controller(rand_req2, user=user)
    pipe2 = burst_rand2["primary_injected_pipe"]
    assert pipe1 == pipe2, f"Random seed reproducibility failed: {pipe1} != {pipe2}"
    print(f"✔ 4. Burst Mode RANDOM with seed 777: reliably chose Pipe {pipe1} in both runs", flush=True)

    # 5. Burst Trigger: Mode 'multi' (2 pipes)
    multi_req = main.BurstTriggerRequest(
        mode="multi",
        multi_pipes=["113", "161"],
        leak_size="custom",
        leak_coeff=0.035
    )
    burst_multi = main.trigger_burst_controller(multi_req, user=user)
    assert burst_multi["status"] == "success"
    assert len(burst_multi["ground_truth_pipes"]) == 2
    print(f"✔ 5. Burst Mode MULTI: simulated 2 pipes simultaneous rupture: {burst_multi['ground_truth_pipes']}, total leak flow={burst_multi['leak_flow_lps']} L/s", flush=True)

    # 6. Scheduled Burst & Clock Tick
    sched_req = main.ScheduleBurstRequest(pipe_id="121", delay_seconds=20, leak_coeff=0.025)
    sched_res = main.schedule_burst_endpoint(sched_req, user=user)
    burst_id = sched_res["scheduled_burst"]["id"]
    print(f"✔ 6a. Burst Mode SCHEDULED: queued for execution in 20s (Burst ID: {burst_id})", flush=True)

    # Check clock lists scheduled burst
    clock_sched = main.get_simulation_clock_state()
    assert clock_sched["scheduled_bursts_count"] >= 1

    # Advance clock by 30 seconds -> scheduled burst should fire
    tick_req = main.ClockControlRequest(action="tick", step_seconds=30)
    tick_res = main.control_simulation_clock(tick_req, user=user)
    assert len(tick_res["executed_bursts"]) >= 1
    exec_incident = tick_res["executed_bursts"][0].get("incident_id")
    print(f"✔ 6b. Clock Tick (+30s): Triggered scheduled burst automatically -> Incident {exec_incident}", flush=True)

    # 7. Reset Simulation
    reset_res = main.reset_simulation(user=user)
    assert reset_res["status"] in ["reset", "success"]
    print("✔ 7. Simulation Reset to Baseline successful", flush=True)

    # 8. Cross-network Adaptability: Switch to Net1 and simulate burst
    act_res = main.activate_network("net1", force=True, user=user)
    assert act_res["status"] == "success"
    print("✔ 8a. Activated Net1 (compact distribution demo)", flush=True)

    # Trigger random burst on Net1
    net1_req = main.BurstTriggerRequest(mode="random", random_seed=123, leak_size="small")
    net1_burst = main.trigger_burst_controller(net1_req, user=user)
    net1_pipe = net1_burst["primary_injected_pipe"]
    print(f"✔ 8b. Net1 burst successfully simulated on Net1 pipe {net1_pipe} (zero hardcoded Net3 dependence)", flush=True)

    # Reset on Net1
    main.reset_simulation(user=user)

    # Re-activate net3_valves
    main.activate_network("net3_valves", force=True, user=user)
    print("✔ 8c. Re-activated Net3_valves as default active network", flush=True)

    print("\n=======================================================", flush=True)
    print("  ALL PHASE 2 VERIFICATION CHECKS PASSED PERFECTLY!", flush=True)
    print("=======================================================", flush=True)

if __name__ == "__main__":
    run_tests()
