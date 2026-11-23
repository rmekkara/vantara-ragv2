"""Trace / audit event recording + structured JSON logging.

Trace chain: Sensor -> Prediction -> Evidence -> Reasoning -> Decision -> Approval -> Action.
Every significant event is persisted in `workflow_events` and logged as JSON.
"""
from __future__ import annotations

import json
import logging
import sys
from typing import Any

from . import db

_SECRET_KEYS = {"x-api-key", "api_key", "mock_api_key", "authorization", "password", "token"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        base = {"ts": db.utcnow(), "level": record.levelname, "logger": record.name, "msg": record.getMessage()}
        extra = getattr(record, "fields", None)
        if extra:
            base.update(extra)
        return json.dumps(base, default=str)


def setup_logging() -> None:
    root = logging.getLogger("vantara")
    if root.handlers:
        return
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(JsonFormatter())
    root.addHandler(h)
    root.setLevel(logging.INFO)
    root.propagate = False


log = logging.getLogger("vantara")


def scrub(obj: Any) -> Any:
    """Remove secrets before anything is logged or persisted."""
    if isinstance(obj, dict):
        return {k: ("***" if str(k).lower() in _SECRET_KEYS else scrub(v)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [scrub(v) for v in obj]
    return obj


def _short(v: Any, n: int = 400) -> str | None:
    if v is None:
        return None
    s = v if isinstance(v, str) else json.dumps(scrub(v), default=str)
    return s if len(s) <= n else s[: n - 3] + "..."


def record(
    *,
    component: str,
    event: str,
    workflow_id: str | None = None,
    trace_id: str | None = None,
    machine_id: str | None = None,
    sim_ts: str | None = None,
    tool: str | None = None,
    decision: str | None = None,
    status: str = "OK",
    input_summary: Any = None,
    output_summary: Any = None,
    model_version: str | None = None,
    prompt_version: str | None = None,
    sop_version: str | None = None,
    approval_id: str | None = None,
    actor: str | None = None,
    latency_ms: float | None = None,
    retry_count: int = 0,
    error: str | None = None,
    data: Any = None,
) -> None:
    row = dict(
        trace_id=trace_id, workflow_id=workflow_id, machine_id=machine_id, ts=db.utcnow(), sim_ts=sim_ts,
        component=component, event=event, tool=tool, decision=decision, status=status,
        input_summary=_short(input_summary), output_summary=_short(output_summary),
        model_version=model_version, prompt_version=prompt_version, sop_version=sop_version,
        approval_id=approval_id, actor=actor, latency_ms=latency_ms, retry_count=retry_count,
        error=_short(error, 800), data_json=json.dumps(scrub(data), default=str) if data is not None else None,
    )
    cols = ",".join(row)
    db.execute(f"INSERT INTO workflow_events({cols}) VALUES ({','.join('?' * len(row))})", list(row.values()))
    log.info(event, extra={"fields": {k: v for k, v in row.items() if v is not None and k != "data_json"}})


def events_for(workflow_id: str) -> list[dict[str, Any]]:
    rows = db.query("SELECT * FROM workflow_events WHERE workflow_id=? ORDER BY id", (workflow_id,))
    for r in rows:
        r["data"] = json.loads(r.pop("data_json")) if r.get("data_json") else None
    return rows
