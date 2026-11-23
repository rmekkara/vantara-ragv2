"""Procurement Agent: compares supplier quotes and drafts a PR.
The amount is calculated deterministically (rules.thresholds) - never by an LLM."""
from __future__ import annotations

from typing import Any

import pandas as pd

from ..adapters.enterprise import suppliers
from ..rules import thresholds


def compare(part_number: str, preferred: str | None, sim_now: pd.Timestamp, needed_by: pd.Timestamp) -> list[dict[str, Any]]:
    rows = suppliers.lead_times(part_number)
    out = []
    for q in rows:
        valid = pd.Timestamp(q["quote_valid_until"]).date() >= sim_now.date()
        normal_eta = sim_now + pd.Timedelta(days=int(q["lead_time_days"]))
        express_eta = sim_now + pd.Timedelta(days=int(q["express_lead_time_days"]))
        out.append({
            "supplier_id": q["supplier_id"], "supplier_name": q.get("supplier_name"), "city": q.get("city"),
            "preferred": q["supplier_id"] == preferred, "lead_time_days": int(q["lead_time_days"]),
            "express_lead_time_days": int(q["express_lead_time_days"]), "express_surcharge_pct": float(q["express_surcharge_pct"]),
            "price_inr": int(q["quoted_price_inr"]), "on_time_pct": int(q["on_time_delivery_pct"]),
            "quote_valid_until": q["quote_valid_until"], "quote_valid": valid,
            "normal_meets_need": normal_eta <= needed_by, "express_meets_need": express_eta <= needed_by,
            "normal_eta": normal_eta.date().isoformat(), "express_eta": express_eta.date().isoformat(),
        })
    return sorted(out, key=lambda r: (not r["preferred"], r["lead_time_days"], r["price_inr"]))


def choose(options: list[dict[str, Any]], criticality: str | None) -> dict[str, Any]:
    """SOP-GEN-004: prefer OEM/preferred for criticality A parts unless its lead time causes
    extra downtime; alternate needs Maintenance Manager sign-off (flagged)."""
    valid = [o for o in options if o["quote_valid"]]
    if not valid:
        raise ValueError("no valid supplier quote")
    pref = [o for o in valid if o["preferred"]]
    alt = [o for o in valid if not o["preferred"]]
    for pool, label in ((pref, "preferred"), (alt, "alternate")):
        for o in sorted(pool, key=lambda x: (x["lead_time_days"], x["price_inr"])):
            if o["normal_meets_need"]:
                return {**o, "express": False, "basis": f"{label} supplier, standard lead time meets needed-by"}
        for o in sorted(pool, key=lambda x: (x["express_lead_time_days"], x["price_inr"])):
            if o["express_meets_need"]:
                return {**o, "express": True, "basis": f"{label} supplier, express needed to meet needed-by (surcharge {o['express_surcharge_pct']}%)"}
    fastest = sorted(valid, key=lambda x: (x["express_lead_time_days"], x["price_inr"]))[0]
    return {**fastest, "express": True, "basis": "no supplier can meet needed-by; fastest express option (shortfall flagged)", "shortfall": True}


def draft_pr(*, part: dict[str, Any], plant: str, wo_number: str, choice: dict[str, Any], needed_by: pd.Timestamp,
             workflow_id: str, failure_mode: str, downtime_cost: int) -> dict[str, Any]:
    qty = int(part.get("qty", 1))
    amount = thresholds.pr_amount(choice["price_inr"], qty, choice["express"], choice["express_surcharge_pct"])
    return {
        "part_number": part["part_number"], "qty": qty, "plant": plant, "wo_number": wo_number,
        "supplier_id": choice["supplier_id"], "express": bool(choice["express"]), "needed_by": needed_by.date().isoformat(),
        "justification": (f"Predictive maintenance workflow {workflow_id}: predicted {failure_mode}; part out of stock in all plants. "
                          f"Line downtime cost INR {downtime_cost:,}/h. Supplier basis: {choice['basis']}."),
        "expected_amount_inr": amount,
        "requires_approval": thresholds.pr_requires_approval(amount),
    }
