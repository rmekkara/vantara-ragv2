"""Background execution: workflow runs happen off the request thread; a
poller tracks dependency health / Plant 2 connectivity and replays the
offline queue on reconnect."""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from . import db, offline_queue, orchestrator, trace
from .adapters.enterprise import admin
from .adapters.enterprise.base import DependencyError
from .config import ENV

_POOL = ThreadPoolExecutor(max_workers=8, thread_name_prefix="wf")
_STATE: dict[str, Any] = {"plant2_offline": None, "mock_api": "UNKNOWN", "last_poll": None, "sim_clock": None}
_STOP = threading.Event()
_SYNC = False  # tests run synchronously


def set_sync(v: bool) -> None:
    global _SYNC
    _SYNC = v


def submit(workflow_id: str, reason: str = "run") -> None:
    if _SYNC:
        orchestrator.run(workflow_id, reason)
    else:
        _POOL.submit(_safe_run, workflow_id, reason)


def _safe_run(workflow_id: str, reason: str) -> None:
    try:
        orchestrator.run(workflow_id, reason)
    except Exception as e:  # pragma: no cover
        trace.record(component="Runtime", event="run_crashed", workflow_id=workflow_id, status="FAILED", error=repr(e))


def resume_waiting_for_approval(approval: dict[str, Any]) -> None:
    submit(approval["workflow_id"], f"approval {approval['approval_id']} {approval['status']}")


def state() -> dict[str, Any]:
    return dict(_STATE)


def poll_once() -> dict[str, Any]:
    try:
        h = admin.health()
        _STATE.update(mock_api="UP", sim_clock=h.get("sim_clock"), last_poll=db.utcnow())
        p2 = bool(h.get("plant2_cloud_offline"))
        if _STATE["plant2_offline"] is not None and p2 != _STATE["plant2_offline"]:
            trace.record(component="EdgeP2", event="plant2_link_changed", status="DEGRADED" if p2 else "OK",
                         decision="OFFLINE" if p2 else "ONLINE", sim_ts=h.get("sim_clock"))
        _STATE["plant2_offline"] = p2
        queued = db.query_one("SELECT COUNT(*) n FROM offline_queue WHERE status='QUEUED'")["n"]
        if queued:
            offline_queue.process(resume=submit)
    except DependencyError as e:
        _STATE.update(mock_api="DOWN", last_poll=db.utcnow(), error=str(e))
    return state()


def _loop() -> None:
    while not _STOP.wait(ENV.background_poll_s):
        try:
            poll_once()
        except Exception as e:  # pragma: no cover
            trace.record(component="Runtime", event="poller_error", status="FAILED", error=repr(e))


def start() -> None:
    if ENV.run_background:
        threading.Thread(target=_loop, name="poller", daemon=True).start()


def stop() -> None:
    _STOP.set()
