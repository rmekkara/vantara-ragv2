"""Production Planning adapter."""
from __future__ import annotations

from typing import Any

from .base import ApiError, client


def schedule(machine_id: str, start: str | None = None, end: str | None = None) -> list[dict[str, Any]]:
    return client().get("/planning/schedule", params={"machine_id": machine_id, "start": start, "end": end})


def windows(machine_id: str, duration_hours: float, horizon_days: int = 7, allow_priority: str = "NO_LOAD") -> list[dict[str, Any]]:
    return client().get("/planning/windows", params={"machine_id": machine_id, "duration_hours": duration_hours,
                                                     "horizon_days": horizon_days, "allow_priority": allow_priority})


def get_request(rid: str) -> dict[str, Any]:
    return client().get(f"/planning/maintenance-requests/{rid}")


# ---- write (Action Layer only)
def _maintenance_request(payload: dict[str, Any]) -> tuple[Any, dict]:
    """The planner answers 409 for a P1-CRITICAL clash. That is a business
    answer (REJECTED + counter-proposals), not a failure, so it is returned."""
    try:
        return client().request("POST", "/planning/maintenance-requests", json=payload)
    except ApiError as e:
        if e.status_code == 409 and isinstance(e.body, dict) and e.body.get("status") == "REJECTED":
            return e.body, {"http_status": 409}
        raise
