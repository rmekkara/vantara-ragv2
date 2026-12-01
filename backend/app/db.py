"""SQLite persistence for workflow state, approvals, trace events, action
(idempotency) records, the offline queue and runtime settings.

Operational source data (machines, sensors, stock, ...) is NOT copied here;
it is always read through the instructor mock APIs.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

from .config import DEFAULT_SETTINGS, ENV

_LOCK = threading.RLock()
_CONN: sqlite3.Connection | None = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS workflows (
    workflow_id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL,
    machine_id TEXT NOT NULL,
    plant TEXT,
    status TEXT NOT NULL,
    stage TEXT,
    waiting_reason TEXT,
    risk TEXT,
    trigger_source TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    sim_created_at TEXT,
    state_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workflow_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    trace_id TEXT,
    workflow_id TEXT,
    machine_id TEXT,
    ts TEXT NOT NULL,
    sim_ts TEXT,
    component TEXT NOT NULL,
    event TEXT NOT NULL,
    tool TEXT,
    decision TEXT,
    status TEXT,
    input_summary TEXT,
    output_summary TEXT,
    model_version TEXT,
    prompt_version TEXT,
    sop_version TEXT,
    approval_id TEXT,
    actor TEXT,
    latency_ms REAL,
    retry_count INTEGER DEFAULT 0,
    error TEXT,
    data_json TEXT
);
CREATE INDEX IF NOT EXISTS ix_events_wf ON workflow_events(workflow_id);
CREATE TABLE IF NOT EXISTS llm_query_costs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    estimated_cost_inr REAL NOT NULL,
    token_source TEXT NOT NULL,
    latency_ms REAL
);
CREATE INDEX IF NOT EXISTS ix_llm_query_costs_created ON llm_query_costs(created_at);
CREATE TABLE IF NOT EXISTS approvals (
    approval_id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    trace_id TEXT,
    machine_id TEXT,
    gate TEXT NOT NULL,
    required_role TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    impact TEXT,
    payload_json TEXT,
    requested_at TEXT NOT NULL,
    expires_at TEXT,
    decided_at TEXT,
    decided_by TEXT,
    decided_role TEXT,
    comment TEXT,
    decision_json TEXT
);
CREATE TABLE IF NOT EXISTS action_records (
    idempotency_key TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    action_type TEXT NOT NULL,
    status TEXT NOT NULL,
    approval_id TEXT,
    request_json TEXT,
    response_json TEXT,
    attempts INTEGER DEFAULT 0,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS offline_queue (
    queue_id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    action_type TEXT,
    payload_json TEXT,
    payload_hash TEXT,
    approval_ref TEXT,
    idempotency_key TEXT,
    reason TEXT,
    status TEXT NOT NULL,
    queued_at TEXT NOT NULL,
    sim_queued_at TEXT,
    processed_at TEXT,
    result_json TEXT
);
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dependency_health (
    name TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    last_checked TEXT,
    latency_ms REAL,
    detail TEXT
);
CREATE TABLE IF NOT EXISTS knowledge_documents (
    id TEXT PRIMARY KEY,
    doc_id TEXT NOT NULL,
    version TEXT NOT NULL,
    doc_type TEXT NOT NULL,
    title TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    file_ext TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    applicable_models TEXT NOT NULL,
    approval_date TEXT NOT NULL,
    plant TEXT,
    uploaded_by TEXT NOT NULL,
    uploader_role TEXT NOT NULL,
    required_approver TEXT NOT NULL,
    required_ingester TEXT NOT NULL,
    status TEXT NOT NULL,
    approved_by TEXT,
    approved_at TEXT,
    decision_comment TEXT,
    extracted_text TEXT,
    config_json TEXT,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    ingestion_status TEXT NOT NULL DEFAULT 'NOT_INGESTED',
    ingested_by TEXT,
    ingested_at TEXT,
    ingestion_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(doc_id, version)
);
CREATE INDEX IF NOT EXISTS ix_knowledge_status ON knowledge_documents(status, ingestion_status);
"""


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def conn() -> sqlite3.Connection:
    global _CONN
    with _LOCK:
        if _CONN is None:
            init(ENV.db_path)
        assert _CONN is not None
        return _CONN


def init(path: str) -> None:
    global _CONN
    with _LOCK:
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        c = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL") if path != ":memory:" else None
        c.executescript(SCHEMA)
        _CONN = c


@contextmanager
def tx() -> Iterator[sqlite3.Connection]:
    with _LOCK:
        c = conn()
        c.execute("BEGIN")
        try:
            yield c
            c.execute("COMMIT")
        except Exception:
            c.execute("ROLLBACK")
            raise


def query(sql: str, params: tuple | list = ()) -> list[dict[str, Any]]:
    with _LOCK:
        return [dict(r) for r in conn().execute(sql, params).fetchall()]


def query_one(sql: str, params: tuple | list = ()) -> dict[str, Any] | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: tuple | list = ()) -> None:
    with _LOCK:
        conn().execute(sql, params)


def wipe_app_state() -> None:
    """Demo reset: clears workflows/approvals/trace/queue (keeps settings)."""
    with tx() as c:
        for t in ("workflows", "workflow_events", "llm_query_costs", "approvals", "action_records", "offline_queue", "dependency_health"):
            c.execute(f"DELETE FROM {t}")


# ---------------------------------------------------------------- settings
def get_settings() -> dict[str, Any]:
    out = dict(DEFAULT_SETTINGS)
    for r in query("SELECT key, value_json FROM app_settings"):
        if r["key"] in out:
            out[r["key"]] = json.loads(r["value_json"])
    return out


def setting(key: str) -> Any:
    return get_settings()[key]


def update_settings(values: dict[str, Any]) -> dict[str, Any]:
    from .config import RISK_LEVELS, SETTING_LIMITS, SETTING_ORDER
    unknown = set(values) - set(DEFAULT_SETTINGS)
    if unknown:
        raise KeyError(f"Unknown settings: {sorted(unknown)}")
    clean: dict[str, Any] = {}
    for k, v in values.items():
        default = DEFAULT_SETTINGS[k]
        if isinstance(default, bool):
            if not isinstance(v, bool):
                raise ValueError(f"{k} must be true or false")
        elif isinstance(default, (int, float)):
            if isinstance(v, bool) or v is None or v == "":
                raise ValueError(f"{k} needs a number")
            v = type(default)(float(v)) if isinstance(default, int) else float(v)
            lo, hi = SETTING_LIMITS.get(k, (float("-inf"), float("inf")))
            if not lo <= v <= hi:
                raise ValueError(f"{k} must be between {lo:g} and {hi:g} (got {v:g})")
        elif k == "actionable_risk_levels":
            if not isinstance(v, list) or not v or any(x not in RISK_LEVELS for x in v):
                raise ValueError(f"actionable_risk_levels must be a non-empty list of {', '.join(RISK_LEVELS)}")
        clean[k] = v
    merged = {**get_settings(), **clean}
    for a, b in SETTING_ORDER:
        if float(merged[a]) >= float(merged[b]):
            raise ValueError(f"{a} ({merged[a]:g}) must be lower than {b} ({merged[b]:g})")
    with tx() as c:
        for k, v in clean.items():
            c.execute("INSERT OR REPLACE INTO app_settings(key, value_json) VALUES (?, ?)", (k, json.dumps(v)))
    return get_settings()
