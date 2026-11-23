"""Supplier adapter (read-only)."""
from __future__ import annotations

from typing import Any

from .base import client


def list_suppliers() -> list[dict[str, Any]]:
    return client().get("/suppliers")


def lead_times(part_number: str) -> list[dict[str, Any]]:
    return client().get("/suppliers/lead-time", params={"part_number": part_number})
