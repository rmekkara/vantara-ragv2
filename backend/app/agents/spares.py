"""Spares Agent: local reserve -> inter-plant transfer -> procurement.
Reads Inventory only; reservations / transfers are executed by the Action Layer.
Never assumes stock when Inventory is unavailable (adapter raises)."""
from __future__ import annotations

from typing import Any

from ..adapters.enterprise import inventory

TRANSIT_DAYS = {frozenset({"P1", "P3"}): 1}  # any route to/from P2: 2 days (Inventory API doc)


def transit_days(a: str, b: str) -> int:
    return TRANSIT_DAYS.get(frozenset({a, b}), 2)


def plan(*, plant: str, parts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for p in parts:
        detail = inventory.part(p["part_number"])
        qty = int(p.get("qty", 1))
        stock = detail.get("stock", [])
        local = next((s for s in stock if s["plant"] == plant), None)
        row: dict[str, Any] = {"part_number": p["part_number"], "description": detail.get("description"), "qty": qty,
                               "criticality": detail.get("criticality"), "unit_cost_inr": int(detail.get("unit_cost_inr", 0)),
                               "compatible_models": detail.get("compatible_models"), "related_failure_modes": detail.get("related_failure_modes"),
                               "reorder_point": detail.get("reorder_point"), "max_stock": detail.get("max_stock"), "stock": stock}
        if local and local["available"] >= qty:
            row.update(route="RESERVE_LOCAL", source_plant=plant, rationale=f"{local['available']} available at {plant} ({local['bin_location']})")
        else:
            others = [s for s in stock if s["plant"] != plant and s["available"] >= qty]
            if others:
                best = sorted(others, key=lambda s: (transit_days(s["plant"], plant), -s["available"]))[0]
                row.update(route="TRANSFER", source_plant=best["plant"], transit_days=transit_days(best["plant"], plant),
                           rationale=f"0 available at {plant}; {best['available']} at {best['plant']} (transit {transit_days(best['plant'], plant)} d)")
            else:
                row.update(route="PROCURE", source_plant=None, rationale="No available stock in any plant - supplier lookup required")
        out.append(row)
    return out
