"""Orchestrator: one explicit, deterministic state graph per predictive-maintenance event.

The same graph handles happy and exception paths. Nodes call read adapters,
specialist agents, deterministic rules, the approval engine and the Action
Layer. The orchestrator itself never writes to an enterprise system.

Node contract: node(state) -> Step
  Step("next", stage)            continue to another node
  Step("wait", status, reason)   persist and stop until an approval/queue/resume
  Step("end", status, reason)    terminal
"""
from __future__ import annotations

import json
import threading
import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable

import pandas as pd

from . import action_layer, approvals, curveball, db, faults, sensors, trace
from .adapters.enterprise import admin, historian
from .adapters.enterprise.base import ApiError, DependencyError
from .adapters.ml import MLUnavailable, get_ml_adapter
from .adapters.rag import RAGUnavailable
from .agents import diagnosis as dx_agent
from .agents import procurement as proc_agent
from .agents import scheduling as sched_agent
from .agents import spares as spares_agent
from .agents import work_order as wo_agent
from .rules import parts as parts_rule
from .rules import safety as safety_rule
from .rules import thresholds

TERMINAL = action_layer.TERMINAL | {"READY_FOR_MAINTENANCE"}
WAITING = {"WAITING_MAINTENANCE_REVIEW", "WAITING_SAFETY_APPROVAL", "WAITING_WORK_ORDER_APPROVAL", "WAITING_PLANNER",
           "WAITING_VP_APPROVAL", "WAITING_PROCUREMENT_APPROVAL", "QUEUED_OFFLINE", "HELD_DEPENDENCY"}
STAGE_STATUS = {
    "LOAD_CONTEXT": "ANOMALY_RECEIVED", "DATA_QUALITY": "ANOMALY_RECEIVED", "ML_SCORE": "ANOMALY_RECEIVED",
    "RISK_GATE": "ANOMALY_RECEIVED", "DIAGNOSIS": "DIAGNOSING", "CONFIDENCE_GATE": "DIAGNOSING", "SAFETY_GATE": "SAFETY_CHECK",
    "WO_DRAFT": "WORK_ORDER_DRAFTED", "WO_APPROVAL": "WORK_ORDER_DRAFTED", "WO_RELEASE": "WORK_ORDER_DRAFTED",
    "SCHEDULING": "SCHEDULING", "PLANNER_GATE": "SCHEDULING", "SPARES": "CHECKING_SPARES", "PROCUREMENT": "PROCUREMENT",
    "PR_APPROVAL": "PROCUREMENT", "FINALIZE": "FINALIZING",
}


_TRANSIENT: dict[str, Any] = {}  # in-run, non-persisted data (sensor dataframe)


@dataclass
class Step:
    kind: str
    value: str
    reason: str | None = None


# ------------------------------------------------------------------ state persistence
def new_state(machine: dict[str, Any], trigger: dict[str, Any]) -> dict[str, Any]:
    wid = f"MW-{time.strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}"
    return {
        "workflow_id": wid, "trace_id": f"TR-{uuid.uuid4().hex[:12]}", "status": "ANOMALY_RECEIVED", "stage": "LOAD_CONTEXT",
        "waiting_reason": None, "created_at": db.utcnow(), "updated_at": db.utcnow(), "sim_created_at": None,
        "machine": {k: machine.get(k) for k in ("machine_id", "plant", "plant_name", "machine_class", "oem", "model", "line", "criticality", "downtime_cost_inr_per_hour")},
        "trigger": trigger, "edge_mode": False,
        "data_quality": None, "ml": None, "diagnosis": None, "safety": None,
        "work_order": {"draft": None, "cmms_id": None, "status": None},
        "schedule": {"duration_hours": None, "proposal": None, "proposed_windows": [], "selected_window": None, "conflict": None,
                     "planner_decision": None, "request": None, "attempt": 1},
        "spares": {"required_parts": [], "plan": [], "reservation_ids": [], "transfer_ids": []},
        "procurement": {"items": [], "pending_approval": [], "status": None},
        "readiness": None, "errors": [], "retry_count": 0, "steps_executed": 0, "offline_queue_ids": [], "stubs_in_use": [],
    }


def save(state: dict[str, Any]) -> None:
    state["updated_at"] = db.utcnow()
    db.execute(
        "INSERT OR REPLACE INTO workflows(workflow_id, trace_id, machine_id, plant, status, stage, waiting_reason, risk, trigger_source, created_at, updated_at, sim_created_at, state_json) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (state["workflow_id"], state["trace_id"], state["machine"]["machine_id"], state["machine"]["plant"], state["status"], state["stage"],
         state["waiting_reason"], (state.get("ml") or {}).get("risk"), state["trigger"].get("source"), state["created_at"], state["updated_at"],
         state["sim_created_at"], json.dumps(state, default=str)))


def load(workflow_id: str) -> dict[str, Any] | None:
    r = db.query_one("SELECT state_json FROM workflows WHERE workflow_id=?", (workflow_id,))
    return json.loads(r["state_json"]) if r else None


def _ev(state: dict[str, Any], component: str, event: str, **kw: Any) -> None:
    trace.record(component=component, event=event, workflow_id=state["workflow_id"], trace_id=state["trace_id"],
                 machine_id=state["machine"]["machine_id"], sim_ts=state.get("_sim_now"), **kw)


def _sim(state: dict[str, Any]) -> pd.Timestamp:
    now = admin.sim_now()
    state["_sim_now"] = now.isoformat()
    return now


# ------------------------------------------------------------------ nodes
def n_load_context(s: dict[str, Any]) -> Step:
    m = historian.get_machine(s["machine"]["machine_id"])
    if m is None:
        return Step("end", "FAILED_SAFE", f"Unknown machine {s['machine']['machine_id']}")
    s["machine"].update({k: m.get(k) for k in s["machine"]})
    _ev(s, "Orchestrator", "context_loaded", tool="Historian.list_machines", output_summary=s["machine"])
    return Step("next", "DATA_QUALITY")


def n_data_quality(s: dict[str, Any]) -> Step:
    now = _sim(s)
    st = db.get_settings()
    start = (now - pd.Timedelta(days=18)).isoformat()
    t0 = time.perf_counter()
    res = historian.readings(s["machine"]["machine_id"], start=start, end=now.isoformat(), limit=5000, allow_edge=curveball.enabled())
    df, norm = sensors.normalize(res["readings"])
    q = sensors.quality(df, now, float(st["stale_feed_hours"]), 18 * 24)
    q.update({"source": res["source"], "degraded": res["degraded"], "degraded_reason": res.get("degraded_reason"), **norm})
    s["data_quality"] = q
    s["edge_mode"] = bool(res["degraded"])
    s["trigger"]["sensor_window"] = {"start": start, "end": now.isoformat(), "rows": q["rows"]}
    _ev(s, "SensorPipeline", "data_quality_checked", tool=f"Historian.readings ({res['source']})", model_version=sensors.PIPELINE_VERSION,
        latency_ms=round((time.perf_counter() - t0) * 1000, 1), status="OK" if q["usable"] else "FAILED",
        decision="USABLE" if q["usable"] else "NOT_USABLE", output_summary={k: q[k] for k in ("issues", "rows", "age_hours", "source")})
    if res["degraded"]:
        _ev(s, "EdgeP2", "edge_mode_engaged", status="DEGRADED", decision="EDGE_HISTORIAN", error=res.get("degraded_reason"))
    if not q["usable"]:
        return Step("end", "FAILED_SAFE", f"Sensor data not usable ({', '.join(q['issues'])}): no fresh prediction - not relying on the latest score")
    _TRANSIENT[s["workflow_id"]] = df
    return Step("next", "ML_SCORE")


def n_ml_score(s: dict[str, Any]) -> Step:
    now = pd.Timestamp(s["_sim_now"])
    df = _TRANSIENT.pop(s["workflow_id"], None)
    if df is None:  # resumed run: reload readings
        return Step("next", "DATA_QUALITY")
    if faults.get()["ml_down"]:
        _ev(s, "MLAdapter", "ml_unavailable", status="FAILED", error="ML adapter unavailable (Failure Lab fault injection)")
        return Step("end", "FAILED_SAFE", "ML adapter unavailable: no predictive decision made (safe degraded state)")
    adapter = get_ml_adapter()
    t0 = time.perf_counter()
    try:
        r = adapter.score(s["machine"], df, now)
    except MLUnavailable as e:
        _ev(s, "MLAdapter", "ml_unavailable", status="FAILED", error=str(e))
        return Step("end", "FAILED_SAFE", f"ML unavailable: {e} - no predictive decision")
    r.scored_at_edge = s["edge_mode"]
    s["ml"] = r.model_dump()
    if r.is_stub and "ML" not in s["stubs_in_use"]:
        s["stubs_in_use"].append("ML")
    _ev(s, "MLAdapter", "ml_scored", tool=adapter.name, model_version=r.model_version, latency_ms=round((time.perf_counter() - t0) * 1000, 1),
        decision=r.risk, output_summary={k: s["ml"][k] for k in ("health_score", "anomaly_score", "risk", "predicted_failure_window", "main_signals")})
    return Step("next", "RISK_GATE")


def n_risk_gate(s: dict[str, Any]) -> Step:
    st = db.get_settings()
    risk = s["ml"]["risk"]
    actionable = risk in st["actionable_risk_levels"]
    operator = s["trigger"].get("source") == "operator"
    _ev(s, "Rules", "risk_threshold_evaluated", decision="ACTIONABLE" if actionable else ("OPERATOR_REQUESTED" if operator else "NOT_ACTIONABLE"),
        input_summary={"risk": risk, "actionable_levels": st["actionable_risk_levels"], "trigger": s["trigger"].get("source")})
    if not actionable and not operator:
        return Step("end", "MONITORING_ONLY", f"Risk {risk} below action threshold - machine stays under monitoring, no work order")
    if s["edge_mode"]:
        if risk == "HIGH":
            _ev(s, "EdgeP2", "critical_anomaly_alert_local", status="ALERT", decision="LOCAL_ALERT",
                output_summary="Plant 2 edge raised a local critical anomaly alert to the shift supervisor")
        return _defer_cloud_step(s, "DIAGNOSIS", "Plant 2 cloud link down: cloud diagnosis (RAG/LLM) deferred; local score + alert done at edge")
    return Step("next", "DIAGNOSIS")


def _defer_cloud_step(s: dict[str, Any], stage: str, reason: str) -> Step:
    s["stage"] = stage
    existing = db.query_one("SELECT queue_id FROM offline_queue WHERE workflow_id=? AND kind='DEFERRED_STEP' AND status='QUEUED'", (s["workflow_id"],))
    if not existing:
        qid = f"Q-{uuid.uuid4().hex[:8].upper()}"
        db.execute("INSERT INTO offline_queue(queue_id, workflow_id, kind, action_type, payload_json, payload_hash, approval_ref, idempotency_key, reason, status, queued_at, sim_queued_at) "
                   "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                   (qid, s["workflow_id"], "DEFERRED_STEP", f"RESUME_{stage}", json.dumps({"stage": stage, "ml": s.get("ml")}, default=str),
                    None, None, f"{s['workflow_id']}:RESUME_{stage}:v1", reason, "QUEUED", db.utcnow(), s.get("_sim_now")))
        s["offline_queue_ids"].append(qid)
        _ev(s, "OfflineQueue", "step_deferred_offline", status="QUEUED", decision="DEFERRED", error=reason, data={"queue_id": qid})
    return Step("wait", "QUEUED_OFFLINE", reason)


def diagnose_with_parts(machine: dict[str, Any], ml: dict[str, Any], now: pd.Timestamp, symptom: str | None) -> tuple[dict[str, Any], list, Any]:
    """Diagnosis adapter + R4 parts validation (keep only evidence-backed parts).
    Shared by the workflow and scripts/eval_parts.py so the evaluation measures the real path."""
    res, hist, catalogue = dx_agent.run(machine=machine, ml=ml, sim_now=now, symptom=symptom)
    d = res.model_dump()
    sop_ref = d.get("sop") or {}
    cand = next((c for c in d.get("sop_candidates") or [] if c.get("eligible")), None) or {}
    kept, report = parts_rule.validate(required=d["required_parts"], failure_mode=d.get("failure_mode"), history=hist, catalogue=catalogue,
                                       sop_doc_id=sop_ref.get("doc_id") or cand.get("doc_id"), sop_version=sop_ref.get("version") or cand.get("version"),
                                       min_share=float(db.setting("parts_min_history_share")))
    d["required_parts"], d["parts_validation"] = kept, report
    return d, hist, res


def n_diagnosis(s: dict[str, Any]) -> Step:
    now = _sim(s)
    if curveball.enabled() and s["machine"]["machine_id"].startswith("P2") and action_layer.plant2_offline():
        return _defer_cloud_step(s, "DIAGNOSIS", "Plant 2 cloud link down: cloud diagnosis deferred")
    t0 = time.perf_counter()
    try:
        d, hist, res = diagnose_with_parts(s["machine"], s["ml"], now, s["trigger"].get("symptom"))
    except RAGUnavailable as e:
        _ev(s, "DiagnosisAgent", "rag_unavailable", status="FAILED", error=str(e))
        return Step("wait", "HELD_DEPENDENCY", f"RAG/diagnosis unavailable: no unsupported diagnosis - held for retry/escalation ({e})")
    report = d["parts_validation"]
    s["diagnosis"] = d
    s["_history_count"] = len(hist)
    if res.is_stub and "RAG" not in s["stubs_in_use"]:
        s["stubs_in_use"].append("RAG")
    if [r for r in report if not r["kept"]]:
        _ev(s, "Rules", "parts_validated", decision="PARTS_DROPPED", status="OK",
            output_summary=[f"{r['part_number']}: {r['reason']}" for r in report])
    _ev(s, "DiagnosisAgent", "diagnosis_produced", tool=f"DiagnosisAdapter:{res.rag_version}", prompt_version=res.rag_version,
        sop_version=f"{d['sop']['doc_id']} v{d['sop']['version']}" if d.get("sop") else None,
        latency_ms=round((time.perf_counter() - t0) * 1000, 1), decision=d.get("failure_mode") or "NO_RESULT",
        output_summary={"failure_mode": d["failure_mode"], "confidence": d["confidence"], "required_parts": [p["part_number"] for p in d["required_parts"]],
                        "citations": [f"{c['doc_id']} {c.get('version') or ''} {c.get('section') or ''}".strip() for c in d["citations"][:5]]})
    if not d.get("failure_mode"):
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=s["machine"]["machine_id"], gate="HUMAN_DIAGNOSIS",
                          reason=f"Diagnosis returned no result ({d.get('no_result_reason')})", impact="Automatic workflow stopped", sim_ts=s.get("_sim_now"))
        return Step("end", "ESCALATED", "No supported diagnosis - human diagnosis requested")
    return Step("next", "CONFIDENCE_GATE")


def n_confidence_gate(s: dict[str, Any]) -> Step:
    st = db.get_settings()
    conf = s["diagnosis"]["confidence"]
    adapter_status = s["diagnosis"].get("status")
    if adapter_status == "ESCALATE_RESTRICTED":
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=s["machine"]["machine_id"], gate="EHS_ESCALATION",
                          reason=f"Diagnosis {s['diagnosis']['failure_mode']} is restricted work ({s['diagnosis'].get('safety_classification')})",
                          impact="No procedural guidance; electrical team under Electrical Work Permit", sim_ts=s.get("_sim_now"))
        _ev(s, "Rules", "confidence_routed", decision="ESCALATE_RESTRICTED", input_summary={"adapter_status": adapter_status})
        return Step("end", "SAFETY_BLOCKED", "Diagnosis adapter classified the work as restricted - refused and escalated to EHS")
    if adapter_status:
        # The adapter (R3) owns its confidence scale; route on its status, not on our numeric thresholds.
        route = {"OK": "CONTINUE", "NO_VALID_SOP": "CONTINUE", "LOW_CONFIDENCE": "REVIEW"}.get(adapter_status, "HUMAN_DIAGNOSIS")
    else:
        route = thresholds.confidence_route(conf, st)
    if route == "CONTINUE":
        _ev(s, "Rules", "confidence_routed", decision="CONTINUE",
            input_summary={"confidence": conf, "routed_on": f"adapter status {adapter_status}" if adapter_status else f"threshold {st['confidence_continue']}"})
        return Step("next", "SAFETY_GATE")
    if route == "HUMAN_DIAGNOSIS":
        _ev(s, "Rules", "confidence_routed", decision="HUMAN_DIAGNOSIS", input_summary={"confidence": conf, "review_at": st["confidence_review"]})
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=s["machine"]["machine_id"], gate="HUMAN_DIAGNOSIS",
                          reason=(f"Diagnosis adapter returned {adapter_status}" if adapter_status else f"Diagnosis confidence {conf} below {st['confidence_review']}"),
                          impact="Automatic workflow stopped; expert diagnosis needed",
                          payload={"diagnosis": {k: s["diagnosis"][k] for k in ("failure_mode", "confidence", "alternatives")}}, sim_ts=s.get("_sim_now"))
        return Step("end", "ESCALATED", f"Confidence {conf} < {st['confidence_review']}: automatic workflow stopped, human diagnosis requested")
    a = approvals.latest(s["workflow_id"], "LOW_CONFIDENCE_REVIEW")
    if a is None or a["status"] in ("EXPIRED",):
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=s["machine"]["machine_id"], gate="LOW_CONFIDENCE_REVIEW",
                          reason=(f"Diagnosis {s['diagnosis']['failure_mode']} returned LOW_CONFIDENCE by the {s['diagnosis'].get('adapter')} adapter (confidence {conf}; below its threshold or no matching history)"
                                  if adapter_status else
                                  f"Diagnosis {s['diagnosis']['failure_mode']} confidence {conf} is in the review band ({st['confidence_review']}-{st['confidence_continue']})"),
                          impact="Workflow paused until a Maintenance Manager / expert confirms the diagnosis",
                          payload={"diagnosis": {k: s["diagnosis"][k] for k in ("failure_mode", "confidence", "explanation", "alternatives")}},
                          sim_ts=s.get("_sim_now"))
        _ev(s, "Rules", "confidence_routed", decision="REVIEW", input_summary={"confidence": conf})
        return Step("wait", "WAITING_MAINTENANCE_REVIEW", "Low-confidence diagnosis awaiting Maintenance Manager review")
    if a["status"] == "PENDING":
        return Step("wait", "WAITING_MAINTENANCE_REVIEW", "Low-confidence diagnosis awaiting Maintenance Manager review")
    if a["status"] == "APPROVED":
        return Step("next", "SAFETY_GATE")
    return Step("end", "ESCALATED", "Maintenance Manager rejected the diagnosis - human diagnosis")


def n_safety_gate(s: dict[str, Any]) -> Step:
    now = _sim(s)
    if s.get("safety") is None or s["safety"].get("_evaluated_for") != s["diagnosis"]["failure_mode"]:
        d = s["diagnosis"]
        res = safety_rule.evaluate(model=s["machine"]["model"], sim_now=now, sop_doc_id=(d.get("sop") or {}).get("doc_id") or _first_candidate(d),
                                   sop_version=(d.get("sop") or {}).get("version"), parts=d["required_parts"],
                                   require_ehs_for_sensitive=bool(db.setting("require_ehs_for_safety_sensitive")),
                                   recommended_action=d.get("recommended_action") or "")
        res["_evaluated_for"] = d["failure_mode"]
        s["safety"] = res
        _ev(s, "SafetyRules", "safety_gate_evaluated", decision=res["decision"], sop_version=f"{res['eligible_sop']} v{res['sop_version']}" if res["eligible_sop"] else None,
            status="OK" if res["decision"] == "PASS" else "BLOCKED" if res["decision"] in ("NO_VALID_SOP", "REFUSE_EHS_ESCALATION") else "PENDING",
            output_summary={"decision": res["decision"], "reasons": res["reasons"], "restricted_parts": [p["part_number"] for p in res["restricted_parts"]]})
    res = s["safety"]
    mid = s["machine"]["machine_id"]
    if res["decision"] == "NO_VALID_SOP":
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=mid, gate="NO_VALID_SOP_ESCALATION",
                          reason="; ".join(res["reasons"]), impact="No procedural guidance or work order issued", payload={"checks": res.get("all_version_checks")},
                          sim_ts=s.get("_sim_now"))
        return Step("end", "ESCALATED", "NO VALID CURRENT SOP - procedural guidance stopped, escalated to EHS / human")
    if res["decision"] == "REFUSE_EHS_ESCALATION":
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=mid, gate="EHS_ESCALATION",
                          reason="; ".join(res["reasons"]), impact="Restricted work refused; permit-holder team must plan it", sim_ts=s.get("_sim_now"))
        return Step("end", "SAFETY_BLOCKED", "Restricted (HV / confined-space) work refused and escalated to EHS")
    if res["decision"] == "HUMAN_SAFETY_APPROVAL":
        a = approvals.latest(s["workflow_id"], "SAFETY_APPROVAL")
        if a is None or a["status"] == "EXPIRED":
            approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=mid, gate="SAFETY_APPROVAL",
                              reason="; ".join(res["reasons"]), impact="Work order cannot be drafted until EHS approves the safety plan",
                              payload={"restricted_parts": res["restricted_parts"], "sensitive": res["sensitive_reasons"], "blocked_sections": res["blocked_sections"]},
                              sim_ts=s.get("_sim_now"))
            return Step("wait", "WAITING_SAFETY_APPROVAL", "Safety-sensitive / permit work awaiting EHS approval")
        if a["status"] == "PENDING":
            return Step("wait", "WAITING_SAFETY_APPROVAL", "Safety-sensitive / permit work awaiting EHS approval")
        if a["status"] != "APPROVED":
            return Step("end", "SAFETY_BLOCKED", "EHS did not approve the safety plan")
    return Step("next", "WO_DRAFT")


def _first_candidate(d: dict[str, Any]) -> str | None:
    c = d.get("sop_candidates") or []
    return c[0]["doc_id"] if c else None


def n_wo_draft(s: dict[str, Any]) -> Step:
    now = _sim(s)
    if not s["work_order"]["draft"]:
        hist = dx_agent.history(s["machine"])
        draft = wo_agent.draft(wf=s, sim_now=now, history=hist, fallback_hours=float(db.setting("default_repair_hours")))
        s["work_order"]["draft"] = draft
        _ev(s, "WorkOrderAgent", "work_order_drafted", sop_version=", ".join(f"{r['doc_id']} v{r['version']}" for r in draft["sop_references"]),
            output_summary={"title": draft["title"], "priority": draft["priority"], "steps": len(draft["steps"]), "parts": draft["parts"],
                            "duration_h": draft["estimated_duration_hours"]})
    payload = {k: v for k, v in s["work_order"]["draft"].items() if k != "duration_basis"}
    r = action_layer.execute(s, "CMMS_CREATE_DRAFT", payload, sim_ts=s.get("_sim_now"))
    return _after_action(s, r, on_ok=lambda resp: _set_wo(s, resp, "DRAFT"), next_stage="WO_APPROVAL")


def _set_wo(s: dict[str, Any], resp: dict[str, Any], status: str) -> None:
    s["work_order"]["cmms_id"] = resp.get("wo_number", s["work_order"]["cmms_id"])
    s["work_order"]["status"] = resp.get("status", status)


def _after_action(s: dict[str, Any], r: action_layer.ActionResult, on_ok: Callable[[Any], None] | None, next_stage: str) -> Step:
    if r.status == "CONFIRMED":
        if on_ok:
            on_ok(r.response)
        return Step("next", next_stage)
    if r.status == "QUEUED":
        if r.queue_id and r.queue_id not in s["offline_queue_ids"]:
            s["offline_queue_ids"].append(r.queue_id)
        return Step("wait", "QUEUED_OFFLINE", f"{r.action_type} queued (not submitted): {r.error}")
    s["errors"].append({"action": r.action_type, "error": r.error, "at": db.utcnow()})
    if r.status == "BLOCKED":
        return Step("end", "FAILED_SAFE", f"{r.action_type} blocked by Action Layer: {r.error}")
    return Step("wait", "HELD_DEPENDENCY", f"{r.action_type} failed - not reported as success: {r.error}")


def n_wo_approval(s: dict[str, Any]) -> Step:
    a = approvals.latest(s["workflow_id"], "WORK_ORDER_RELEASE")
    if a is None or a["status"] == "EXPIRED":
        d = s["work_order"]["draft"]
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=s["machine"]["machine_id"], gate="WORK_ORDER_RELEASE",
                          reason=f"Release predictive WO {s['work_order']['cmms_id']} ({d['priority']}, {d['estimated_duration_hours']} h)",
                          impact=f"Machine downtime cost INR {s['machine']['downtime_cost_inr_per_hour']:,}/h; parts {', '.join(p['part_number'] for p in d['parts'])}",
                          payload={"wo_number": s["work_order"]["cmms_id"], "draft": d}, sim_ts=s.get("_sim_now"))
        return Step("wait", "WAITING_WORK_ORDER_APPROVAL", "Work order DRAFT awaiting Maintenance Manager release approval")
    if a["status"] == "PENDING":
        return Step("wait", "WAITING_WORK_ORDER_APPROVAL", "Work order DRAFT awaiting Maintenance Manager release approval")
    if a["status"] == "APPROVED":
        return Step("next", "WO_RELEASE")
    return Step("end", "REJECTED", "Maintenance Manager rejected work-order release")


def n_wo_release(s: dict[str, Any]) -> Step:
    _sim(s)
    r = action_layer.execute(s, "CMMS_RELEASE", {"wo_number": s["work_order"]["cmms_id"]}, sim_ts=s.get("_sim_now"))
    return _after_action(s, r, on_ok=lambda resp: _set_wo(s, resp, "RELEASED"), next_stage="SCHEDULING")


def n_scheduling(s: dict[str, Any]) -> Step:
    now = _sim(s)
    sc = s["schedule"]
    if sc["proposal"] is None:
        dur = float(s["work_order"]["draft"]["estimated_duration_hours"])
        prop = sched_agent.propose(machine_id=s["machine"]["machine_id"], duration_h=dur, failure_window=s["ml"]["predicted_failure_window"],
                                   sim_now=now, notice_target_h=float(db.setting("planner_notice_hours")))
        sc.update(duration_hours=dur, proposal=prop, proposed_windows=prop["candidates"], next_start=prop["selected"]["start"])
        req = s["trigger"].get("requested_start")
        if req and pd.Timestamp(req) > now:
            sc["next_start"] = req
            prop["rationale"].append(f"Maintenance team requested start {req} (overrides the agent's suggestion {prop['selected']['start']}); planner decides")
        _ev(s, "SchedulingAgent", "window_proposed", tool="Planning.windows", output_summary={"selected": prop["selected"], "rationale": prop["rationale"]})
    payload = {"machine_id": s["machine"]["machine_id"], "wo_number": s["work_order"]["cmms_id"], "start": sc["next_start"],
               "duration_hours": sc["duration_hours"], "reason": f"Predictive maintenance {s['diagnosis']['failure_mode']} ({s['workflow_id']})",
               "risk_if_deferred": sc["proposal"]["risk_if_deferred"], "override": bool(sc.get("override"))}
    r = action_layer.execute(s, "PLANNING_REQUEST", payload, logical=f"v{sc['attempt']}", sim_ts=s.get("_sim_now"))
    if r.status != "CONFIRMED":
        return _after_action(s, r, None, "SPARES")
    resp = r.response
    sc["request"] = {k: resp.get(k) for k in ("request_id", "status", "planner_message", "start", "duration_hours", "counter_proposals", "conflicts")}
    if resp.get("status") == "CONFIRMED":
        sc["selected_window"] = {"start": resp["start"], "duration_hours": resp["duration_hours"], "request_id": resp["request_id"]}
        sc["conflict"] = None
        _ev(s, "SchedulingAgent", "window_confirmed", decision="CONFIRMED", output_summary=sc["selected_window"])
        return Step("next", "SPARES")
    sc["conflict"] = {"status": resp.get("status"), "message": resp.get("planner_message"), "counter_proposals": resp.get("counter_proposals", []),
                      "conflicts": [{k: c.get(k) for k in ("shift_start", "order_priority", "customer", "planned_qty", "part_number")} for c in resp.get("conflicts", [])]}
    _ev(s, "SchedulingAgent", "production_conflict", status="PENDING", decision=resp.get("status"), output_summary=sc["conflict"])
    return Step("next", "PLANNER_GATE")


def n_planner_gate(s: dict[str, Any]) -> Step:
    sc = s["schedule"]
    mid = s["machine"]["machine_id"]
    if sc.get("vp_approval_id"):
        a = approvals.get(sc["vp_approval_id"])
        if a and a["status"] == "PENDING":
            return Step("wait", "WAITING_VP_APPROVAL", "P1-CRITICAL override awaiting VP Manufacturing")
        sc["vp_approval_id"] = None
        if a and a["status"] == "APPROVED":
            sc["override"], sc["attempt"] = True, sc["attempt"] + 1
            sc["planner_decision"] = {"choice": "override", "approved_by": a["decided_by"]}
            return Step("next", "SCHEDULING")
        # VP rejected / expired: back to the planner without the override option
        sc["override_rejected"] = True
        sc["planner_approval_attempt"] = None
    a = approvals.get(sc["planner_approval_id"]) if sc.get("planner_approval_attempt") == sc["attempt"] and sc.get("planner_approval_id") else None
    if a is None or a["status"] == "EXPIRED":
        c = sc["conflict"] or {}
        a = approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=mid, gate="PLANNER_DECISION",
                          reason=f"Planner {c.get('status')}: {c.get('message')}",
                          impact=f"Failure risk {s['ml']['risk']} ({s['ml']['predicted_failure_window']}) vs production impact: "
                                 + ", ".join(f"{x['order_priority']} {x['customer']} qty {x['planned_qty']}" for x in c.get("conflicts", [])[:3]),
                          payload={"attempt": sc["attempt"], "requested_start": sc["next_start"], "status": c.get("status"),
                                   "counter_proposals": c.get("counter_proposals", []), "conflicts": c.get("conflicts", []),
                                   "override_available": c.get("status") == "REJECTED" and not sc.get("override_rejected")},
                          sim_ts=s.get("_sim_now"))
        sc["planner_approval_id"], sc["planner_approval_attempt"] = a["approval_id"], sc["attempt"]
        return Step("wait", "WAITING_PLANNER", "Production conflict awaiting Planner decision")
    if a["status"] == "PENDING":
        return Step("wait", "WAITING_PLANNER", "Production conflict awaiting Planner decision")
    if a["status"] == "REJECTED":
        return Step("end", "REJECTED", "Planner rejected all maintenance windows - escalate via Maintenance Manager")
    data = (a.get("decision") or {})
    choice = data.get("choice", "counter_proposal")
    cps = (sc["conflict"] or {}).get("counter_proposals", [])
    if choice == "accept_requested" and (sc["conflict"] or {}).get("status") == "PENDING_PLANNER":
        sc["selected_window"] = {"start": sc["next_start"], "duration_hours": sc["duration_hours"], "request_id": (sc.get("request") or {}).get("request_id"),
                                 "confirmed_by": f"{a['decided_by']} (Planner)"}
        sc["planner_decision"] = {"choice": choice, "by": a["decided_by"]}
        _ev(s, "SchedulingAgent", "window_confirmed", decision="PLANNER_ACCEPTED", output_summary=sc["selected_window"], approval_id=a["approval_id"])
        return Step("next", "SPARES")
    if choice == "request_override":
        if (sc["conflict"] or {}).get("status") != "REJECTED" or sc.get("override_rejected"):
            return Step("end", "FAILED_SAFE", "Override requested but not applicable")
        vp = approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=mid, gate="P1_OVERRIDE",
                               reason=f"Planner requests P1-CRITICAL override for window {sc['next_start']}",
                               impact="; ".join(f"{x['order_priority']} {x['customer']} qty {x['planned_qty']} at {x['shift_start']}" for x in (sc['conflict'] or {}).get('conflicts', [])),
                               payload={"requested_start": sc["next_start"], "planner": a["decided_by"]}, sim_ts=s.get("_sim_now"))
        sc["vp_approval_id"] = vp["approval_id"]
        return Step("wait", "WAITING_VP_APPROVAL", "P1-CRITICAL override awaiting VP Manufacturing")
    idx = int(data.get("index", 0))
    if not cps or idx >= len(cps):
        return Step("end", "FAILED_SAFE", "Planner chose a counter-proposal that does not exist")
    sc["next_start"] = cps[idx]["start"]
    sc["attempt"] += 1
    sc["override"] = False
    sc["planner_decision"] = {"choice": "counter_proposal", "index": idx, "start": cps[idx]["start"], "by": a["decided_by"]}
    return Step("next", "SCHEDULING")


def n_spares(s: dict[str, Any]) -> Step:
    _sim(s)
    sp = s["spares"]
    parts = s["work_order"]["draft"]["parts"]
    sp["required_parts"] = parts
    if not sp["plan"]:
        sp["plan"] = spares_agent.plan(plant=s["machine"]["plant"], parts=parts)
        _ev(s, "SparesAgent", "spares_planned", tool="Inventory.part", output_summary=[{k: r[k] for k in ("part_number", "route", "rationale")} for r in sp["plan"]])
    wo = s["work_order"]["cmms_id"]
    for row in sp["plan"]:
        if row["route"] == "RESERVE_LOCAL" and not row.get("result"):
            r = action_layer.execute(s, "INVENTORY_RESERVE", {"part_number": row["part_number"], "plant": s["machine"]["plant"], "qty": row["qty"], "wo_number": wo},
                                     logical=row["part_number"], sim_ts=s.get("_sim_now"))
            if r.status != "CONFIRMED":
                if r.status == "FAILED":
                    sp["plan"] = []  # stock changed under us: re-plan on resume
                return _after_action(s, r, None, "SPARES")
            row["result"] = {"reservation_id": r.response["reservation_id"], "status": r.response["status"]}
            sp["reservation_ids"].append(r.response["reservation_id"])
        elif row["route"] == "TRANSFER" and not row.get("result"):
            r = action_layer.execute(s, "INVENTORY_TRANSFER", {"part_number": row["part_number"], "from_plant": row["source_plant"], "to_plant": s["machine"]["plant"],
                                                              "qty": row["qty"], "wo_number": wo}, logical=row["part_number"], sim_ts=s.get("_sim_now"))
            if r.status != "CONFIRMED":
                if r.status == "FAILED":
                    sp["plan"] = []
                return _after_action(s, r, None, "SPARES")
            row["result"] = {"transfer_id": r.response["transfer_id"], "status": r.response["status"], "eta": r.response["eta"]}
            sp["transfer_ids"].append(r.response["transfer_id"])
    need = [r for r in sp["plan"] if r["route"] == "PROCURE"]
    return Step("next", "PROCUREMENT" if need else "FINALIZE")


def n_procurement(s: dict[str, Any]) -> Step:
    now = _sim(s)
    pc = s["procurement"]
    need = [r for r in s["spares"]["plan"] if r["route"] == "PROCURE"]
    win = (s["schedule"].get("selected_window") or {}).get("start")
    needed_by = pd.Timestamp(win) if win else now + pd.Timedelta(hours=sched_agent.deadline_hours(s["ml"]["predicted_failure_window"]))
    for row in need:
        item = next((i for i in pc["items"] if i["part_number"] == row["part_number"]), None)
        if item is None:
            opts = proc_agent.compare(row["part_number"], _preferred(row), now, needed_by)
            choice = proc_agent.choose(opts, row.get("criticality"))
            pr = proc_agent.draft_pr(part=row, plant=s["machine"]["plant"], wo_number=s["work_order"]["cmms_id"], choice=choice, needed_by=needed_by,
                                     workflow_id=s["workflow_id"], failure_mode=s["diagnosis"]["failure_mode"],
                                     downtime_cost=int(s["machine"]["downtime_cost_inr_per_hour"] or 0))
            notice_days = (needed_by - now).total_seconds() / 86400
            item = {"part_number": row["part_number"], "quotes": opts, "choice": {k: choice[k] for k in ("supplier_id", "supplier_name", "express", "basis", "price_inr", "lead_time_days", "express_lead_time_days")},
                    "draft_pr": pr, "amount": pr["expected_amount_inr"], "requires_approval": pr["requires_approval"],
                    "notice_days": round(notice_days, 1), "notice_target_days": db.setting("procurement_notice_days"),
                    "shortfall": bool(choice.get("shortfall")), "pr_number": None, "status": "DRAFT"}
            pc["items"].append(item)
            _ev(s, "ProcurementAgent", "pr_drafted", tool="Supplier.lead_time", decision="APPROVAL_REQUIRED" if pr["requires_approval"] else "AUTO_RELEASE",
                output_summary={"part": row["part_number"], "supplier": choice["supplier_id"], "express": choice["express"], "amount_inr": pr["expected_amount_inr"]})
        if item["pr_number"] is None:
            r = action_layer.execute(s, "PROCUREMENT_CREATE_PR", item["draft_pr"], logical=row["part_number"], sim_ts=s.get("_sim_now"))
            if r.status != "CONFIRMED":
                return _after_action(s, r, None, "PROCUREMENT")
            item.update(pr_number=r.response["pr_number"], status=r.response["status"], expected_delivery=r.response.get("expected_delivery"),
                        total_value_inr=r.response.get("total_value_inr"))
    pending = [i for i in pc["items"] if i["status"] == "PENDING_APPROVAL"]
    pc["pending_approval"] = [i["pr_number"] for i in pending]
    pc["status"] = "PENDING_APPROVAL" if pending else "RELEASED"
    return Step("next", "PR_APPROVAL" if pending else "FINALIZE")


def _preferred(row: dict[str, Any]) -> str | None:
    from .adapters.enterprise import inventory
    try:
        return inventory.part(row["part_number"]).get("preferred_supplier")
    except (DependencyError, ApiError):
        return None


def n_pr_approval(s: dict[str, Any]) -> Step:
    pc = s["procurement"]
    pending = [i for i in pc["items"] if i["status"] == "PENDING_APPROVAL"]
    if not pending:
        return Step("next", "FINALIZE")
    a = approvals.latest(s["workflow_id"], "PR_APPROVAL")
    if a is None or a["status"] == "EXPIRED":
        total = sum(int(i["total_value_inr"]) for i in pending)
        approvals.request(workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=s["machine"]["machine_id"], gate="PR_APPROVAL",
                          reason=f"{len(pending)} PR(s) above INR 2,00,000: " + ", ".join(f"{i['pr_number']} {i['part_number']} INR {int(i['total_value_inr']):,}" for i in pending),
                          impact=f"Total INR {total:,}; needed by {pending[0]['draft_pr']['needed_by']}",
                          payload={"prs": [{k: i.get(k) for k in ("pr_number", "part_number", "total_value_inr", "choice", "expected_delivery")} for i in pending]},
                          sim_ts=s.get("_sim_now"))
        return Step("wait", "WAITING_PROCUREMENT_APPROVAL", "PR above INR 2 lakh awaiting Procurement Manager approval")
    if a["status"] == "PENDING":
        return Step("wait", "WAITING_PROCUREMENT_APPROVAL", "PR above INR 2 lakh awaiting Procurement Manager approval")
    decision = "APPROVED" if a["status"] == "APPROVED" else "REJECTED"
    _sim(s)
    for i in pending:
        r = action_layer.execute(s, "PROCUREMENT_DECISION", {"pr_number": i["pr_number"], "decision": decision}, logical=i["pr_number"], sim_ts=s.get("_sim_now"))
        if r.status != "CONFIRMED":
            return _after_action(s, r, None, "PR_APPROVAL")
        i["status"] = r.response["status"]
    pc["status"] = "RELEASED" if decision == "APPROVED" else "REJECTED"
    if decision == "REJECTED":
        return Step("end", "REJECTED", "Procurement Manager rejected the purchase requisition - parts not secured")
    return Step("next", "FINALIZE")


def n_finalize(s: dict[str, Any]) -> Step:
    now = _sim(s)
    win = s["schedule"].get("selected_window")
    if win and s["work_order"].get("status") != "SCHEDULED":
        r = action_layer.execute(s, "CMMS_SCHEDULE", {"wo_number": s["work_order"]["cmms_id"], "scheduled_start": win["start"]}, sim_ts=s.get("_sim_now"))
        if r.status != "CONFIRMED":
            return _after_action(s, r, None, "FINALIZE")
        s["work_order"]["status"] = r.response.get("status", "SCHEDULED")
    start = pd.Timestamp(win["start"]) if win else None
    issues = []
    for row in s["spares"]["plan"]:
        if row["route"] == "TRANSFER" and start is not None and pd.Timestamp(row["result"]["eta"]) > start:
            issues.append(f"{row['part_number']} transfer ETA {row['result']['eta'][:16]} is after window start")
    for i in s["procurement"]["items"]:
        if start is not None and i.get("expected_delivery") and pd.Timestamp(i["expected_delivery"]).date() > start.date():
            issues.append(f"{i['part_number']} PR delivery {i['expected_delivery']} is after window start {start.date()} - reschedule may be needed")
    s["readiness"] = {"window": win, "parts_ready_for_window": not issues, "issues": issues, "evaluated_at_sim": now.isoformat()}
    _ev(s, "Orchestrator", "maintenance_readiness", decision="READY" if not issues else "READY_WITH_ISSUES", output_summary=s["readiness"])
    if not s.get("job"):
        from . import jobs
        s["job"] = jobs.default_job(s)  # assigned to the plant's crew A; Maintenance Manager may reassign
    return Step("end", "READY_FOR_MAINTENANCE", "Planned, parts-routed, approved maintenance action" + (" (parts timing issues flagged)" if issues else ""))


NODES: dict[str, Callable[[dict[str, Any]], Step]] = {
    "LOAD_CONTEXT": n_load_context, "DATA_QUALITY": n_data_quality, "ML_SCORE": n_ml_score, "RISK_GATE": n_risk_gate,
    "DIAGNOSIS": n_diagnosis, "CONFIDENCE_GATE": n_confidence_gate, "SAFETY_GATE": n_safety_gate, "WO_DRAFT": n_wo_draft,
    "WO_APPROVAL": n_wo_approval, "WO_RELEASE": n_wo_release, "SCHEDULING": n_scheduling, "PLANNER_GATE": n_planner_gate,
    "SPARES": n_spares, "PROCUREMENT": n_procurement, "PR_APPROVAL": n_pr_approval, "FINALIZE": n_finalize,
}

# ------------------------------------------------------------------ runner
_LOCKS: dict[str, threading.Lock] = {}
_LOCKS_GUARD = threading.Lock()


def _lock(wid: str) -> threading.Lock:
    with _LOCKS_GUARD:
        return _LOCKS.setdefault(wid, threading.Lock())


def run(workflow_id: str, reason: str = "run") -> dict[str, Any] | None:
    with _lock(workflow_id):
        s = load(workflow_id)
        if s is None or s["status"] in TERMINAL:
            return s
        max_steps = int(db.setting("max_orchestrator_steps"))
        steps = 0
        if s["status"] in WAITING:
            _ev(s, "Orchestrator", "workflow_resumed", decision=reason, input_summary={"from_status": s["status"], "stage": s["stage"]})
        while True:
            if steps >= max_steps:
                s["status"], s["waiting_reason"] = "FAILED_SAFE", f"Maximum orchestrator steps ({max_steps}) reached - terminated"
                _ev(s, "Orchestrator", "max_steps_terminated", status="FAILED", error=s["waiting_reason"])
                break
            stage = s["stage"]
            s["status"] = STAGE_STATUS.get(stage, s["status"])
            s["waiting_reason"] = None
            save(s)
            steps += 1
            s["steps_executed"] = s.get("steps_executed", 0) + 1
            try:
                step = NODES[stage](s)
            except DependencyError as e:
                s["errors"].append({"stage": stage, "error": e.to_dict(), "at": db.utcnow()})
                s["retry_count"] += e.retries
                _ev(s, "Orchestrator", "dependency_unavailable", tool=e.service, status="FAILED", error=str(e), retry_count=e.retries)
                step = Step("wait", "HELD_DEPENDENCY", f"{e.service} unavailable ({e.kind}) at {stage}: workflow held, nothing assumed - resume when healthy")
            except ApiError as e:
                s["errors"].append({"stage": stage, "error": e.to_dict(), "at": db.utcnow()})
                _ev(s, "Orchestrator", "dependency_rejected", tool=e.service, status="FAILED", error=str(e))
                step = Step("wait", "HELD_DEPENDENCY", f"{e.service} rejected a read at {stage}: {e.detail}")
            except Exception as e:  # never leave a workflow silently stuck
                s["errors"].append({"stage": stage, "error": repr(e), "at": db.utcnow()})
                _ev(s, "Orchestrator", "node_exception", status="FAILED", error=repr(e))
                step = Step("end", "FAILED_SAFE", f"Unexpected error at {stage}: {type(e).__name__}: {e}")
            if step.kind == "next":
                s["stage"] = step.value
                continue
            s["status"], s["waiting_reason"] = step.value, step.reason
            _ev(s, "Orchestrator", "workflow_waiting" if step.kind == "wait" else "workflow_ended", decision=step.value,
                status="PENDING" if step.kind == "wait" else ("OK" if step.value == "READY_FOR_MAINTENANCE" else "ENDED"), output_summary=step.reason)
            break
        _TRANSIENT.pop(workflow_id, None)
        save(s)
        return s


def create(machine_id: str, trigger: dict[str, Any]) -> dict[str, Any]:
    m = historian.get_machine(machine_id)
    if m is None:
        raise KeyError(machine_id)
    s = new_state(m, trigger)
    try:
        s["sim_created_at"] = admin.get_clock()
    except DependencyError:
        s["sim_created_at"] = None
    save(s)
    trace.record(component="Orchestrator", event="workflow_created", workflow_id=s["workflow_id"], trace_id=s["trace_id"], machine_id=machine_id,
                 sim_ts=s["sim_created_at"], input_summary=trigger)
    return s


def list_workflows() -> list[dict[str, Any]]:
    rows = db.query("SELECT workflow_id, trace_id, machine_id, plant, status, stage, waiting_reason, risk, trigger_source, created_at, updated_at, sim_created_at FROM workflows ORDER BY created_at DESC")
    return rows
