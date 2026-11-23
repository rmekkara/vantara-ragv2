"""Offline / deferred queue processing (Plant 2 edge mode + dependency outages).

On reconnect, for each queued record:
  1. reload  2. validate workflow state  3. deduplicate (idempotency key)
  4. re-check approval (still valid, not expired)  5. re-check SOP eligibility (Action Layer)
  6. execute  7. confirm  8. audit  -> then resume the workflow.
Queued actions are never shown as submitted.
"""
from __future__ import annotations

import json
import time
from typing import Any, Callable

from . import action_layer, approvals, db, orchestrator, trace
from .adapters.enterprise.base import DependencyError

_LAST_ATTEMPT: dict[str, float] = {}


def list_queue(status: str | None = None) -> list[dict[str, Any]]:
    rows = db.query("SELECT * FROM offline_queue" + (" WHERE status=?" if status else "") + " ORDER BY queued_at", (status,) if status else ())
    for r in rows:
        r["payload"] = json.loads(r.pop("payload_json") or "null")
        r["result"] = json.loads(r.pop("result_json") or "null")
    return rows


def _mark(qid: str, status: str, result: Any) -> None:
    db.execute("UPDATE offline_queue SET status=?, processed_at=?, result_json=? WHERE queue_id=?", (status, db.utcnow(), json.dumps(result, default=str), qid))


def process(resume: Callable[[str, str], None] | None = None) -> dict[str, Any]:
    """Replay queued items whose blocking condition has cleared. `resume(workflow_id, reason)` restarts workflows."""
    items = list_queue("QUEUED")
    if not items:
        return {"processed": 0, "results": []}
    p2_offline = action_layer.plant2_offline()
    results, to_resume = [], set()
    for it in items:
        wid = it["workflow_id"]
        wf = orchestrator.load(wid)
        base = dict(component="OfflineQueue", workflow_id=wid, trace_id=wf["trace_id"] if wf else None,
                    machine_id=wf["machine"]["machine_id"] if wf else None, tool=it["action_type"])
        if wf is None or wf["status"] in orchestrator.TERMINAL:
            _mark(it["queue_id"], "DISCARDED", {"reason": "workflow missing or terminal"})
            trace.record(**base, event="queue_item_discarded", status="ENDED", error="workflow terminal")
            continue
        if wf["machine"]["machine_id"].startswith("P2") and p2_offline:
            continue  # still offline: leave queued
        if it["kind"] == "DEFERRED_STEP":
            _mark(it["queue_id"], "DONE", {"resumed_stage": it["payload"].get("stage")})
            trace.record(**base, event="deferred_step_released", status="OK", decision="RECONNECTED")
            to_resume.add(wid)
            results.append({"queue_id": it["queue_id"], "status": "DONE"})
            continue
        rec = db.query_one("SELECT status FROM action_records WHERE idempotency_key=?", (it["idempotency_key"],))
        if rec and rec["status"] == "CONFIRMED":
            _mark(it["queue_id"], "DUPLICATE_SKIPPED", {"idempotency_key": it["idempotency_key"]})
            trace.record(**base, event="queue_item_deduplicated", status="OK", decision="DUPLICATE_SKIPPED")
            to_resume.add(wid)
            continue
        if it.get("approval_ref"):
            a = approvals.get(it["approval_ref"])
            if not a or a["status"] != "APPROVED" or approvals.is_expired(a):
                _mark(it["queue_id"], "BLOCKED_APPROVAL", {"reason": "approval no longer valid - re-approval required"})
                trace.record(**base, event="queue_item_approval_invalid", status="BLOCKED", approval_id=it["approval_ref"])
                continue
        logical = it["idempotency_key"].split(":", 2)[2]
        now = time.time()
        if not it["reason"].startswith("Plant 2") and now - _LAST_ATTEMPT.get(it["queue_id"], 0) < 30:
            continue  # dependency outage: throttle replay attempts
        _LAST_ATTEMPT[it["queue_id"]] = now
        try:
            r = action_layer.execute(wf, it["action_type"], it["payload"], logical=logical, from_queue=True)
        except DependencyError as e:
            trace.record(**base, event="queue_replay_failed", status="FAILED", error=str(e))
            continue
        if r.status == "CONFIRMED":
            _mark(it["queue_id"], "DONE", r.response)
            trace.record(**base, event="queue_item_replayed", status="OK", decision="CONFIRMED", output_summary=r.response)
            to_resume.add(wid)
        elif r.status in ("FAILED", "BLOCKED"):
            _mark(it["queue_id"], r.status, r.error)
            trace.record(**base, event="queue_item_failed", status="FAILED", error=str(r.error))
            to_resume.add(wid)
        results.append({"queue_id": it["queue_id"], "status": r.status})
    for wid in to_resume:
        if resume:
            resume(wid, "reconnected / queue replayed")
    return {"processed": len(results), "results": results, "resumed": sorted(to_resume)}
