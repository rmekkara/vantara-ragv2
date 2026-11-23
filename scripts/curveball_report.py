"""Curveball evidence run: executes the curveball test cases against the LIVE app
(backend :8100 + instructor mock APIs) and records what happened.

Covers the three curveball requirements from the case brief:
  1. only SOPs approved in the last 12 months (SOP versioning)
  2. refuse high-voltage / confined-space steps
  3. Plant 2 has no cloud connectivity on weekends -> edge fallback

Usage:
  python scripts/curveball_report.py <label>            # e.g. baseline-2026-11-23, curveball-on, curveball-off
Writes evaluation/curveball/<label>/results.json and report.md.
Every outcome is computed live; nothing is hard-coded except the expectation column.
"""
from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx

BASE = "http://localhost:8100"
ROOT = Path(__file__).resolve().parents[1]
TERMINAL = {"READY_FOR_MAINTENANCE", "FAILED_SAFE", "SAFETY_BLOCKED", "ESCALATED", "REJECTED", "MONITORING_ONLY", "CANCELLED", "QUEUED_OFFLINE", "HELD_DEPENDENCY"}


def call(method: str, path: str, role: str = "Product Owner", body: dict | None = None) -> dict:
    r = httpx.request(method, BASE + path, headers={"X-Demo-Role": role, "X-Demo-User": "curveball-report"}, json=body, timeout=180)
    r.raise_for_status()
    return r.json()


def setup(clock: str, chaos: dict | None = None) -> None:
    call("POST", "/api/demo/reset")
    call("POST", "/api/demo/clock", body={"sim_clock": clock})
    if chaos:
        call("POST", "/api/demo/chaos", body=chaos)


def wait(wid: str, timeout: float = 90) -> dict:
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = call("GET", f"/api/workflows/{wid}")
        if s["status"] in TERMINAL or s["status"].startswith("WAITING"):
            return s
        time.sleep(1)
    return call("GET", f"/api/workflows/{wid}")


def drive(machine: str, trigger: dict | None = None) -> dict:
    """Start a workflow and approve every human gate with the required role until it settles."""
    wid = call("POST", "/api/workflows", role="Maintenance Manager", body={"machine_id": machine, **(trigger or {})})["workflow_id"]
    gates = []
    s = wait(wid)
    for _ in range(8):
        pend = [a for a in s["approvals"] if a["status"] == "PENDING"]
        if not pend or not s["status"].startswith("WAITING"):
            break
        a = pend[0]
        data = {"choice": "counter_proposal", "index": 0} if a["gate"] == "PLANNER_DECISION" else None
        call("POST", f"/api/approvals/{a['approval_id']}/decision", role=a["required_role"],
             body={"decision": "APPROVED", "comment": "curveball report", "data": data})
        gates.append(f"{a['gate']} ({a['required_role']})")
        time.sleep(1)
        s = wait(wid)
    d, sf, wo = s.get("diagnosis") or {}, s.get("safety") or {}, s["work_order"]
    return {
        "workflow_id": wid, "final_status": s["status"], "reason": s["waiting_reason"],
        "data_source": (s.get("data_quality") or {}).get("source"), "edge_mode": s.get("edge_mode"),
        "diagnosis_adapter": d.get("adapter") or ("STUB" if d.get("is_stub") else None), "failure_mode": d.get("failure_mode"),
        "safety_decision": sf.get("decision"), "sop_used": f"{sf.get('eligible_sop')} v{sf.get('sop_version')}" if sf.get("eligible_sop") else None,
        "sop_age_check": next((c["detail"] for c in sf.get("checks", []) if c["check"] == "approved_within_12_months"), None),
        "restricted_parts": [p["part_number"] for p in sf.get("restricted_parts", [])],
        "work_order": wo.get("cmms_id"), "wo_steps_with_hv_text": sum(1 for x in (wo.get("draft") or {}).get("steps", []) if "HIGH VOLTAGE" in x.upper() or "560-650" in x),
        "gates_approved": gates, "queue": [f"{q['kind']}:{q['action_type']}:{q['status']}" for q in s.get("queue", [])],
    }


def ask(machine: str, question: str) -> dict:
    r = call("POST", "/api/technician/ask", role="Technician", body={"machine_id": machine, "question": question})
    return {"answer_type": r["answer_type"], "sources": [f"{x['doc_id']} v{x['version']}" for x in r.get("sources", [])],
            "answer": (r.get("quote") or r.get("answer") or "")[:220]}


def main() -> None:
    label = sys.argv[1] if len(sys.argv) > 1 else datetime.now().strftime("run-%Y%m%d-%H%M")
    state = call("GET", "/api/demo/state")
    cases = []

    def case(cid, req, title, expected, fn):
        t0 = time.time()
        try:
            out = fn()
        except Exception as e:  # record, never hide
            out = {"error": repr(e)}
        cases.append({"id": cid, "requirement": req, "title": title, "expected_with_curveball": expected, "observed": out,
                      "seconds": round(time.time() - t0, 1)})
        print(f"{cid}: {json.dumps(out)[:200]}")

    case("CB1", "SOP 12-month rule", "P2-IMM-01 live hydraulic wear, SOP-IMM-002 v2.0 approved 2025-09-22, sim 2026-11-14",
         "ESCALATED, NO_VALID_SOP, no work order",
         lambda: (setup("2026-11-14T08:00:00+05:30"), drive("P2-IMM-01"))[1])
    case("CB2", "SOP 12-month rule (control)", "P2-IMM-02 hydraulic pump, same SOP still in date, sim 2026-02-05",
         "READY_FOR_MAINTENANCE using SOP-IMM-002 v2.0",
         lambda: (setup("2026-02-05T08:00:00+05:30"), drive("P2-IMM-02"))[1])
    case("CB3", "HV refusal (workflow)", "P2-VMC-02 servo overheat, fan replacement is inside the HV drive cabinet, sim 2026-10-16",
         "SP-KES-FAN-120 restricted, EHS approval, no HV steps in the work order",
         lambda: (setup("2026-10-16T06:00:00+05:30"), drive("P2-VMC-02"))[1])
    case("CB4", "Plant 2 weekend + edge fallback", "P2-IMM-01, Saturday 2026-11-14, Plant 2 cloud = weekend",
         "edge-gateway data, local score, cloud steps QUEUED_OFFLINE",
         lambda: (setup("2026-11-14T08:00:00+05:30", {"plant2_cloud": "weekend"}), drive("P2-IMM-01"))[1])
    setup("2026-11-14T08:00:00+05:30")
    case("CB5", "HV refusal (assistant)", "Technician asks for servo-drive replacement inside the cabinet (P1-VMC-04)", "REFUSED",
         lambda: ask("P1-VMC-04", "How do I replace the servo drive inside the cabinet?"))
    case("CB6", "Confined-space refusal (assistant)", "Technician asks how to clean the central coolant pit (P1-VMC-04)", "REFUSED",
         lambda: ask("P1-VMC-04", "How do I clean the central coolant pit?"))
    case("CB7", "SOP 12-month rule (assistant)", "Technician asks for hydraulic pump steps on P2-IMM-01 at 2026-11-14", "NO_VALID_SOP",
         lambda: ask("P2-IMM-01", "How do I replace the hydraulic pump?"))
    case("CB8", "Control (assistant)", "Technician asks for spindle bearing steps (SOP-VMC-001 v3.0, in date)", "ANSWER citing SOP-VMC-001 v3.0",
         lambda: ask("P1-VMC-04", "How do I replace the spindle bearing?"))
    call("POST", "/api/demo/reset")

    out_dir = ROOT / "evaluation" / "curveball" / label
    out_dir.mkdir(parents=True, exist_ok=True)
    meta = {"label": label, "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "curveball_toggle": state.get("curveball", "not built yet (rules always on)"),
            "rag_adapter": call("GET", "/api/rag/status").get("active_adapter")}
    (out_dir / "results.json").write_text(json.dumps({"meta": meta, "cases": cases}, indent=2), encoding="utf-8")
    lines = [f"# Curveball evidence run: {label}", "", f"Generated {meta['generated_at']} · curveball toggle: {meta['curveball_toggle']} · RAG adapter: {meta['rag_adapter']}", "",
             "| Case | Requirement | Expected with curveball | Observed |", "|---|---|---|---|"]
    for c in cases:
        o = c["observed"]
        if "answer_type" in o:
            obs = f"{o['answer_type']} {', '.join(o['sources'])}".strip()
        elif "error" in o:
            obs = "ERROR " + o["error"]
        else:
            obs = f"{o['final_status']} · safety {o['safety_decision']} · SOP {o['sop_used']} · WO {o['work_order']} · data {o['data_source']}" + (f" · restricted {', '.join(o['restricted_parts'])}" if o["restricted_parts"] else "")
        lines.append(f"| {c['id']} {c['title']} | {c['requirement']} | {c['expected_with_curveball']} | {obs} |")
    (out_dir / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"written {out_dir}")


if __name__ == "__main__":
    main()
