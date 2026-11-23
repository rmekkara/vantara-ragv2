"""R4 parts validation (docs/05: the app must validate parts before a work order).

Whatever diagnosis adapter proposes the parts, a part is kept only when it is
supported by evidence:
  * used in at least `parts_min_history_share` of similar past repairs on this
    model (same failure code), or
  * named in a technician-permitted (non-restricted) section of the eligible SOP,
    and not only as a conditional alternative ("replace X instead if ...").
Parts that cannot be validated at all (no history and no SOP) are kept and flagged.
Dropped parts are recorded with the reason - nothing is removed silently.
"""
from __future__ import annotations

from typing import Any

from .. import documents
from ..adapters.rag import _abbrev_parts, _conditional_parts


def validate(*, required: list[dict[str, Any]], failure_mode: str | None, history: list[dict[str, Any]],
             catalogue: list[dict[str, Any]], sop_doc_id: str | None, sop_version: str | None,
             min_share: float) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    model_parts = [p["part_number"] for p in catalogue]
    similar = [h for h in history if failure_mode and h.get("failure_code") == failure_mode]
    votes: dict[str, int] = {}
    for h in similar:
        used = [p for p in str(h.get("parts_used", "")).split(";") if p] or _abbrev_parts(str(h.get("work_notes", "")), model_parts)
        for pn in set(used):
            votes[pn] = votes.get(pn, 0) + 1
    sop_parts: set[str] = set()
    restricted_only: set[str] = set()
    conditional: set[str] = set()
    doc = next((d for d in documents.by_id(sop_doc_id) if d.version == sop_version), None) if sop_doc_id else None
    if doc is None and sop_doc_id:
        doc = next(iter(documents.by_id(sop_doc_id)), None)
    if doc is not None:
        allowed = {p for c in doc.chunks if not (c.restricted_hv or c.restricted_confined) for p in c.parts}
        restricted = {p for c in doc.chunks if (c.restricted_hv or c.restricted_confined) for p in c.parts}
        sop_parts, restricted_only = allowed, restricted - allowed
        conditional = _conditional_parts(doc.text)

    kept, report = [], []
    n = len(similar)
    for part in required:
        pn = part["part_number"]
        share = votes.get(pn, 0) / n if n else None
        in_sop = pn in sop_parts and pn not in conditional
        if n == 0 and doc is None:
            keep, why = True, "kept: no similar repairs or SOP to validate against (flagged)"
        elif share is not None and share >= min_share:
            keep, why = True, f"used in {votes.get(pn, 0)}/{n} similar repairs"
        elif in_sop:
            keep, why = True, f"named in technician section of {doc.doc_id} v{doc.version}"
        else:
            keep = False
            bits = [f"used in {votes.get(pn, 0)}/{n} similar repairs" if n else "no similar repairs"]
            if pn in restricted_only:
                bits.append(f"only named in the restricted (HV/confined) section of {doc.doc_id}")
            elif pn in conditional:
                bits.append(f"only a conditional alternative in {doc.doc_id}")
            elif doc is not None:
                bits.append(f"not named in {doc.doc_id}")
            why = "dropped: " + "; ".join(bits)
        entry = {"part_number": pn, "description": part.get("description"), "kept": keep, "reason": why,
                 "history_share": round(share, 2) if share is not None else None}
        report.append(entry)
        if keep:
            p = dict(part)
            p["history_share"] = entry["history_share"]
            p["basis"] = list(dict.fromkeys([*(part.get("basis") or []), "R4 validation: " + why]))
            kept.append(p)
    return kept, report
