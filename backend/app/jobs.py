"""Maintenance job lifecycle after a work order is planned (READY_FOR_MAINTENANCE).

    PLANNED --(Shift Supervisor: hand machine over)--> HANDED_OVER
    HANDED_OVER/IN_PROGRESS --(Technician: tick a step)--> IN_PROGRESS
    IN_PROGRESS --(Technician: close, all steps done)--> CLOSED
    CLOSED --(Shift Supervisor: machine returned to production)--> RETURNED  (workflow COMPLETED)

Maintenance Manager may reassign the job between crews until it is closed.
CMMS status changes (IN_PROGRESS, COMPLETED) go through the Action Layer like
every other enterprise write; nothing here touches a machine.
"""
from __future__ import annotations

from typing import Any

from . import action_layer, db, orchestrator, trace


class JobError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code, self.detail = status_code, detail


def default_job(s: dict[str, Any]) -> dict[str, Any]:
    d = (s.get("work_order") or {}).get("draft") or {}
    return {"assigned_to": f"{s['machine']['plant']} crew A", "status": "PLANNED",
            "steps": [{"text": t, "done": False, "by": None, "at": None} for t in d.get("steps", [])],
            "loto_steps": list(d.get("loto_steps", [])), "log": [], "cmms_sync": None}


def view(s: dict[str, Any]) -> dict[str, Any] | None:
    """The job for a planned workflow (created lazily for workflows planned before jobs existed)."""
    if s.get("job"):
        return s["job"]
    if s["status"] == "READY_FOR_MAINTENANCE" and (s.get("work_order") or {}).get("draft"):
        return default_job(s)
    return None


def _now() -> str:
    return db.utcnow()


def _log(s: dict[str, Any], job: dict[str, Any], who: str, what: str, **extra: Any) -> None:
    job["log"].append({"at": _now(), "by": who, "what": what, **extra})
    trace.record(component="JobTracker", event=f"job_{what}", workflow_id=s["workflow_id"], trace_id=s["trace_id"],
                 machine_id=s["machine"]["machine_id"], actor=who, decision=job["status"], output_summary={"assigned_to": job["assigned_to"], **extra})


def _cmms(s: dict[str, Any], job: dict[str, Any], status: str, note: str) -> None:
    wo = s["work_order"].get("cmms_id")
    if not wo:
        job["cmms_sync"] = "NO_CMMS_ID"
        return
    r = action_layer.execute(s, "CMMS_STATUS", {"wo_number": wo, "status": status, "notes": note}, logical=status.lower())
    job["cmms_sync"] = r.status if r.status != "CONFIRMED" else f"CMMS {status}"
    if r.status == "CONFIRMED":
        s["work_order"]["status"] = r.response.get("status", status)
    elif r.status in ("FAILED", "BLOCKED"):
        raise JobError(502, f"CMMS did not confirm {status}: {r.error}")


def act(workflow_id: str, action: str, ident: dict[str, Any], *, step: int | None = None, done: bool | None = None,
        crew: str | None = None, note: str = "") -> dict[str, Any]:
    who = f"{ident['user']} ({ident['role']})"
    with orchestrator._lock(workflow_id):
        s = orchestrator.load(workflow_id)
        if s is None:
            raise JobError(404, "Workflow not found")
        if ident.get("plant") and s["machine"]["plant"] != ident["plant"]:
            raise JobError(403, f"{ident['role']} for {ident['plant']} cannot act on {s['machine']['machine_id']}")
        job = view(s)
        if job is None:
            raise JobError(409, f"No planned job yet (workflow is {s['status']})")
        st = job["status"]
        if action == "reassign":
            if st in ("CLOSED", "RETURNED"):
                raise JobError(409, "Job already closed")
            new = f"{s['machine']['plant']} crew {crew}"
            if new == job["assigned_to"]:
                raise JobError(409, f"Already assigned to {new}")
            old, job["assigned_to"] = job["assigned_to"], new
            _log(s, job, who, "reassigned", **{"from": old, "to": new})
        elif action == "handover":
            if st != "PLANNED":
                raise JobError(409, f"Machine handover needs a PLANNED job (job is {st})")
            job["status"] = "HANDED_OVER"
            _cmms(s, job, "IN_PROGRESS", f"Machine handed over to {job['assigned_to']} by {who}. {note}".strip())
            _log(s, job, who, "handed_over", note=note)
        elif action == "step":
            if st not in ("HANDED_OVER", "IN_PROGRESS"):
                raise JobError(409, "Steps can be ticked only after the shift supervisor hands the machine over" if st == "PLANNED" else f"Job is {st}")
            if ident.get("assigned_crew") != job["assigned_to"]:
                raise JobError(403, f"This job is assigned to {job['assigned_to']}")
            if step is None or not 0 <= step < len(job["steps"]):
                raise JobError(422, "Unknown step")
            job["steps"][step].update(done=bool(done), by=who if done else None, at=_now() if done else None)
            job["status"] = "IN_PROGRESS"
            _log(s, job, who, "step_done" if done else "step_undone", step=step + 1)
        elif action == "close":
            if st not in ("HANDED_OVER", "IN_PROGRESS"):
                raise JobError(409, f"Only a job in progress can be closed (job is {st})")
            if ident.get("assigned_crew") != job["assigned_to"]:
                raise JobError(403, f"This job is assigned to {job['assigned_to']}")
            left = [i + 1 for i, x in enumerate(job["steps"]) if not x["done"]]
            if left:
                raise JobError(409, f"Steps still open: {', '.join(map(str, left))}")
            job["status"] = "CLOSED"
            _cmms(s, job, "COMPLETED", f"Closed by {who}. {note}".strip())
            _log(s, job, who, "closed", note=note)
        elif action == "return":
            if st != "CLOSED":
                raise JobError(409, f"Machine can be returned to production only after the job is closed (job is {st})")
            job["status"] = "RETURNED"
            s["status"], s["waiting_reason"] = "COMPLETED", f"Maintenance done; machine returned to production by {who}"
            _log(s, job, who, "returned", note=note)
        else:
            raise JobError(400, f"Unknown job action {action}")
        s["job"] = job
        orchestrator.save(s)
        return job
