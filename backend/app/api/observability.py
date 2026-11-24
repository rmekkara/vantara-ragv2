"""Observability, audit trail and integration health."""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import APIRouter, Depends, Query

from .. import db, documents, faults, fleet, metrics, runtime, success
from ..rules.policy import NO_COST_VIEW
from ..rules import sop as sop_rule
from ..adapters.enterprise import admin
from ..adapters.enterprise.base import ApiError, DependencyError, client
from ..adapters import r3_rag
from ..adapters.ml import get_ml_adapter
from ..adapters.rag import get_diagnosis_adapter
from ..config import ENV
from .deps import can_view
from .operations import DONE_OK, DONE_SAFE, _states

router = APIRouter(prefix="/api", tags=["observability"])


def _pct(vals: list[float], p: float) -> float | None:
    return metrics.pct(vals, p)


@router.get("/observability/summary")
def summary(ident: dict = Depends(can_view("observability"))) -> dict[str, Any]:
    states = _states()
    finished = [s for s in states if s["status"] in DONE_OK | DONE_SAFE]
    by_status: dict[str, int] = {}
    for s in states:
        by_status[s["status"]] = by_status.get(s["status"], 0) + 1
    ev = db.query("SELECT component, event, latency_ms, status, retry_count, ts, workflow_id FROM workflow_events")
    comp: dict[str, dict[str, Any]] = {}
    for e in ev:
        c = comp.setdefault(e["component"], {"events": 0, "failed": 0, "latencies": [], "retries": 0})
        c["events"] += 1
        c["failed"] += 1 if e["status"] in ("FAILED",) else 0
        c["retries"] += e["retry_count"] or 0
        if e["latency_ms"] is not None:
            c["latencies"].append(e["latency_ms"])
    agents = {k: {"events": v["events"], "failed": v["failed"], "retries": v["retries"], "p50_ms": _pct(v["latencies"], 50),
                  "p95_ms": _pct(v["latencies"], 95), "p99_ms": _pct(v["latencies"], 99)} for k, v in comp.items()}
    # end-to-end duration per workflow (wall clock) for finished workflows
    durations = []
    for s in finished:
        try:
            from datetime import datetime
            durations.append((datetime.fromisoformat(s["updated_at"]) - datetime.fromisoformat(s["created_at"])).total_seconds())
        except ValueError:
            pass
    stuck_cut = time.time() - 30 * 60
    from datetime import datetime
    stuck = [s["workflow_id"] for s in states if s["status"] not in DONE_OK | DONE_SAFE and s["status"] not in
             ("WAITING_MAINTENANCE_REVIEW", "WAITING_SAFETY_APPROVAL", "WAITING_WORK_ORDER_APPROVAL", "WAITING_PLANNER", "WAITING_VP_APPROVAL", "WAITING_PROCUREMENT_APPROVAL")
             and datetime.fromisoformat(s["updated_at"]).timestamp() < stuck_cut]
    dx = [s["diagnosis"] for s in states if s.get("diagnosis")]
    cited_sop = [d for d in dx if d.get("failure_mode")]
    eligible_cites = sum(1 for d in cited_sop if d.get("sop"))
    # measured, not assumed: re-check every WO draft's SOP references at the workflow's own sim time
    wo_checked = wo_valid = 0
    for s in states:
        d = (s.get("work_order") or {}).get("draft")
        if not d or not s.get("sim_created_at"):
            continue
        at = pd.Timestamp((s.get("readiness") or {}).get("evaluated_at_sim") or s.get("_sim_now") or s["sim_created_at"])
        for r in d["sop_references"]:
            doc = next((x for x in documents.load() if x.doc_id == r["doc_id"] and x.version == r["version"]), None)
            wo_checked += 1
            wo_valid += 1 if doc and sop_rule.check(doc, s["machine"]["model"], at)["eligible"] else 0
    tech = db.query("SELECT event FROM workflow_events WHERE component='TechnicianAssistant'")
    tech_counts: dict[str, int] = {}
    for t in tech:
        tech_counts[t["event"]] = tech_counts.get(t["event"], 0) + 1
    low_conf = [s for s in states if (s.get("diagnosis") or {}).get("confidence") is not None and s["diagnosis"]["confidence"] < float(db.setting("confidence_continue"))]
    low_conf_escalated = [s for s in low_conf if any(a for a in db.query("SELECT 1 FROM approvals WHERE workflow_id=? AND gate IN ('LOW_CONFIDENCE_REVIEW','HUMAN_DIAGNOSIS')", (s["workflow_id"],)))]
    res = fleet.results()
    sensor = {"scanned": len(res), "stale_or_frozen": sum(1 for r in res.values() if set((r.get("data_quality") or {}).get("issues", [])) & {"STALE_FEED", "FROZEN_SENSOR"}),
              "duplicates": sum(1 for r in res.values() if "DUPLICATE_READINGS" in (r.get("data_quality") or {}).get("issues", [])),
              "gaps": sum(1 for r in res.values() if "LARGE_GAPS" in (r.get("data_quality") or {}).get("issues", [])),
              "unit_conversions": sum((r.get("data_quality") or {}).get("unit_conversions", 0) for r in res.values()),
              "errors": sum(1 for r in res.values() if r.get("error")),
              "machines_with_issues": [{"machine_id": k, "issues": (v.get("data_quality") or {}).get("issues"), "error": v.get("error")} for k, v in res.items()
                                       if (v.get("data_quality") or {}).get("issues") or v.get("error")][:20]}
    risk_dist: dict[str, int] = {}
    for r in res.values():
        k = (r.get("ml") or {}).get("risk", "N/A")
        risk_dist[k] = risk_dist.get(k, 0) + 1
    eval_file = Path(ENV.eval_dir) / "ml_baseline_eval.json"
    ml_eval = json.loads(eval_file.read_text()) if eval_file.exists() else None
    parts_file = Path(ENV.eval_dir) / "parts_eval.json"
    parts_eval = json.loads(parts_file.read_text()) if parts_file.exists() else None
    pend = db.query("SELECT gate, COUNT(*) n, MIN(requested_at) oldest FROM approvals WHERE status='PENDING' GROUP BY gate")
    actions = db.query("SELECT action_type, status, COUNT(*) n, SUM(attempts) attempts FROM action_records GROUP BY action_type, status")
    return {
        "workflows": {"total": len(states), "by_status": by_status, "finished": len(finished),
                      "success_rate": round(sum(1 for s in finished if s["status"] in DONE_OK) / len(finished), 3) if finished else None,
                      "failed_safe": sum(1 for s in finished if s["status"] in DONE_SAFE), "stuck": stuck,
                      "max_step_terminations": db.query_one("SELECT COUNT(*) n FROM workflow_events WHERE event='max_steps_terminated'")["n"],
                      "e2e_p50_s": _pct(durations, 50), "e2e_p95_s": _pct(durations, 95)},
        "agents": agents, "tools": metrics.snapshot(), "actions": actions, "approvals_pending": pend,
        "queue": db.query("SELECT status, COUNT(*) n FROM offline_queue GROUP BY status"),
        "ml": {"adapter": get_ml_adapter().name, "fleet_risk_distribution": risk_dist, "evaluation": ml_eval,
               "note": "Evaluation is of the STUB baseline scorer until R2's model is integrated. Target >=70% flagged >=24 h early."},
        "rag": {"adapter": get_diagnosis_adapter().name, "diagnoses": len(dx), "with_failure_mode": len(cited_sop),
                "eligible_sop_citation_rate": round(eligible_cites / len(cited_sop), 3) if cited_sop else None,
                "wo_sop_checked": wo_checked, "wo_sop_valid": wo_valid,
                "no_result_rate": round(sum(1 for d in dx if not d.get("failure_mode")) / len(dx), 3) if dx else None,
                "low_confidence": len(low_conf), "low_confidence_escalated": len(low_conf_escalated),
                "technician": tech_counts, "index": {"documents": len(documents.load()), "indexed": sum(1 for d in documents.load() if d.indexed),
                                                     "version": documents.INDEX_VERSION},
                "r3_evaluation": (r3_rag.status().get("metrics") if get_diagnosis_adapter().name == "R3-rag" else None),
                "parts_dropped_by_r4": sum(1 for x in dx for p in (x.get("parts_validation") or []) if not p.get("kept")),
                "not_measured": (["correct machine-model retrieval (separate metric)", "P95 retrieval latency"] if get_diagnosis_adapter().name == "R3-rag"
                                 else ["Hit@5", "correct machine-model retrieval", "P95 retrieval latency (labelled eval set)"]),
                "note": ("Retrieval metrics below are R3's own evaluation (34 labelled cases), reported as delivered."
                         if get_diagnosis_adapter().name == "R3-rag" else "Retrieval quality metrics require R3's labelled evaluation set; not fabricated here.")},
        "parts": parts_eval,
        "sensor": sensor,
        "cost": {"llm_calls": 0, "tokens": 0, "cost_per_workflow_inr": 0.0, "note": "No LLM is configured: explanations are deterministic templates."},
        "runtime": runtime.state(), "faults": faults.get(),
    }


@router.get("/success")
def success_scorecard(ident: dict = Depends(can_view("observability"))) -> dict[str, Any]:
    """Deck success targets vs what the app measures, plus R2's costs (cost-redacted roles get no costs)."""
    out = success.scorecard(summary(ident))
    if ident["role"] not in NO_COST_VIEW:
        out["business_case"] = success.business_case(out["baseline"])
    return out


@router.get("/rag/status")
def rag_status() -> dict[str, Any]:
    st = r3_rag.status()
    st.pop("build_report", None)
    return {"active_adapter": get_diagnosis_adapter().name, "r3": st}


@router.get("/audit")
def audit(ident: dict = Depends(can_view("audit")), q: str | None = None, workflow_id: str | None = None, machine_id: str | None = None, component: str | None = None,
          status: str | None = None, limit: int = Query(300, le=2000)) -> list[dict[str, Any]]:
    sql, params = "SELECT * FROM workflow_events WHERE 1=1", []
    for col, val in (("workflow_id", workflow_id), ("machine_id", machine_id), ("component", component), ("status", status)):
        if val:
            sql += f" AND {col}=?"
            params.append(val)
    if q:
        sql += " AND (event LIKE ? OR trace_id LIKE ? OR workflow_id LIKE ? OR decision LIKE ? OR tool LIKE ? OR sop_version LIKE ? OR error LIKE ? OR approval_id LIKE ?)"
        params.extend([f"%{q}%"] * 8)
    sql += " ORDER BY id DESC LIMIT ?"
    params.append(limit)
    rows = db.query(sql, params)
    for r in rows:
        r.pop("data_json", None)
    return rows


@router.get("/audit/enterprise")
def enterprise_audit(limit: int = 200, ident: dict = Depends(can_view("audit"))) -> list[dict[str, Any]]:
    try:
        return admin.audit(limit)
    except (DependencyError, ApiError):
        return []


CHECKS = [
    ("Historian", "/historian/machines", {}),
    ("CMMS", "/cmms/work-orders", {"limit": 1}),
    ("Planning", "/planning/schedule", {"machine_id": "P1-VMC-01", "end": None}),
    ("Inventory", "/inventory/parts/SP-GEN-MCB-32", {}),
    ("Supplier", "/suppliers", {}),
    ("Procurement", "/procurement/requisitions", {}),
    ("Edge-P2", "/edge/p2/historian/machines/P2-VMC-01/readings", {"limit": 1}),
]


@router.get("/integrations/health")
def integrations() -> dict[str, Any]:
    out = []
    c = client()
    try:
        h = admin.health()
        mock = {"status": "UP", "sim_clock": h.get("sim_clock"), "plant2_cloud_offline": h.get("plant2_cloud_offline"), "latency_ms": h.get("latency_ms")}
    except DependencyError as e:
        mock = {"status": "DOWN", "error": str(e)}
    for name, path, params in CHECKS:
        t0 = time.perf_counter()
        try:
            c.request("GET", path, params=params, retry=False, timeout=3)
            st, err = "UP", None
        except DependencyError as e:
            st, err = ("OFFLINE" if e.kind == "offline" else "DOWN"), f"{e.kind}: {e.detail}"
        except ApiError as e:
            st, err = "ERROR", f"HTTP {e.status_code}: {e.detail}"
        lat = round((time.perf_counter() - t0) * 1000, 1)
        out.append({"name": name, "status": st, "latency_ms": lat, "error": err})
        db.execute("INSERT OR REPLACE INTO dependency_health(name, status, last_checked, latency_ms, detail) VALUES (?,?,?,?,?)", (name, st, db.utcnow(), lat, err))
    if mock.get("plant2_cloud_offline"):
        out.append({"name": "Historian (Plant 2 via cloud)", "status": "OFFLINE", "latency_ms": None, "error": "Plant 2 site link down - edge gateway in use"})
    ml, rag = get_ml_adapter(), get_diagnosis_adapter()
    f = faults.get()
    out.append({"name": "ML adapter", "status": "DOWN" if f["ml_down"] else "UP", "detail": ml.name, "stub": "STUB" in ml.name})
    r3 = r3_rag.status()
    if rag.name == "R3-rag":
        rag_detail = f"R3 {r3['rag_version']} · {r3['chunks']} chunks · {r3['dir']}"
    else:
        rag_detail = f"{rag.name}" + (f" — R3 not loaded: {r3['error']}" if r3["error"] else "")
    out.append({"name": "RAG adapter", "status": "DOWN" if f["rag_down"] else ("DEGRADED" if rag.name != "R3-rag" and r3["error"] else "UP"),
                "detail": rag_detail, "stub": "STUB" in rag.name})
    try:
        db.query_one("SELECT 1")
        out.append({"name": "Workflow DB (SQLite)", "status": "UP", "detail": ENV.db_path})
    except Exception as e:  # pragma: no cover
        out.append({"name": "Workflow DB (SQLite)", "status": "DOWN", "error": str(e)})
    q = db.query_one("SELECT COUNT(*) n FROM offline_queue WHERE status='QUEUED'")["n"]
    out.append({"name": "Edge / offline queue", "status": "QUEUED" if q else "EMPTY", "detail": f"{q} queued item(s)"})
    return {"mock_api_base_url": c.base_url, "auth_configured": c.auth_configured, "mock_api": mock, "services": out, "runtime": runtime.state()}
