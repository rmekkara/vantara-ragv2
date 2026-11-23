"""Historian (read-only) + Plant 2 edge gateway adapter.

There is deliberately NO write / control method here: the Historian path is
read-only and the product never issues PLC/SCADA commands.
"""
from __future__ import annotations

import threading
import time
from typing import Any

from .base import DependencyError, client

_CACHE: dict[str, Any] = {"machines": None, "at": 0.0}
_LOCK = threading.Lock()


def list_machines(force: bool = False) -> list[dict[str, Any]]:
    with _LOCK:
        if not force and _CACHE["machines"] is not None and time.time() - _CACHE["at"] < 300:
            return _CACHE["machines"]
    rows = client().get("/historian/machines")
    with _LOCK:
        _CACHE["machines"], _CACHE["at"] = rows, time.time()
    return rows


def get_machine(machine_id: str) -> dict[str, Any] | None:
    return next((m for m in list_machines() if m["machine_id"] == machine_id), None)


def latest(machine_id: str) -> dict[str, Any]:
    return client().get(f"/historian/machines/{machine_id}/latest")


def readings(machine_id: str, start: str | None = None, end: str | None = None, limit: int = 500,
             allow_edge: bool = True) -> dict[str, Any]:
    """Returns {"readings": [...], "source": "cloud-historian" | "edge-gateway-P2", "degraded": bool}.

    For Plant 2 machines, if the cloud link is down (503 'offline') the
    adapter falls back to the Plant 2 edge gateway, and flags degraded mode.
    """
    params = {"start": start, "end": end, "limit": limit}
    try:
        data = client().get(f"/historian/machines/{machine_id}/readings", params=params)
        return {"readings": data["readings"], "source": "cloud-historian", "degraded": False, "sim_clock": data.get("sim_clock")}
    except DependencyError as e:
        if not (allow_edge and machine_id.startswith("P2") and e.kind in ("offline", "unavailable", "timeout")):
            raise
        edge = client().get(f"/edge/p2/historian/machines/{machine_id}/readings", params=params)
        return {"readings": edge["readings"], "source": edge.get("source", "edge-gateway-P2"), "degraded": True,
                "degraded_reason": e.detail}
