"""Job lifecycle endpoints (handover, steps, close, return, reassign) and EHS SOP management."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import db, documents, jobs, trace
from ..adapters.enterprise import admin
from ..rules import sop as sop_rule
from .deps import CREWS, crew_of, require_roles

router = APIRouter(prefix="/api", tags=["jobs"])


class NoteIn(BaseModel):
    note: str = Field("", max_length=300)


class StepIn(BaseModel):
    done: bool


class ReassignIn(BaseModel):
    crew: Literal["A", "B"]


def _run(workflow_id: str, action: str, ident: dict[str, Any], **kw: Any) -> dict[str, Any]:
    try:
        return jobs.act(workflow_id, action, {**ident, "assigned_crew": crew_of(ident)}, **kw)
    except jobs.JobError as e:
        raise HTTPException(e.status_code, e.detail)


@router.post("/jobs/{workflow_id}/handover")
def handover(workflow_id: str, body: NoteIn, ident: dict = Depends(require_roles("Shift Supervisor"))) -> dict[str, Any]:
    return _run(workflow_id, "handover", ident, note=body.note)


@router.post("/jobs/{workflow_id}/steps/{step}")
def tick(workflow_id: str, step: int, body: StepIn, ident: dict = Depends(require_roles("Technician"))) -> dict[str, Any]:
    return _run(workflow_id, "step", ident, step=step, done=body.done)


@router.post("/jobs/{workflow_id}/close")
def close(workflow_id: str, body: NoteIn, ident: dict = Depends(require_roles("Technician"))) -> dict[str, Any]:
    return _run(workflow_id, "close", ident, note=body.note)


@router.post("/jobs/{workflow_id}/return")
def return_machine(workflow_id: str, body: NoteIn, ident: dict = Depends(require_roles("Shift Supervisor"))) -> dict[str, Any]:
    return _run(workflow_id, "return", ident, note=body.note)


@router.post("/jobs/{workflow_id}/reassign")
def reassign(workflow_id: str, body: ReassignIn, ident: dict = Depends(require_roles("Maintenance Manager"))) -> dict[str, Any]:
    return _run(workflow_id, "reassign", ident, crew=body.crew)


@router.get("/crews")
def crews() -> list[str]:
    return list(CREWS)


# ---------------------------------------------------------------- EHS: which SOPs count as approved
class SopUseIn(BaseModel):
    doc_id: str
    version: str
    withdrawn: bool
    reason: str = Field(..., min_length=5, max_length=300)


@router.get("/sops")
def sops(ident: dict = Depends(require_roles("EHS Approver", "Maintenance Manager", "Product Owner"))) -> dict[str, Any]:
    now = admin.sim_now()
    withdrawn = set(db.setting("sop_withdrawn"))
    docs = documents.load()
    out = []
    for d in docs:
        if d.doc_type.upper() != "SOP":
            continue
        chk = sop_rule.check(d, d.applicable_models, now, docs)  # model check passes against its own scope
        out.append({**d.public(), "withdrawn": f"{d.doc_id}@{d.version}" in withdrawn,
                    "eligible_now": chk["eligible"], "failed_checks": [c["detail"] for c in chk["checks"] if not c["pass"]]})
    return {"sim_clock": now.isoformat(), "sops": out, "withdrawn": sorted(withdrawn)}


@router.post("/sops/approval")
def set_sop_use(body: SopUseIn, ident: dict = Depends(require_roles("EHS Approver"))) -> dict[str, Any]:
    doc = next((d for d in documents.load() if d.doc_id == body.doc_id and d.version == body.version), None)
    if doc is None:
        raise HTTPException(404, "SOP version not in the document register")
    if not body.withdrawn and doc.status != "APPROVED":
        raise HTTPException(409, f"{doc.doc_id} v{doc.version} is {doc.status}; EHS can withdraw approved SOPs, not approve drafts here")
    key = f"{doc.doc_id}@{doc.version}"
    cur = set(db.setting("sop_withdrawn"))
    cur = cur | {key} if body.withdrawn else cur - {key}
    db.update_settings({"sop_withdrawn": sorted(cur)})
    trace.record(component="EHS", event="sop_withdrawn" if body.withdrawn else "sop_reinstated", actor=f"{ident['user']} ({ident['role']})",
                 sop_version=f"{doc.doc_id} v{doc.version}", decision="WITHDRAWN" if body.withdrawn else "REINSTATED",
                 input_summary={"reason": body.reason})
    return {"doc_id": doc.doc_id, "version": doc.version, "withdrawn": body.withdrawn, "all_withdrawn": sorted(cur)}
