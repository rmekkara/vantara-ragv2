"""Diagnosis Agent: assembles context (machine, ML result, masked maintenance
history, compatible parts) and calls the replaceable Diagnosis/RAG adapter.
No enterprise writes."""
from __future__ import annotations

import re
from typing import Any

import pandas as pd

from .. import faults
from ..adapters.enterprise import cmms, inventory
from ..adapters.rag import DiagnosisResult, RAGUnavailable, get_diagnosis_adapter

NAME_FIELDS = ("technician", "approved_by", "created_by")


def mask_people(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Privacy: technician names are personal data. Drop name fields and mask
    any known names inside free text before any (potentially external) model call."""
    names = {str(r.get("technician")).strip() for r in rows if r.get("technician")}
    pats = [re.compile(re.escape(n), re.I) for n in sorted(names, key=len, reverse=True) if len(n) > 2]
    out = []
    for r in rows:
        r = {k: v for k, v in r.items() if k not in NAME_FIELDS}
        if r.get("work_notes"):
            t = str(r["work_notes"])
            for p in pats:
                t = p.sub("[PERSON]", t)
            r["work_notes"] = t
        out.append(r)
    return out


def history(machine: dict[str, Any]) -> list[dict[str, Any]]:
    """Breakdown/corrective history for this machine plus same-model machines (similar repairs)."""
    own = cmms.list_work_orders(machine_id=machine["machine_id"], limit=500)
    same = []
    from ..adapters.enterprise import historian
    for m in historian.list_machines():
        if m["model"] == machine["model"] and m["machine_id"] != machine["machine_id"]:
            same.extend(w for w in cmms.list_work_orders(machine_id=m["machine_id"], wo_type="BREAKDOWN", limit=200))
    rows = [w for w in own + same if w.get("wo_type") in ("BREAKDOWN", "CORRECTIVE") and w.get("source") == "history"]
    return mask_people(rows)


def run(*, machine: dict[str, Any], ml: dict[str, Any], sim_now: pd.Timestamp, symptom: str | None) -> tuple[DiagnosisResult, list[dict[str, Any]], list[dict[str, Any]]]:
    if faults.get()["rag_down"]:
        raise RAGUnavailable("RAG adapter unavailable (Failure Lab fault injection)")
    hist = history(machine)
    catalogue = inventory.parts(model=machine["model"])
    ctx = {"machine": machine, "ml": ml, "sim_now": sim_now, "history": hist, "catalogue": catalogue, "symptom": symptom}
    adapter = get_diagnosis_adapter()
    res = adapter.diagnose(ctx)
    res.adapter = res.adapter or adapter.name
    return res, hist, catalogue
