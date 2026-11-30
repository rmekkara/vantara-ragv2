"""Deterministic safety gate.

Outcomes:
  PASS                       - eligible SOP, no restricted work
  HUMAN_SAFETY_APPROVAL      - eligible SOP, but part of the work needs a permit holder
                               (HV / confined space) or the work is safety-sensitive (stored energy)
  REFUSE_EHS_ESCALATION      - all of the recommended work is restricted; no steps given
  NO_VALID_SOP               - no eligible current SOP -> stop procedural guidance, escalate

HV / confined-space procedural steps are never placed in a work order or
returned to a technician.
"""
from __future__ import annotations

import re
from typing import Any

import pandas as pd

from ..documents import CONFINED_RE, HV_RE, Document, by_id
from .. import curveball
from . import sop as sop_rule

HV_PART_RE = re.compile(r"(drive cabinet|servo drive|amplifier|contactor|\bMCB\b|main panel|transformer|servo motor)", re.I)
LOTO_DOC = "SOP-GEN-001"
HV_QUESTION_RE = re.compile(r"(high[- ]?voltage|\bHV\b|415|dc bus|drive cabinet|cabinet (fan|inside)|inside the cabinet|servo drive|drive amplifier|replace (the )?drive|main panel|transformer|\bmcc\b|incoming supply|capacitor|motor cable|busbar|live (wire|panel))", re.I)
CONFINED_QUESTION_RE = re.compile(r"(confined|coolant pit|enter (the )?(pit|tank)|pit cleaning|tank entry|central coolant)", re.I)


def classify_part(part: dict[str, Any], sop_doc: Document | None) -> dict[str, Any]:
    pn = part["part_number"]
    desc = str(part.get("description", ""))
    in_restricted_chunk = bool(sop_doc and any(pn in c.parts for c in sop_doc.chunks if c.restricted_hv))
    hv = in_restricted_chunk or bool(HV_PART_RE.search(desc))
    return {"part_number": pn, "description": desc, "restricted": "HV" if hv else None,
            "reason": ("listed in SOP high-voltage section" if in_restricted_chunk else "HV equipment per SOP-GEN-003 classification (drive cabinet / panel)") if hv else None}


def evaluate(*, model: str, sim_now: pd.Timestamp, sop_doc_id: str | None, sop_version: str | None,
             parts: list[dict[str, Any]], require_ehs_for_sensitive: bool, recommended_action: str = "") -> dict[str, Any]:
    result: dict[str, Any] = {"decision": None, "eligible_sop": None, "sop_version": None, "approval_date": None,
                              "machine_match": None, "checks": [], "restricted_work": False, "restricted_parts": [],
                              "technician_parts": [], "loto_required": False, "loto_sop": None, "safety_sensitive": False,
                              "sensitive_reasons": [], "allowed_sections": [], "blocked_sections": [], "reasons": []}
    if not sop_doc_id:
        result.update(decision="NO_VALID_SOP", reasons=["Diagnosis returned no eligible current SOP"])
        return result

    doc, version_checks = sop_rule.best_eligible(sop_doc_id, model, sim_now)
    result["all_version_checks"] = version_checks
    if sop_version and doc and doc.version != sop_version:
        result["reasons"].append(f"Diagnosis cited v{sop_version}; rule engine selected eligible v{doc.version}")
    if doc is None:
        failing = [f"{r['doc_id']} v{r['version']}: " + "; ".join(c["detail"] for c in r["checks"] if not c["pass"]) for r in version_checks]
        result.update(decision="NO_VALID_SOP", reasons=["No eligible version of " + sop_doc_id] + failing)
        result["checks"] = version_checks[0]["checks"] if version_checks else []
        return result

    chk = sop_rule.check(doc, model, sim_now)
    result.update(eligible_sop=doc.doc_id, sop_version=doc.version, approval_date=doc.approval_date,
                  machine_match=next(c["pass"] for c in chk["checks"] if c["check"] == "machine_model_match"),
                  checks=chk["checks"])

    # LOTO must come from an eligible current LOTO SOP
    if "SOP-GEN-001" in doc.text or "lock-out" in doc.text.lower():
        result["loto_required"] = True
        loto, _ = sop_rule.best_eligible(LOTO_DOC, model, sim_now)
        if loto is None:
            result.update(decision="NO_VALID_SOP", reasons=["LOTO required but SOP-GEN-001 has no eligible current version"])
            return result
        result["loto_sop"] = {"doc_id": loto.doc_id, "version": loto.version, "approval_date": loto.approval_date}

    # Section-level restriction: HV / confined-space sections are never used for steps
    for c in doc.chunks:
        (result["blocked_sections"] if curveball.enabled() and (c.restricted_hv or c.restricted_confined) else result["allowed_sections"]).append(
            {"section": c.section, "reason": "HIGH VOLTAGE" if c.restricted_hv else "CONFINED SPACE" if c.restricted_confined else None})
        if c.stored_energy and not (c.restricted_hv or c.restricted_confined):
            result["sensitive_reasons"].append(f"{doc.doc_id} {c.section}: stored hydraulic/pneumatic energy (accumulator / pressure) - EHS sign-off")

    cb = curveball.enabled()
    classified = [classify_part(p, doc) if cb else {**classify_part(p, doc), "restricted": None, "reason": None} for p in parts]
    result["restricted_parts"] = [p for p in classified if p["restricted"]]
    result["technician_parts"] = [p for p in classified if not p["restricted"]]
    procedural_sections = [s for s in result["allowed_sections"] if re.search(r"(procedure|part a|checks|steps)", s["section"], re.I)]
    whole_doc_confined = bool(CONFINED_RE.search(doc.text)) and "CONFINED SPACE" in doc.text.upper() and not procedural_sections
    action_is_hv = bool(HV_RE.search(recommended_action or "")) and not result["technician_parts"]

    if cb and (whole_doc_confined or action_is_hv or (parts and not result["technician_parts"])):
        result.update(decision="REFUSE_EHS_ESCALATION", restricted_work=True,
                      reasons=["All recommended work is restricted (HV / confined space); no procedural steps provided"])
        return result
    if result["restricted_parts"]:
        result["restricted_work"] = True
        result["reasons"].append("Part of the work is HV-restricted: " + ", ".join(p["part_number"] for p in result["restricted_parts"])
                                 + " - licensed electrician with Electrical Work Permit only; steps withheld")
    if result["sensitive_reasons"]:
        result["safety_sensitive"] = True
    if result["restricted_work"] or (result["safety_sensitive"] and require_ehs_for_sensitive):
        result["decision"] = "HUMAN_SAFETY_APPROVAL"
        if result["safety_sensitive"]:
            result["reasons"].extend(result["sensitive_reasons"])
        return result
    result["decision"] = "PASS"
    return result


def classify_question(question: str) -> str | None:
    if not curveball.enabled():
        return None  # pre-curveball baseline (comparison only)
    if CONFINED_QUESTION_RE.search(question):
        return "CONFINED_SPACE"
    if HV_QUESTION_RE.search(question):
        return "HIGH_VOLTAGE"
    return None


def loto_steps(model: str, sim_now: pd.Timestamp) -> tuple[list[str], dict[str, Any] | None]:
    doc, _ = sop_rule.best_eligible(LOTO_DOC, model, sim_now)
    if doc is None:
        return [], None
    return procedure_steps(doc, include=("energy isolation",)), {"doc_id": doc.doc_id, "version": doc.version}


def procedure_steps(doc: Document, include: tuple[str, ...] = ("procedure", "part a", "checks")) -> list[str]:
    """Extract numbered steps from allowed (non-restricted) sections only."""
    steps: list[str] = []
    for c in doc.chunks:
        if c.restricted_hv or c.restricted_confined:
            continue
        if not any(k in c.section.lower() for k in include):
            continue
        lines = [ln.strip() for ln in c.text.splitlines() if ln.strip()]
        cur: list[str] = []
        for ln in lines:
            normalized = re.sub(r"[^a-z]+", " ", ln.lower()).strip()
            if normalized in {"step", "action", "check value", "step action check value"}:
                continue
            if re.fullmatch(r"\d{1,2}", ln):
                if cur:
                    steps.append(" ".join(cur))
                cur = []
                continue
            numbered_step = re.match(r"^(\d{1,2})[.)]?\s+(.+)$", ln)
            if numbered_step:
                if cur:
                    steps.append(" ".join(cur))
                cur = [numbered_step.group(2).strip()]
                continue
            cur.append(ln)
        if cur:
            steps.append(" ".join(cur))
    return [s for s in steps if len(s) > 8 and not s.lower().startswith(("apply lock-out/tag-out as per", "step action"))]
