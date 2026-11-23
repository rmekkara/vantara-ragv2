"""Controlled Action Layer - the ONLY path for enterprise writes.

For every write it:
  1. builds a stable idempotency key  {workflow_id}:{action_type}:{logical}
  2. deduplicates against persisted action records
  3. validates the payload schema (Pydantic)
  4. re-validates workflow state, required human approval + approver role,
     and action-specific policy (SOP eligibility, PR threshold)
  5. defers to the offline queue if Plant 2's cloud link is down
  6. performs the write; on timeout/5xx reconciles, then retries idempotently
  7. confirms from the API response - never reports success without it
  8. writes a trace event
"""
from __future__ import annotations

import hashlib
import json
import time
import uuid
from typing import Any, Callable, Literal, Optional

import pandas as pd
from pydantic import BaseModel, Field, ValidationError

from . import approvals, curveball, db, documents, trace
from .adapters.enterprise import admin, cmms, inventory, planning, procurement
from .adapters.enterprise.base import ApiError, DependencyError
from .rules import sop as sop_rule
from .rules import thresholds

TERMINAL = {"COMPLETED", "FAILED_SAFE", "CANCELLED", "SAFETY_BLOCKED", "ESCALATED", "MONITORING_ONLY", "REJECTED"}


# ------------------------------------------------------------------ payload schemas
class SopRef(BaseModel):
    doc_id: str
    version: str


class PartLine(BaseModel):
    part_number: str
    qty: int = Field(1, ge=1)


class CreateDraftWO(BaseModel):
    machine_id: str
    title: str
    failure_mode: str
    priority: Literal["P1", "P2", "P3"]
    description: str = ""
    steps: list[str] = Field(..., min_length=1)
    loto_steps: list[str] = Field(..., min_length=1)
    sop_references: list[SopRef] = Field(..., min_length=1)
    parts: list[PartLine] = []
    tools: list[str] = []
    estimated_duration_hours: float = Field(..., gt=0)
    created_by: str = "agent:work-order"
    anomaly_ref: Optional[str] = None


class ReleaseWO(BaseModel):
    wo_number: str


class ScheduleWO(BaseModel):
    wo_number: str
    scheduled_start: str


class StatusWO(BaseModel):
    wo_number: str
    status: Literal["IN_PROGRESS", "COMPLETED"]
    notes: str = ""


class MaintRequest(BaseModel):
    machine_id: str
    wo_number: str
    start: str
    duration_hours: float = Field(..., gt=0, le=72)
    reason: str
    risk_if_deferred: Literal["LOW", "MEDIUM", "HIGH"]
    override: bool = False


class Reserve(BaseModel):
    part_number: str
    plant: str
    qty: int = Field(..., ge=1)
    wo_number: str


class Transfer(BaseModel):
    part_number: str
    from_plant: str
    to_plant: str
    qty: int = Field(..., ge=1)
    wo_number: str


class CreatePR(BaseModel):
    part_number: str
    qty: int = Field(..., ge=1)
    plant: str
    wo_number: str
    supplier_id: str
    express: bool = False
    needed_by: str
    justification: str = Field(..., min_length=10)
    expected_amount_inr: int = Field(..., ge=0)


class PRDecision(BaseModel):
    pr_number: str
    decision: Literal["APPROVED", "REJECTED"]


SCHEMAS: dict[str, type[BaseModel]] = {
    "CMMS_CREATE_DRAFT": CreateDraftWO, "CMMS_RELEASE": ReleaseWO, "CMMS_SCHEDULE": ScheduleWO, "CMMS_STATUS": StatusWO,
    "PLANNING_REQUEST": MaintRequest, "INVENTORY_RESERVE": Reserve, "INVENTORY_TRANSFER": Transfer,
    "PROCUREMENT_CREATE_PR": CreatePR, "PROCUREMENT_DECISION": PRDecision,
}
REQUIRED_GATE = {"CMMS_RELEASE": "WORK_ORDER_RELEASE", "PROCUREMENT_DECISION": "PR_APPROVAL"}


class ActionResult(BaseModel):
    status: Literal["CONFIRMED", "QUEUED", "FAILED", "BLOCKED"]
    action_type: str
    idempotency_key: str
    response: Any = None
    error: Any = None
    deduplicated: bool = False
    queue_id: Optional[str] = None


def idem_key(workflow_id: str, action_type: str, logical: str = "v1") -> str:
    return f"{workflow_id}:{action_type}:{logical}"


def _record(key: str) -> dict[str, Any] | None:
    r = db.query_one("SELECT * FROM action_records WHERE idempotency_key=?", (key,))
    if r:
        r["request"] = json.loads(r.pop("request_json") or "null")
        r["response"] = json.loads(r.pop("response_json") or "null")
    return r


def _upsert(key: str, wf_id: str, action_type: str, status: str, request: Any, response: Any = None, error: Any = None,
            approval_id: str | None = None, attempts_inc: int = 0) -> None:
    now = db.utcnow()
    existing = db.query_one("SELECT attempts, created_at FROM action_records WHERE idempotency_key=?", (key,))
    attempts = (existing["attempts"] if existing else 0) + attempts_inc
    db.execute("INSERT OR REPLACE INTO action_records(idempotency_key, workflow_id, action_type, status, approval_id, request_json, response_json, attempts, error, created_at, updated_at) "
               "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
               (key, wf_id, action_type, status, approval_id, json.dumps(request, default=str), json.dumps(response, default=str),
                attempts, json.dumps(error, default=str) if error is not None else None, existing["created_at"] if existing else now, now))


def records_for(workflow_id: str) -> list[dict[str, Any]]:
    rows = db.query("SELECT * FROM action_records WHERE workflow_id=? ORDER BY created_at", (workflow_id,))
    for r in rows:
        r["request"] = json.loads(r.pop("request_json") or "null")
        r["response"] = json.loads(r.pop("response_json") or "null")
    return rows


def plant2_offline() -> bool:
    try:
        return bool(admin.health().get("plant2_cloud_offline"))
    except DependencyError:
        return False


def _enqueue(wf: dict[str, Any], action_type: str, key: str, payload: dict[str, Any], reason: str, approval_id: str | None) -> str:
    existing = db.query_one("SELECT queue_id FROM offline_queue WHERE idempotency_key=? AND status='QUEUED'", (key,))
    if existing:
        return existing["queue_id"]
    qid = f"Q-{uuid.uuid4().hex[:8].upper()}"
    body = json.dumps(payload, sort_keys=True, default=str)
    db.execute("INSERT INTO offline_queue(queue_id, workflow_id, kind, action_type, payload_json, payload_hash, approval_ref, idempotency_key, reason, status, queued_at, sim_queued_at) "
               "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
               (qid, wf["workflow_id"], "ACTION", action_type, body, hashlib.sha256(body.encode()).hexdigest()[:16], approval_id, key,
                reason, "QUEUED", db.utcnow(), admin.cached_clock()))
    return qid


# ------------------------------------------------------------------ policy re-validation
def _revalidate(wf: dict[str, Any], action_type: str, p: BaseModel) -> tuple[Optional[str], Optional[str]]:
    """Returns (error, approval_id)."""
    if wf.get("status") in TERMINAL:
        return f"workflow is {wf['status']}; no further writes allowed", None
    approval_id = None
    gate = REQUIRED_GATE.get(action_type)
    if action_type == "PLANNING_REQUEST" and getattr(p, "override", False):
        gate = "P1_OVERRIDE"
    if gate:
        a = approvals.valid_approval(wf["workflow_id"], gate)
        if a is None:
            return f"missing valid {gate} approval by the required role", None
        if approvals.is_expired(a):
            return f"{gate} approval expired; re-approval required", None
        approval_id = a["approval_id"]
    if action_type in ("CMMS_CREATE_DRAFT", "CMMS_RELEASE"):
        refs = p.sop_references if isinstance(p, CreateDraftWO) else [SopRef(**r) for r in (wf.get("work_order", {}).get("draft") or {}).get("sop_references", [])]
        model = wf["machine"]["model"]
        now = admin.sim_now()
        for r in refs:
            doc = next((d for d in documents.load() if d.doc_id == r.doc_id and d.version == r.version), None)
            if doc is None:
                return f"SOP {r.doc_id} v{r.version} not found in document register", approval_id
            chk = sop_rule.check(doc, model, now)
            if not chk["eligible"]:
                failed = "; ".join(c["detail"] for c in chk["checks"] if not c["pass"])
                return f"SOP {r.doc_id} v{r.version} no longer eligible at sim clock: {failed}", approval_id
    if action_type == "PROCUREMENT_CREATE_PR":
        assert isinstance(p, CreatePR)
        if p.expected_amount_inr <= 0:
            return "PR amount must be computed deterministically before submission", None
    return None, approval_id


# ------------------------------------------------------------------ write dispatch
def _dispatch(action_type: str, p: BaseModel, key: str, wf: dict[str, Any], approval: dict[str, Any] | None) -> tuple[Any, dict]:
    if action_type == "CMMS_CREATE_DRAFT":
        body = p.model_dump()
        body["anomaly_ref"] = key
        return cmms._create_draft(body)
    if action_type == "CMMS_RELEASE":
        assert approval
        return cmms._patch(p.wo_number, {"status": "RELEASED", "approved_by": f"{approval['decided_by']} ({approval['decided_role']}) [{approval['approval_id']}]"})
    if action_type == "CMMS_SCHEDULE":
        return cmms._patch(p.wo_number, {"status": "SCHEDULED", "scheduled_start": p.scheduled_start, "notes": f"Scheduled by workflow {wf['workflow_id']}"})
    if action_type == "CMMS_STATUS":
        return cmms._patch(p.wo_number, {"status": p.status, "notes": p.notes})
    if action_type == "PLANNING_REQUEST":
        body = p.model_dump(exclude={"override"})
        body["reason"] = f"{body['reason']} [idem:{key}]"
        if p.override:
            assert approval
            body["override_approved_by"] = f"{approval['decided_by']} ({approval['decided_role']})"
        return planning._maintenance_request(body)
    if action_type == "INVENTORY_RESERVE":
        return inventory._reserve(p.model_dump())
    if action_type == "INVENTORY_TRANSFER":
        return inventory._transfer(p.model_dump())
    if action_type == "PROCUREMENT_CREATE_PR":
        body = p.model_dump(exclude={"expected_amount_inr"})
        body["justification"] = f"{body['justification']} [idem:{key}]"
        return procurement._create(body)
    if action_type == "PROCUREMENT_DECISION":
        assert approval
        return procurement._decision(p.pr_number, {"decision": p.decision, "approver_name": approval["decided_by"],
                                                   "approver_role": approval["decided_role"], "comment": approval.get("comment") or ""})
    raise ValueError(f"unknown action {action_type}")


def _reconcile(action_type: str, p: BaseModel, key: str) -> Any:
    """After an ambiguous failure, check whether the write actually landed."""
    try:
        if action_type == "CMMS_CREATE_DRAFT":
            for w in cmms.list_work_orders(machine_id=p.machine_id, status="DRAFT", limit=200):
                if w.get("anomaly_ref") == key:
                    return w
        if action_type == "PROCUREMENT_CREATE_PR":
            for r in procurement.list_requisitions():
                if f"[idem:{key}]" in str(r.get("justification", "")):
                    return r
    except (DependencyError, ApiError):
        return None
    return None


def _post_check(action_type: str, p: BaseModel, resp: Any) -> Optional[str]:
    """Verify the system of record confirms what our rules expect."""
    if action_type == "PROCUREMENT_CREATE_PR":
        assert isinstance(p, CreatePR)
        needs = thresholds.pr_requires_approval(int(resp.get("total_value_inr", 0)))
        if int(resp.get("total_value_inr", -1)) != p.expected_amount_inr:
            return f"PR amount mismatch: computed {p.expected_amount_inr}, system {resp.get('total_value_inr')}"
        if needs and resp.get("status") != "PENDING_APPROVAL":
            return f"PR above INR 2 lakh returned status {resp.get('status')} instead of PENDING_APPROVAL"
    if action_type == "CMMS_RELEASE" and resp.get("status") != "RELEASED":
        return f"CMMS did not confirm RELEASED (status={resp.get('status')})"
    if action_type == "CMMS_STATUS" and resp.get("status") != p.status:
        return f"CMMS did not confirm {p.status} (status={resp.get('status')})"
    if action_type == "CMMS_CREATE_DRAFT" and resp.get("status") != "DRAFT":
        return f"CMMS did not confirm DRAFT (status={resp.get('status')})"
    return None


def execute(wf: dict[str, Any], action_type: str, payload: dict[str, Any], logical: str = "v1", *,
            from_queue: bool = False, sim_ts: str | None = None) -> ActionResult:
    key = idem_key(wf["workflow_id"], action_type, logical)
    base = dict(component="ActionLayer", workflow_id=wf["workflow_id"], trace_id=wf["trace_id"],
                machine_id=wf["machine"]["machine_id"], tool=action_type, sim_ts=sim_ts)
    prior = _record(key)
    if prior and prior["status"] == "CONFIRMED":
        trace.record(**base, event="action_deduplicated", status="OK", decision="DEDUPLICATED", output_summary=prior["response"])
        return ActionResult(status="CONFIRMED", action_type=action_type, idempotency_key=key, response=prior["response"], deduplicated=True)
    if prior and prior["status"] == "QUEUED" and not from_queue:
        q = db.query_one("SELECT queue_id FROM offline_queue WHERE idempotency_key=? AND status='QUEUED'", (key,))
        return ActionResult(status="QUEUED", action_type=action_type, idempotency_key=key, queue_id=q["queue_id"] if q else None,
                            error=json.loads(prior["error"]) if prior.get("error") else None)

    try:
        p = SCHEMAS[action_type](**payload)
    except ValidationError as e:
        err = {"schema_errors": json.loads(e.json())}
        _upsert(key, wf["workflow_id"], action_type, "BLOCKED", payload, error=err)
        trace.record(**base, event="action_blocked_schema", status="BLOCKED", error=str(err), input_summary=payload)
        return ActionResult(status="BLOCKED", action_type=action_type, idempotency_key=key, error=err)

    err, approval_id = _revalidate(wf, action_type, p)
    if err:
        _upsert(key, wf["workflow_id"], action_type, "BLOCKED", payload, error=err, approval_id=approval_id)
        trace.record(**base, event="action_blocked_policy", status="BLOCKED", error=err, approval_id=approval_id, input_summary=payload)
        return ActionResult(status="BLOCKED", action_type=action_type, idempotency_key=key, error=err)
    approval = approvals.get(approval_id) if approval_id else None

    if curveball.enabled() and wf["machine"]["machine_id"].startswith("P2") and plant2_offline():
        reason = "Plant 2 cloud link down - cloud-dependent action deferred"
        qid = _enqueue(wf, action_type, key, payload, reason, approval_id)
        _upsert(key, wf["workflow_id"], action_type, "QUEUED", payload, error=reason, approval_id=approval_id)
        trace.record(**base, event="action_queued_offline", status="QUEUED", decision="DEFERRED", error=reason, approval_id=approval_id,
                     input_summary=payload, data={"queue_id": qid})
        return ActionResult(status="QUEUED", action_type=action_type, idempotency_key=key, queue_id=qid, error=reason)

    s = db.get_settings()
    retries = int(s["read_retries"])
    backoff = float(s["retry_backoff_base_s"])
    last_err: Any = None
    for attempt in range(retries + 1):
        t0 = time.perf_counter()
        try:
            resp, meta = _dispatch(action_type, p, key, wf, approval)
        except ApiError as e:
            _upsert(key, wf["workflow_id"], action_type, "FAILED", payload, response=e.body, error=e.to_dict(), approval_id=approval_id, attempts_inc=1)
            trace.record(**base, event="action_rejected_by_system", status="FAILED", error=str(e), retry_count=attempt,
                         latency_ms=round((time.perf_counter() - t0) * 1000, 1), approval_id=approval_id, input_summary=payload, data=e.body)
            return ActionResult(status="FAILED", action_type=action_type, idempotency_key=key, error=e.to_dict(), response=e.body)
        except DependencyError as e:
            last_err = e.to_dict()
            found = _reconcile(action_type, p, key)
            if found is not None:
                resp, meta = found, {"reconciled": True}
            else:
                trace.record(**base, event="action_attempt_failed", status="RETRY" if attempt < retries else "FAILED", error=str(e),
                             retry_count=attempt, latency_ms=round((time.perf_counter() - t0) * 1000, 1), approval_id=approval_id)
                if attempt < retries:
                    time.sleep(backoff * (2 ** attempt))
                    continue
                reason = f"{e.service} {e.kind} after {retries + 1} attempts - action queued for idempotent retry"
                qid = _enqueue(wf, action_type, key, payload, reason, approval_id)
                _upsert(key, wf["workflow_id"], action_type, "QUEUED", payload, error=reason, approval_id=approval_id, attempts_inc=attempt + 1)
                trace.record(**base, event="action_queued_dependency", status="QUEUED", decision="DEFERRED", error=reason,
                             approval_id=approval_id, data={"queue_id": qid})
                return ActionResult(status="QUEUED", action_type=action_type, idempotency_key=key, queue_id=qid, error=reason)
        problem = _post_check(action_type, p, resp)
        if problem:
            _upsert(key, wf["workflow_id"], action_type, "FAILED", payload, response=resp, error=problem, approval_id=approval_id, attempts_inc=attempt + 1)
            trace.record(**base, event="action_confirmation_mismatch", status="FAILED", error=problem, output_summary=resp, approval_id=approval_id)
            return ActionResult(status="FAILED", action_type=action_type, idempotency_key=key, response=resp, error=problem)
        _upsert(key, wf["workflow_id"], action_type, "CONFIRMED", payload, response=resp, approval_id=approval_id, attempts_inc=attempt + 1)
        trace.record(**base, event="action_confirmed", status="OK", decision="CONFIRMED", retry_count=attempt,
                     latency_ms=round((time.perf_counter() - t0) * 1000, 1), approval_id=approval_id,
                     input_summary=payload, output_summary=resp, data={"meta": meta, "idempotency_key": key})
        return ActionResult(status="CONFIRMED", action_type=action_type, idempotency_key=key, response=resp)
    return ActionResult(status="FAILED", action_type=action_type, idempotency_key=key, error=last_err)
