"""Inventory adapter."""
from __future__ import annotations

from typing import Any

from .base import client


def parts(model: str | None = None, failure_mode: str | None = None, q: str | None = None) -> list[dict[str, Any]]:
    return client().get("/inventory/parts", params={"model": model, "failure_mode": failure_mode, "q": q})


def part(pn: str) -> dict[str, Any]:
    return client().get(f"/inventory/parts/{pn}")


# ---- write (Action Layer only)
def _reserve(payload: dict[str, Any]) -> tuple[Any, dict]:
    return client().request("POST", "/inventory/reservations", json=payload)


def _release_reservation(rid: str) -> tuple[Any, dict]:
    return client().request("DELETE", f"/inventory/reservations/{rid}")


def _transfer(payload: dict[str, Any]) -> tuple[Any, dict]:
    return client().request("POST", "/inventory/transfers", json=payload)
