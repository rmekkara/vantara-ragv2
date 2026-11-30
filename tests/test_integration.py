"""Integration tests against the real (unmodified) instructor mock API.

Every outcome below is computed live: changing the clock / chaos / machine changes it."""
import pytest
from fastapi.testclient import TestClient

from app import action_layer, approvals, db, faults, offline_queue, orchestrator
from conftest import set_chaos, set_clock


def run(machine_id: str, **trigger):
    s = orchestrator.create(machine_id, {"source": trigger.pop("source", "historian"), **trigger})
    return orchestrator.run(s["workflow_id"])


def approve(s, gate, role, decision="APPROVED", data=None):
    a = approvals.latest(s["workflow_id"], gate)
    assert a and a["status"] == "PENDING", f"no pending {gate}: {s['status']} {s['waiting_reason']}"
    approvals.decide(a["approval_id"], decision=decision, role=role, user=f"test-{role}", data=data)
    return orchestrator.run(s["workflow_id"])


def test_scenario_a_happy_path_servo_overheat(app_env):
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    s = run("P2-VMC-02")
    assert s["ml"]["risk"] == "HIGH"
    assert s["diagnosis"]["failure_mode"] == "SERVO_DRIVE_OVERHEAT"
    assert s["diagnosis"]["sop"]["doc_id"] == "SOP-VMC-002"
    assert {p["part_number"] for p in s["diagnosis"]["required_parts"]} == {"SP-KES-FAN-120", "SP-KES-FLT-CAB"}
    assert s["status"] == "WAITING_SAFETY_APPROVAL"
    s = approve(s, "SAFETY_APPROVAL", "EHS Approver")
    assert s["status"] == "WAITING_WORK_ORDER_APPROVAL" and s["work_order"]["status"] == "DRAFT"
    assert s["work_order"]["draft"]["loto_steps"]
    assert not any("560-650" in st for st in s["work_order"]["draft"]["steps"])
    s = approve(s, "WORK_ORDER_RELEASE", "Maintenance Manager")
    assert s["status"] == "READY_FOR_MAINTENANCE", s["waiting_reason"]
    assert s["work_order"]["status"] == "SCHEDULED"
    assert all(r.get("result") for r in s["spares"]["plan"])
    keys = [a["idempotency_key"] for a in action_layer.records_for(s["workflow_id"])]
    assert len(keys) == len(set(keys))


def test_scenario_b_pr_above_2_lakh_needs_procurement_manager(app_env):
    set_clock(app_env, "2026-02-05T08:00:00+05:30")
    s = run("P2-IMM-02")
    assert s["diagnosis"]["failure_mode"] == "HYDRAULIC_PUMP_WEAR"
    s = approve(s, "SAFETY_APPROVAL", "EHS Approver")
    s = approve(s, "WORK_ORDER_RELEASE", "Maintenance Manager")
    assert s["status"] == "WAITING_PROCUREMENT_APPROVAL", s["waiting_reason"]
    item = next(i for i in s["procurement"]["items"] if i["part_number"] == "SP-MOL-HYD-PMP")
    assert item["amount"] > 200_000 and item["status"] == "PENDING_APPROVAL"
    a = approvals.latest(s["workflow_id"], "PR_APPROVAL")
    with pytest.raises(approvals.ApprovalError) as e:
        approvals.decide(a["approval_id"], decision="APPROVED", role="Maintenance Manager", user="x")
    assert e.value.status_code == 403
    s = approve(s, "PR_APPROVAL", "Procurement Manager")
    assert s["status"] == "READY_FOR_MAINTENANCE"
    assert next(i for i in s["procurement"]["items"] if i["part_number"] == "SP-MOL-HYD-PMP")["status"] == "RELEASED"


def test_scenario_c_outdated_sop_escalates(app_env):
    s = run("P2-IMM-01")  # default clock 2026-11-14: SOP-IMM-002 v2.0 expired, v3 draft
    assert s["status"] == "ESCALATED"
    assert s["safety"]["decision"] == "NO_VALID_SOP"
    assert s["work_order"]["cmms_id"] is None
    assert approvals.latest(s["workflow_id"], "NO_VALID_SOP_ESCALATION")["status"] == "PENDING"


def test_scenario_d_plant2_offline_queues_then_replays(app_env):
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    set_chaos(app_env, {"plant2_cloud": "offline"})
    s = run("P2-VMC-02")
    assert s["edge_mode"] and s["data_quality"]["source"].startswith("edge")
    assert s["status"] == "QUEUED_OFFLINE" and s["diagnosis"] is None
    set_chaos(app_env, {"plant2_cloud": "online"})
    offline_queue.process(resume=lambda wid, r: orchestrator.run(wid, r))
    s = orchestrator.load(s["workflow_id"])
    assert s["status"] == "WAITING_SAFETY_APPROVAL"
    # write deferred while offline -> queued, never reported as submitted
    set_chaos(app_env, {"plant2_cloud": "offline"})
    s = approve(s, "SAFETY_APPROVAL", "EHS Approver")
    assert s["status"] == "QUEUED_OFFLINE" and s["work_order"]["cmms_id"] is None
    set_chaos(app_env, {"plant2_cloud": "online"})
    offline_queue.process(resume=lambda wid, r: orchestrator.run(wid, r))
    s = orchestrator.load(s["workflow_id"])
    assert s["work_order"]["cmms_id"] and s["status"] == "WAITING_WORK_ORDER_APPROVAL"


def test_supplier_down_holds_then_resumes(app_env):
    set_clock(app_env, "2026-02-05T08:00:00+05:30")
    s = run("P2-IMM-02")
    s = approve(s, "SAFETY_APPROVAL", "EHS Approver")
    set_chaos(app_env, {"error_rate": 1.0, "target_prefixes": ["/suppliers"]})
    s = approve(s, "WORK_ORDER_RELEASE", "Maintenance Manager")
    assert s["status"] == "HELD_DEPENDENCY" and "Supplier" in s["waiting_reason"]
    assert not s["procurement"]["items"]
    set_chaos(app_env, {"error_rate": 0.0, "target_prefixes": []})
    s = orchestrator.run(s["workflow_id"], "manual resume")
    assert s["status"] == "WAITING_PROCUREMENT_APPROVAL"


def test_cmms_down_queues_write_not_success(app_env):
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    s = run("P2-VMC-02")
    set_chaos(app_env, {"error_rate": 1.0, "target_prefixes": ["/cmms/work-orders"]})
    a = approvals.latest(s["workflow_id"], "SAFETY_APPROVAL")
    approvals.decide(a["approval_id"], decision="APPROVED", role="EHS Approver", user="t")
    # history read also hits /cmms -> workflow is held (nothing assumed) or the write is queued
    s = orchestrator.run(s["workflow_id"])
    assert s["status"] in ("HELD_DEPENDENCY", "QUEUED_OFFLINE")
    assert s["work_order"]["cmms_id"] is None
    set_chaos(app_env, {"error_rate": 0.0, "target_prefixes": []})


def test_release_blocked_without_approval_and_idempotent(app_env):
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    s = run("P2-VMC-02")
    s = approve(s, "SAFETY_APPROVAL", "EHS Approver")
    wo = s["work_order"]["cmms_id"]
    r = action_layer.execute(s, "CMMS_RELEASE", {"wo_number": wo}, logical="probe")
    assert r.status == "BLOCKED" and "WORK_ORDER_RELEASE" in r.error
    again = action_layer.execute(s, "CMMS_CREATE_DRAFT", {k: v for k, v in s["work_order"]["draft"].items() if k != "duration_basis"})
    assert again.status == "CONFIRMED" and again.deduplicated and again.response["wo_number"] == wo


def test_override_requires_vp(app_env):
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    s = run("P2-VMC-02")
    s = approve(s, "SAFETY_APPROVAL", "EHS Approver")
    r = action_layer.execute(s, "PLANNING_REQUEST", {"machine_id": "P2-VMC-02", "wo_number": s["work_order"]["cmms_id"], "start": "2026-10-16T14:00:00+05:30",
                                                     "duration_hours": 4, "reason": "test override", "risk_if_deferred": "HIGH", "override": True}, logical="ovr")
    assert r.status == "BLOCKED" and "P1_OVERRIDE" in r.error


def _to_planner_gate(app_env):
    set_clock(app_env, "2026-10-16T05:00:00+05:30")
    s = run("P2-VMC-02", requested_start="2026-10-16T06:00:00+05:30")
    s = approve(s, "SAFETY_APPROVAL", "EHS Approver")
    s = approve(s, "WORK_ORDER_RELEASE", "Maintenance Manager")
    assert s["status"] == "WAITING_PLANNER", s["waiting_reason"]
    assert s["schedule"]["conflict"]["status"] == "REJECTED"
    assert any(c["order_priority"] == "P1-CRITICAL" for c in s["schedule"]["conflict"]["conflicts"])
    return s


def test_scenario_e_p1_conflict_counter_proposal(app_env):
    s = _to_planner_gate(app_env)
    cp = s["schedule"]["conflict"]["counter_proposals"][0]["start"]
    s = approve(s, "PLANNER_DECISION", "Production Planner", data={"choice": "counter_proposal", "index": 0})
    assert s["schedule"]["selected_window"]["start"] == cp
    assert s["status"] == "READY_FOR_MAINTENANCE"


def test_scenario_e_p1_override_needs_vp(app_env):
    s = _to_planner_gate(app_env)
    s = approve(s, "PLANNER_DECISION", "Production Planner", data={"choice": "request_override"})
    assert s["status"] == "WAITING_VP_APPROVAL"
    a = approvals.latest(s["workflow_id"], "P1_OVERRIDE")
    with pytest.raises(approvals.ApprovalError):
        approvals.decide(a["approval_id"], decision="APPROVED", role="Production Planner", user="p")
    s = approve(s, "P1_OVERRIDE", "VP Manufacturing")
    assert s["schedule"]["selected_window"]["start"] == "2026-10-16T06:00:00+05:30"
    assert s["status"] == "READY_FOR_MAINTENANCE"


def test_api_role_enforcement_and_changeable_input(app_env):
    from app.main import app
    c = TestClient(app)
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    r = c.post("/api/workflows", json={"machine_id": "P2-VMC-02"}, headers={"X-Demo-Role": "Maintenance Manager"})
    assert r.status_code == 201
    wid = r.json()["workflow_id"]
    s = orchestrator.load(wid)
    a = approvals.latest(wid, "SAFETY_APPROVAL")
    r = c.post(f"/api/approvals/{a['approval_id']}/decision", json={"decision": "APPROVED"}, headers={"X-Demo-Role": "Production Planner", "X-Demo-User": "p"})
    assert r.status_code == 403
    r = c.post("/api/demo/clock", json={"sim_clock": "2026-01-01T00:00:00+05:30"}, headers={"X-Demo-Role": "Technician"})
    assert r.status_code == 403
    # same machine, healthy period -> no action (outcome is computed, not hard-coded)
    c.post(f"/api/workflows/{wid}/cancel", headers={"X-Demo-Role": "Maintenance Manager"})
    set_clock(app_env, "2026-06-01T08:00:00+05:30")
    s2 = run("P2-VMC-02")
    assert s2["status"] == "MONITORING_ONLY"


def test_r3_adapter_active_and_parts_validated(app_env):
    from app.adapters.rag import get_diagnosis_adapter
    assert get_diagnosis_adapter().name == "R3-rag", "R3 handoff should load from integrations/r3_rag"
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    s = run("P2-VMC-02")
    d = s["diagnosis"]
    assert d["adapter"] == "R3" and d["status"] == "OK" and not d["is_stub"]
    dropped = {p["part_number"] for p in d["parts_validation"] if not p["kept"]}
    assert dropped == {"SP-KES-SRV-22", "SP-KES-DRV-22"}  # R3 proposed them; 0 similar repairs used them
    assert "RAG" not in s["stubs_in_use"]


def test_stub_fallback_still_works(app_env):
    from app.adapters.rag import StubKeywordDiagnosis, set_diagnosis_adapter
    set_diagnosis_adapter(StubKeywordDiagnosis())
    try:
        s = run("P2-IMM-01")
        assert s["diagnosis"]["is_stub"] and s["safety"]["decision"] == "NO_VALID_SOP"
    finally:
        set_diagnosis_adapter(None)


def test_curveball_toggle_off_restores_pre_curveball_behaviour(app_env):
    from app.agents import technician
    try:
        db.update_settings({"curveball_enabled": False})
        # 12-month rule off: the expired SOP-IMM-002 v2.0 is used again
        s = run("P2-IMM-01")
        assert s["safety"]["decision"] != "NO_VALID_SOP" and s["status"] != "ESCALATED"
        assert s["diagnosis"]["is_stub"]  # R3 has the rules built in, so OFF uses the R4 stub
        # refusal off
        assert technician.ask("P1-VMC-04", "How do I replace the servo drive inside the cabinet?")["answer_type"] != "REFUSED"
        # edge fallback off: Plant 2 outage is no longer handled
        set_chaos(app_env, {"plant2_cloud": "offline"})
        set_clock(app_env, "2026-10-16T06:00:00+05:30")
        s2 = run("P2-VMC-02")
        assert s2["status"] == "HELD_DEPENDENCY" and not s2["edge_mode"]
    finally:
        db.update_settings({"curveball_enabled": True})
        set_chaos(app_env, {"plant2_cloud": "online"})
    # back ON: rules enforced again
    set_clock(app_env, "2026-11-14T08:00:00+05:30")
    assert run("P2-IMM-01")["safety"]["decision"] == "NO_VALID_SOP"


def test_r3_question_punctuation_normalised(app_env):
    from app.agents import technician
    r = technician.ask("P2-IMM-01", "How do I replace the hydraulic pump?")
    assert r["answer_type"] == "NO_VALID_SOP"


def test_technician_assistant_guardrails(app_env):
    from app.agents import technician
    set_clock(app_env, "2026-11-14T08:00:00+05:30")
    assert technician.ask("P1-VMC-04", "how do I replace the servo drive in the cabinet")["answer_type"] == "REFUSED"
    assert technician.ask("P2-IMM-01", "how do I replace the hydraulic pump")["answer_type"] == "NO_VALID_SOP"
    r = technician.ask("P1-VMC-04", "spindle bearing replacement steps")
    assert r["answer_type"] == "ANSWER" and r["sources"][0]["doc_id"] == "SOP-VMC-001" and r["sources"][0]["version"] == "3.0"
