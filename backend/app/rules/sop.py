"""SOP eligibility rule (docs/06):

Evidence is eligible only if
 1. status is APPROVED
 2. approval date is within 12 months of the simulation clock
 3. machine/model matches
 4. document is not superseded by a newer APPROVED version
 5. content is indexed/readable (a scanned, un-OCR'd file cannot support a procedure)
"""
from __future__ import annotations

from typing import Any

import pandas as pd

from .. import curveball
from ..documents import Document, load, model_matches

SOP_VALIDITY_MONTHS = 12  # policy constant, not UI-tunable


def _withdrawn() -> set[str]:
    """SOP versions EHS has withdrawn from use ('DOC@version'). Managed on the EHS Safety desk."""
    try:
        from .. import db
        return set(db.setting("sop_withdrawn") or [])
    except Exception:  # settings unavailable (e.g. offline unit test) -> nothing withdrawn
        return set()


def _version_key(v: str) -> tuple:
    try:
        return tuple(int(x) for x in v.split("-")[0].split("."))
    except ValueError:
        return (0,)


def check(doc: Document, model: str, sim_now: pd.Timestamp, docs: list[Document] | None = None) -> dict[str, Any]:
    docs = docs if docs is not None else load()
    checks: list[dict[str, Any]] = []

    approved = doc.status == "APPROVED"
    checks.append({"check": "approved_document", "pass": approved, "detail": f"status={doc.status}"})

    within = False
    detail = "no approval date"
    if doc.approval_date and doc.approval_date not in ("-",):
        try:
            ad = pd.Timestamp(doc.approval_date).tz_localize(sim_now.tz) if pd.Timestamp(doc.approval_date).tzinfo is None else pd.Timestamp(doc.approval_date)
            limit = ad + pd.DateOffset(months=SOP_VALIDITY_MONTHS)
            within = sim_now <= limit
            detail = f"approved {doc.approval_date}; valid until {limit.date()} vs sim clock {sim_now.date()}"
        except (ValueError, TypeError):
            detail = f"unparseable approval date {doc.approval_date!r}"
    if not curveball.enabled() and approved:
        within, detail = True, f"12-month rule OFF (curveball disabled) - {detail}"
    checks.append({"check": "approved_within_12_months", "pass": within, "detail": detail})

    mm = model_matches(doc, model)
    checks.append({"check": "machine_model_match", "pass": mm, "detail": f"applies to '{doc.applicable_models}', machine model '{model}'"})

    newer = [d for d in docs if d.doc_id == doc.doc_id and d is not doc and d.status == "APPROVED"
             and _version_key(d.version) > _version_key(doc.version)]
    checks.append({"check": "not_superseded", "pass": not newer,
                   "detail": "no newer approved version" if not newer else f"superseded by v{newer[0].version}"})

    checks.append({"check": "content_indexed", "pass": doc.indexed,
                   "detail": "text indexed" if doc.indexed else "scanned image not OCR'd / not indexed (R3 OCR pending)"})

    withdrawn = f"{doc.doc_id}@{doc.version}" in _withdrawn()
    checks.append({"check": "ehs_not_withdrawn", "pass": not withdrawn,
                   "detail": "withdrawn from use by EHS" if withdrawn else "not withdrawn by EHS"})

    return {"doc_id": doc.doc_id, "version": doc.version, "status": doc.status, "approval_date": doc.approval_date,
            "eligible": all(c["pass"] for c in checks), "checks": checks, "title": doc.title}


def eligible_versions(doc_id: str, model: str, sim_now: pd.Timestamp) -> list[dict[str, Any]]:
    docs = load()
    return [check(d, model, sim_now, docs) for d in docs if d.doc_id == doc_id]


def best_eligible(doc_id: str, model: str, sim_now: pd.Timestamp) -> tuple[Document | None, list[dict[str, Any]]]:
    docs = load()
    results = [(d, check(d, model, sim_now, docs)) for d in docs if d.doc_id == doc_id]
    ok = [(d, r) for d, r in results if r["eligible"]]
    ok.sort(key=lambda x: _version_key(x[0].version), reverse=True)
    return (ok[0][0] if ok else None), [r for _, r in results]
