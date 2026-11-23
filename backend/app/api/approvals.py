from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import approvals, runtime
from .deps import can_view, check_plant, demo_identity

router = APIRouter(prefix="/api", tags=["approvals"])


class DecisionIn(BaseModel):
    decision: str = Field(..., pattern="^(APPROVED|REJECTED|ACKNOWLEDGED)$")
    comment: str = Field("", max_length=500)
    data: dict[str, Any] | None = None


@router.get("/approvals")
def list_approvals(status: str | None = None, ident: dict = Depends(can_view("approvals"))) -> list[dict[str, Any]]:
    return [a for a in approvals.list_all(status) if not ident["plant"] or str(a.get("machine_id") or "").startswith(ident["plant"])]


@router.post("/approvals/{approval_id}/decision")
def decide(approval_id: str, body: DecisionIn, ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    current = approvals.get(approval_id)
    if current and current.get("machine_id"):
        check_plant(ident, current["machine_id"])
    try:
        a = approvals.decide(approval_id, decision=body.decision, role=ident["role"], user=ident["user"], comment=body.comment, data=body.data)
    except approvals.ApprovalError as e:
        raise HTTPException(e.status_code, e.detail)
    if a["workflow_id"].startswith("MW-"):
        runtime.resume_waiting_for_approval(a)
    return a
