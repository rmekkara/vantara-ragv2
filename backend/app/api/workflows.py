from __future__ import annotations

from typing import Any, Literal

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import action_layer, approvals, db, orchestrator, runtime, trace
from ..adapters.enterprise.base import ApiError, DependencyError
from .deps import check_plant, crew_of, deny_roles, dependency_http, require_roles

router = APIRouter(prefix="/api", tags=["workflows"])


class WorkflowIn(BaseModel):
    machine_id: str
    source: Literal["historian", "operator"] = "historian"
    symptom: str | None = Field(None, max_length=300)
    note: str | None = Field(None, max_length=300)
    requested_start: str | None = Field(None, description="Optional maintenance start requested by the maintenance team (ISO, IST)")


@router.post("/workflows", status_code=201)
def create_workflow(body: WorkflowIn, ident: dict = Depends(require_roles("Maintenance Manager"))) -> dict[str, Any]:
    check_plant(ident, body.machine_id)
    if body.requested_start:
        try:
            body.requested_start = pd.Timestamp(body.requested_start).tz_localize("Asia/Kolkata").isoformat() if pd.Timestamp(body.requested_start).tzinfo is None else pd.Timestamp(body.requested_start).isoformat()
        except ValueError:
            raise HTTPException(422, "requested_start must be an ISO date-time")
    active = db.query_one("SELECT workflow_id FROM workflows WHERE machine_id=? AND status NOT IN "
                          "('COMPLETED','FAILED_SAFE','CANCELLED','SAFETY_BLOCKED','ESCALATED','MONITORING_ONLY','REJECTED')",
                          (body.machine_id,))
    if active:
        raise HTTPException(409, {"detail": "An active workflow already exists for this machine", "workflow_id": active["workflow_id"]})
    trig = {"source": body.source, "symptom": body.symptom, "note": body.note, "requested_start": body.requested_start,
            "requested_by": f"{ident['user']} ({ident['role']})"}
    try:
        s = orchestrator.create(body.machine_id, trig)
    except KeyError:
        raise HTTPException(404, "Unknown machine")
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    runtime.submit(s["workflow_id"], "created")
    return {"workflow_id": s["workflow_id"], "trace_id": s["trace_id"], "status": s["status"]}


@router.get("/workflows")
def list_workflows(ident: dict = Depends(deny_roles("IT/OT Admin", "Technician"))) -> list[dict[str, Any]]:
    rows = [r for r in orchestrator.list_workflows() if not ident["plant"] or str(r.get("machine_id", "")).startswith(ident["plant"])]
    pend = {r["workflow_id"]: r["n"] for r in db.query("SELECT workflow_id, COUNT(*) n FROM approvals WHERE status='PENDING' GROUP BY workflow_id")}
    for r in rows:
        r["pending_approvals"] = pend.get(r["workflow_id"], 0)
    return rows


@router.get("/workflows/{workflow_id}")
def get_workflow(workflow_id: str, ident: dict = Depends(deny_roles("IT/OT Admin"))) -> dict[str, Any]:
    s = orchestrator.load(workflow_id)
    if s is None:
        raise HTTPException(404, "Workflow not found")
    check_plant(ident, s["machine"]["machine_id"])
    if ident["role"] == "Technician" and (s.get("job") or {}).get("assigned_to") != crew_of(ident):
        raise HTTPException(403, "Technicians can open only work orders assigned to their crew")
    s["approvals"] = approvals.for_workflow(workflow_id)
    s["actions"] = action_layer.records_for(workflow_id)
    s["queue"] = db.query("SELECT queue_id, kind, action_type, reason, status, queued_at, processed_at, idempotency_key FROM offline_queue WHERE workflow_id=? ORDER BY queued_at", (workflow_id,))
    return s


@router.get("/workflows/{workflow_id}/events")
def workflow_events(workflow_id: str, ident: dict = Depends(deny_roles("IT/OT Admin", "Technician"))) -> list[dict[str, Any]]:
    return trace.events_for(workflow_id)


@router.post("/workflows/{workflow_id}/resume")
def resume(workflow_id: str, ident: dict = Depends(require_roles("Maintenance Manager", "Product Owner", "IT/OT Admin"))) -> dict[str, Any]:
    s = orchestrator.load(workflow_id)
    if s is None:
        raise HTTPException(404, "Workflow not found")
    if s["status"] in orchestrator.TERMINAL:
        raise HTTPException(409, f"Workflow is {s['status']}")
    if s["status"] not in ("HELD_DEPENDENCY", "QUEUED_OFFLINE"):
        raise HTTPException(409, f"Workflow is {s['status']} - only held/queued workflows can be resumed manually (approvals resume automatically)")
    trace.record(component="Orchestrator", event="manual_resume_requested", workflow_id=workflow_id, trace_id=s["trace_id"],
                 machine_id=s["machine"]["machine_id"], actor=f"{ident['user']} ({ident['role']})")
    runtime.submit(workflow_id, f"manual resume by {ident['user']}")
    return {"workflow_id": workflow_id, "status": "RESUMING"}


@router.post("/workflows/{workflow_id}/cancel")
def cancel(workflow_id: str, ident: dict = Depends(require_roles("Maintenance Manager"))) -> dict[str, Any]:
    s = orchestrator.load(workflow_id)
    if s is None:
        raise HTTPException(404, "Workflow not found")
    check_plant(ident, s["machine"]["machine_id"])
    if s["status"] in orchestrator.TERMINAL:
        raise HTTPException(409, f"Workflow is {s['status']}")
    s["status"], s["waiting_reason"] = "CANCELLED", f"Cancelled by {ident['user']} ({ident['role']})"
    orchestrator.save(s)
    db.execute("UPDATE approvals SET status='CANCELLED' WHERE workflow_id=? AND status='PENDING'", (workflow_id,))
    db.execute("UPDATE offline_queue SET status='DISCARDED' WHERE workflow_id=? AND status='QUEUED'", (workflow_id,))
    trace.record(component="Orchestrator", event="workflow_cancelled", workflow_id=workflow_id, trace_id=s["trace_id"],
                 machine_id=s["machine"]["machine_id"], actor=f"{ident['user']} ({ident['role']})", decision="CANCELLED")
    return {"workflow_id": workflow_id, "status": "CANCELLED"}
