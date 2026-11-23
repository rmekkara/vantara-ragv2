"""Procurement adapter."""
from __future__ import annotations

from typing import Any

from .base import client


def list_requisitions(status: str | None = None) -> list[dict[str, Any]]:
    return client().get("/procurement/requisitions", params={"status": status})


def get_requisition(pr: str) -> dict[str, Any]:
    return client().get(f"/procurement/requisitions/{pr}")


# ---- write (Action Layer only)
def _create(payload: dict[str, Any]) -> tuple[Any, dict]:
    return client().request("POST", "/procurement/requisitions", json=payload)


def _decision(pr: str, payload: dict[str, Any]) -> tuple[Any, dict]:
    return client().request("POST", f"/procurement/requisitions/{pr}/decision", json=payload)
