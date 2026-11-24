"""Human approval engine: persists pending approvals and validates the
approver role on every decision (backend-enforced, not UI-enforced)."""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from . import db, trace
from .rules.policy import GATES, ROLES


class ApprovalError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code, self.detail = status_code, detail


def _row(r: dict[str, Any] | None) -> dict[str, Any] | None:
    if r is None:
        return None
    r["payload"] = json.loads(r.pop("payload_json") or "null")
    r["decision"] = json.loads(r.pop("decision_json") or "null")
    r["gate_label"] = GATES.get(r["gate"], {}).get("label", r["gate"])
    r["kind"] = GATES.get(r["gate"], {}).get("kind", "approval")
    return r


def request(*, workflow_id: str, trace_id: str, machine_id: str, gate: str, reason: str, impact: str,
            payload: dict[str, Any] | None = None, sim_ts: str | None = None) -> dict[str, Any]:
    """Create (or return the existing pending) approval for a gate. Idempotent per workflow+gate."""
    existing = db.query_one("SELECT * FROM approvals WHERE workflow_id=? AND gate=? AND status='PENDING'", (workflow_id, gate))
    if existing:
        return _row(existing)  # type: ignore[return-value]
    role = GATES[gate]["role"]
    hours = float(db.setting("approval_expiry_hours"))
    now = datetime.now(timezone.utc)
    aid = f"AP-{uuid.uuid4().hex[:8].upper()}"
    db.execute(
        "INSERT INTO approvals(approval_id, workflow_id, trace_id, machine_id, gate, required_role, status, reason, impact, payload_json, requested_at, expires_at) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
        (aid, workflow_id, trace_id, machine_id, gate, role, "PENDING", reason, impact, json.dumps(payload or {}, default=str),
         now.isoformat(timespec="milliseconds"), (now + timedelta(hours=hours)).isoformat(timespec="milliseconds")))
    trace.record(component="ApprovalEngine", event="approval_requested", workflow_id=workflow_id, trace_id=trace_id, machine_id=machine_id,
                 sim_ts=sim_ts, decision=gate, status="PENDING", approval_id=aid, output_summary={"required_role": role, "reason": reason})
    return get(aid)  # type: ignore[return-value]


def get(approval_id: str) -> dict[str, Any] | None:
    return _row(db.query_one("SELECT * FROM approvals WHERE approval_id=?", (approval_id,)))


def for_workflow(workflow_id: str) -> list[dict[str, Any]]:
    return [_row(r) for r in db.query("SELECT * FROM approvals WHERE workflow_id=? ORDER BY requested_at", (workflow_id,))]  # type: ignore[misc]


def list_all(status: str | None = None) -> list[dict[str, Any]]:
    if status:
        rows = db.query("SELECT * FROM approvals WHERE status=? ORDER BY requested_at DESC", (status,))
    else:
        rows = db.query("SELECT * FROM approvals ORDER BY requested_at DESC")
    return [_row(r) for r in rows]  # type: ignore[misc]


def latest(workflow_id: str, gate: str) -> dict[str, Any] | None:
    return _row(db.query_one("SELECT * FROM approvals WHERE workflow_id=? AND gate=? ORDER BY requested_at DESC LIMIT 1", (workflow_id, gate)))


def is_expired(a: dict[str, Any]) -> bool:
    return bool(a.get("expires_at")) and datetime.fromisoformat(a["expires_at"]) < datetime.now(timezone.utc)


def valid_approval(workflow_id: str, gate: str) -> dict[str, Any] | None:
    """Re-validation used by the Action Layer before a write: an APPROVED,
    non-expired decision by the required role."""
    a = latest(workflow_id, gate)
    if not a or a["status"] != "APPROVED":
        return None
    if a["decided_role"] != GATES[gate]["role"]:
        return None
    return a


def _check_planner_choice(a: dict[str, Any], data: dict[str, Any]) -> None:
    """Refuse a planner decision the workflow cannot act on, instead of silently falling back to a counter-proposal."""
    p = a.get("payload") or {}
    choice = data.get("choice", "counter_proposal")
    if choice == "counter_proposal":
        try:
            idx = int(data.get("index", 0))
        except (TypeError, ValueError):
            raise ApprovalError(422, "index must be a number")
        if not 0 <= idx < len(p.get("counter_proposals") or []):
            raise ApprovalError(422, f"Counter-proposal {idx} does not exist")
    elif choice == "accept_requested":
        if p.get("status") != "PENDING_PLANNER":
            raise ApprovalError(422, "The requested window can be accepted only when the planner holds it (PENDING_PLANNER)")
    elif choice == "request_override":
        if not p.get("override_available"):
            raise ApprovalError(422, "A P1-CRITICAL override is not available for this conflict")
    else:
        raise ApprovalError(422, f"Unknown planner choice {choice!r}: use counter_proposal, accept_requested or request_override")


def decide(approval_id: str, *, decision: str, role: str, user: str, comment: str = "",
           data: dict[str, Any] | None = None) -> dict[str, Any]:
    a = get(approval_id)
    if a is None:
        raise ApprovalError(404, "Approval not found")
    if role not in ROLES:
        raise ApprovalError(400, f"Unknown role {role!r}")
    if a["status"] != "PENDING":
        raise ApprovalError(409, f"Approval is already {a['status']}")
    if role != a["required_role"]:
        trace.record(component="ApprovalEngine", event="approval_denied_wrong_role", workflow_id=a["workflow_id"], trace_id=a["trace_id"],
                     machine_id=a["machine_id"], approval_id=approval_id, actor=f"{user} ({role})", status="REJECTED",
                     error=f"role {role} cannot decide {a['gate']} (requires {a['required_role']})")
        raise ApprovalError(403, f"Only '{a['required_role']}' may decide this {a['gate']} approval (you are '{role}')")
    if is_expired(a) and decision == "APPROVED":
        db.execute("UPDATE approvals SET status='EXPIRED' WHERE approval_id=?", (approval_id,))
        raise ApprovalError(409, "Approval request expired; the workflow must re-request it")
    allowed = {"APPROVED", "REJECTED"} if a["kind"] == "approval" else {"ACKNOWLEDGED", "APPROVED", "REJECTED"}
    if decision not in allowed:
        raise ApprovalError(400, f"Decision must be one of {sorted(allowed)}")
    if not user.strip():
        raise ApprovalError(400, "Approver name is required")
    if a["gate"] == "PLANNER_DECISION" and decision == "APPROVED":
        _check_planner_choice(a, data or {})
    db.execute("UPDATE approvals SET status=?, decided_at=?, decided_by=?, decided_role=?, comment=?, decision_json=? WHERE approval_id=?",
               (decision, db.utcnow(), user, role, comment, json.dumps(data or {}), approval_id))
    trace.record(component="ApprovalEngine", event="approval_decided", workflow_id=a["workflow_id"], trace_id=a["trace_id"],
                 machine_id=a["machine_id"], approval_id=approval_id, actor=f"{user} ({role})", decision=decision,
                 status="OK", input_summary={"gate": a["gate"], "comment": comment, "data": data})
    return get(approval_id)  # type: ignore[return-value]
