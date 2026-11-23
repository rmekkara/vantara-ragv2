"""CMMS / SAP PM adapter. Reads are open to agents; writes are called only by
the Action Layer."""
from __future__ import annotations

from typing import Any

from .base import client


def list_work_orders(machine_id: str | None = None, status: str | None = None, wo_type: str | None = None,
                     since: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
    return client().get("/cmms/work-orders", params={"machine_id": machine_id, "status": status, "wo_type": wo_type, "since": since, "limit": limit})


def get_work_order(wo: str) -> dict[str, Any]:
    return client().get(f"/cmms/work-orders/{wo}")


# ---- write (Action Layer only)
def _create_draft(payload: dict[str, Any]) -> tuple[Any, dict]:
    return client().request("POST", "/cmms/work-orders", json=payload)


def _patch(wo: str, payload: dict[str, Any]) -> tuple[Any, dict]:
    return client().request("PATCH", f"/cmms/work-orders/{wo}", json=payload)
