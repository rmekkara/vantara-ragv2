"""Work Order Agent: drafts the WO from eligible SOP content only.
Restricted (HV / confined-space) steps are never included."""
from __future__ import annotations

import re
import statistics
from typing import Any

import pandas as pd

from .. import documents
from ..rules import safety as safety_rule


def _tools(doc: documents.Document) -> list[str]:
    for c in doc.chunks:
        if "tools" in c.section.lower():
            return [t.strip().rstrip(".") for t in re.split(r";|\n", c.text) if t.strip()][:10]
    return []


def estimate_duration(history: list[dict[str, Any]], failure_mode: str, fallback: float) -> tuple[float, str]:
    d = [float(h["downtime_hours"]) for h in history if h.get("failure_code") == failure_mode and h.get("downtime_hours") not in (None, "")]
    if not d:
        return fallback, "default (no similar repairs)"
    med = statistics.median(d)
    # Planned predictive repair is shorter than a breakdown repair (no fault-finding / waiting); cap to planner limits.
    est = max(2.0, min(72.0, round(med * 0.6, 1)))
    return est, f"60% of median breakdown repair time ({med:.1f} h over {len(d)} similar repairs)"


def draft(*, wf: dict[str, Any], sim_now: pd.Timestamp, history: list[dict[str, Any]], fallback_hours: float) -> dict[str, Any]:
    m, ml, dx, sf = wf["machine"], wf["ml"], wf["diagnosis"], wf["safety"]
    doc = next(d for d in documents.by_id(sf["eligible_sop"]) if d.version == sf["sop_version"])
    steps = safety_rule.procedure_steps(doc)
    for rp in sf.get("restricted_parts", []):
        steps.append(f"ELECTRICAL TEAM ONLY (EWP required, SOP-GEN-003): {rp['part_number']} {rp['description']} - "
                     "steps intentionally not provided to technicians.")
    loto, loto_ref = safety_rule.loto_steps(m["model"], sim_now)
    refs = [{"doc_id": doc.doc_id, "version": doc.version}] + ([loto_ref] if loto_ref else [])
    duration, basis = estimate_duration(history, dx["failure_mode"], fallback_hours)
    crit = m.get("criticality")
    priority = "P1" if ml["risk"] == "HIGH" and crit == "A" else "P2" if ml["risk"] in ("HIGH", "MEDIUM") else "P3"
    parts = [{"part_number": p["part_number"], "qty": int(p.get("qty", 1))} for p in dx.get("required_parts", [])]
    return {
        "machine_id": m["machine_id"],
        "title": f"Predictive: {dx['failure_mode'].replace('_', ' ').title()} - {m['machine_id']}",
        "failure_mode": dx["failure_mode"],
        "priority": priority,
        "description": (f"Predicted {dx['failure_mode']} (ML risk {ml['risk']}, anomaly {ml['anomaly_score']}, window {ml['predicted_failure_window']}; "
                        f"diagnosis confidence {dx['confidence']}). {dx.get('recommended_action') or ''} Trace {wf['trace_id']}."),
        "steps": steps or ["Inspect per SOP " + doc.doc_id],
        "loto_steps": loto,
        "sop_references": refs,
        "parts": parts,
        "tools": _tools(doc),
        "estimated_duration_hours": duration,
        "duration_basis": basis,
        "created_by": "agent:work-order (draft for human approval)",
    }
