"""Diagnosis / RAG adapter (R3 - Muhammed owns the real retrieval + diagnosis).

Contract (docs/04): {machine_id, machine_model, failure_mode, confidence,
explanation, recommended_action, required_parts, sop{doc_id,version,status,
approval_date}, citations, safety_classification, rag_version}.

`StubKeywordDiagnosis` is a clearly-marked STUB. It:
  * ranks failure modes from the ML signal pattern using OEM-manual symptom
    rules (deterministic, explainable),
  * retrieves model-matched SOP/manual chunks by keyword,
  * filters to eligible current SOPs (the safety gate re-checks independently),
  * derives required parts from manual troubleshooting rows + similar
    historical repairs + SOP scope, validated against the Inventory API.
It does not call an LLM. No final demo claim should imply this is real RAG.
"""
from __future__ import annotations

import math
import os
import re
from collections import Counter
from typing import Any, Protocol

import httpx
import pandas as pd
from pydantic import BaseModel

from .. import db, documents
from ..rules import sop as sop_rule


class Citation(BaseModel):
    source_type: str  # SOP | OEM_MANUAL | WORK_ORDER_HISTORY
    doc_id: str
    version: str | None = None
    section: str | None = None
    snippet: str | None = None
    eligible: bool | None = None


class DiagnosisResult(BaseModel):
    machine_id: str
    machine_model: str
    failure_mode: str | None
    confidence: float | None
    explanation: str
    recommended_action: str | None
    required_parts: list[dict[str, Any]]
    sop: dict[str, Any] | None
    sop_candidates: list[dict[str, Any]] = []
    citations: list[Citation]
    similar_repairs: list[dict[str, Any]] = []
    alternatives: list[dict[str, Any]] = []
    safety_classification: str | None
    rag_version: str
    is_stub: bool = False
    no_result_reason: str | None = None
    # Routing outcome decided by the adapter (R3: OK / NO_VALID_SOP / NO_RESULT /
    # LOW_CONFIDENCE / ESCALATE_RESTRICTED / ERROR). None = route on numeric thresholds.
    status: str | None = None
    eligible_sop_count: int | None = None
    excluded_sops: list[str] = []
    parts_validation: list[dict[str, Any]] = []
    adapter: str | None = None


class RAGUnavailable(Exception):
    pass


class DiagnosisAdapter(Protocol):
    name: str

    def diagnose(self, ctx: dict[str, Any]) -> DiagnosisResult: ...


# Failure-mode signatures per model, from OEM manual troubleshooting tables.
# score = sum(weight * z) over signals; negative weights penalise contradicting signals.
SIGNATURES: dict[str, dict[str, dict[str, float]]] = {
    "Kestrel VM-850": {
        "SPINDLE_BEARING_WEAR": {"vibration_rms": 1.0, "temperature": 0.3},
        "SERVO_DRIVE_OVERHEAT": {"temperature": 1.0, "vibration_rms": -0.8},
        "COOLANT_PUMP_FAILURE": {"temperature": 0.6, "vibration_rms": -0.5, "spindle_load_pct": 0.2},
    },
    "Torvex TL-25": {
        "SPINDLE_BEARING_WEAR": {"vibration_rms": 1.0, "temperature": 0.3},
        "COOLANT_PUMP_FAILURE": {"temperature": 0.8, "vibration_rms": -0.5},
    },
    "Granite GX-400": {
        "SPINDLE_BEARING_WEAR": {"vibration_rms": 1.0, "temperature": 0.3},
        "HYDRAULIC_PUMP_WEAR": {"vibration_rms": 1.0, "temperature": 0.3},
    },
    "Moldra IM-180": {
        "HYDRAULIC_PUMP_WEAR": {"vibration_rms": 1.0, "temperature": 0.3},
        "HEATER_BAND_FAILURE": {"temperature": -0.9, "vibration_rms": -0.5},
    },
}
QUERY_TERMS = {
    "SPINDLE_BEARING_WEAR": ["spindle bearing", "bearing"],
    "SERVO_DRIVE_OVERHEAT": ["servo drive overheat", "overtemp", "al-410", "drive overtemperature", "cabinet"],
    "COOLANT_PUMP_FAILURE": ["coolant pump", "coolant"],
    "HYDRAULIC_PUMP_WEAR": ["hydraulic pump", "pump"],
    "HEATER_BAND_FAILURE": ["heater band", "heater"],
}
SYMPTOM_HINTS = {
    "SERVO_DRIVE_OVERHEAT": ["servo", "overtemp", "overheat", "al-410", "al-412", "drive alarm"],
    "SPINDLE_BEARING_WEAR": ["spindle noise", "bearing", "chatter", "spindle vibration"],
    "HYDRAULIC_PUMP_WEAR": ["hydraulic", "pump noise", "pressure drop", "clamp pressure", "cavitation"],
    "COOLANT_PUMP_FAILURE": ["coolant", "low flow"],
    "HEATER_BAND_FAILURE": ["heater", "zone temp", "barrel"],
}
RECOMMENDED = {
    "SPINDLE_BEARING_WEAR": "Plan spindle bearing replacement per the current site SOP before vibration reaches the danger band.",
    "SERVO_DRIVE_OVERHEAT": "Run the technician-permitted AL-410 checks (alarm log, cabinet fan running, door filter mat, axis binding, lubrication); cabinet fan / drive work inside the drive cabinet only by a licensed electrician under EWP.",
    "COOLANT_PUMP_FAILURE": "Inspect coolant flow and strainer; replace coolant pump or seal kit per the current SOP.",
    "HYDRAULIC_PUMP_WEAR": "Plan hydraulic pump replacement (pump, shaft seal, filters, oil) per the current SOP before pressure loss stops the line.",
    "HEATER_BAND_FAILURE": "Identify the failed zone and replace the barrel heater band / thermocouple per the current SOP.",
}


def _abbrev_parts(notes: str, model_parts: list[str]) -> list[str]:
    """Resolve shop-floor abbreviations like 'PMP + SEAL + FLT + OIL68' / '120 + CAB'."""
    found = set(documents.PART_RE.findall(notes))
    m = re.search(r"Used ([A-Z0-9 +]+)", notes)
    if m:
        for tok in [t.strip() for t in m.group(1).split("+")]:
            for pn in model_parts:
                if tok and pn.split("-")[-1] == tok:
                    found.add(pn)
    return sorted(found)


class StubKeywordDiagnosis:
    name = "STUB-keyword-rag"
    version = "STUB-keyword-rag-0.1"

    def diagnose(self, ctx: dict[str, Any]) -> DiagnosisResult:
        machine, ml = ctx["machine"], ctx["ml"]
        model, mid = machine["model"], machine["machine_id"]
        sim_now: pd.Timestamp = ctx["sim_now"]
        history: list[dict[str, Any]] = ctx.get("history", [])
        catalogue: list[dict[str, Any]] = ctx.get("catalogue", [])
        symptom = (ctx.get("symptom") or "").lower()
        if not documents.load():
            raise RAGUnavailable("document index is empty / unavailable")

        detail = ml.get("signal_detail") or {}
        z = {k: float(v.get("z", 0.0)) for k, v in detail.items() if isinstance(v, dict)}
        sigs = SIGNATURES.get(model, {})
        scores: dict[str, float] = {}
        for fm, w in sigs.items():
            s = 0.0
            for sig, wt in w.items():
                zv = z.get(sig, 0.0)
                s += wt * (zv if wt > 0 else (abs(zv) if fm == "HEATER_BAND_FAILURE" and sig == "temperature" else max(zv, 0.0)))
            if any(h in symptom for h in SYMPTOM_HINTS.get(fm, [])):
                s += 2.0
            scores[fm] = max(s, 0.0)
        hist_modes = Counter(h.get("failure_code") for h in history if h.get("wo_type") == "BREAKDOWN" and h.get("failure_code"))
        ranked = sorted(scores.items(), key=lambda kv: -kv[1])
        if not ranked or ranked[0][1] < 0.5:
            return DiagnosisResult(machine_id=mid, machine_model=model, failure_mode=None, confidence=None,
                                   explanation="No failure-mode signature matched the current signal pattern.",
                                   recommended_action=None, required_parts=[], sop=None, citations=[],
                                   safety_classification=None, rag_version=self.version, is_stub=True,
                                   no_result_reason="NO_MATCHING_SIGNATURE",
                                   alternatives=[{"failure_mode": k, "score": round(v, 2)} for k, v in ranked])
        fm, top = ranked[0]
        second = ranked[1][1] if len(ranked) > 1 else 0.0
        strength = 1 - math.exp(-top / 3.0)
        margin = (top - second) / top if top > 0 else 0.0
        similar = [h for h in history if h.get("failure_code") == fm]
        confidence = round(min(0.95, 0.45 + 0.35 * strength + 0.15 * margin + (0.05 if similar else 0.0)), 2)

        # ---- retrieval: model-matched SOP + OEM manual chunks
        hits = documents.search(QUERY_TERMS.get(fm, [fm.lower()]), model=model)
        citations: list[Citation] = []
        sop_candidates: list[dict[str, Any]] = []
        best_sop: dict[str, Any] | None = None
        seen_sop_ids: list[str] = []
        for score, d, chunk in hits:
            if d.doc_type == "SOP" and d.doc_id.startswith("SOP-GEN"):
                continue
            if d.doc_type == "SOP" and d.doc_id not in seen_sop_ids:
                seen_sop_ids.append(d.doc_id)
            if d.doc_type == "OEM_MANUAL" and chunk is not None:
                citations.append(Citation(source_type="OEM_MANUAL", doc_id=d.doc_id, version=d.version, section=chunk.section,
                                          snippet=_snippet(chunk.text, QUERY_TERMS.get(fm, [])), eligible=None))
        # also include register entries for the same SOP id that are not indexed (scanned) so the gate can explain
        for doc_id in seen_sop_ids[:1] + _unindexed_candidates(fm, model):
            if doc_id in [c["doc_id"] for c in sop_candidates]:
                continue
            best, checks = sop_rule.best_eligible(doc_id, model, sim_now)
            sop_candidates.extend(checks)
            if best is not None and best_sop is None:
                chunk = next((c for c in best.chunks if re.search(r"(procedure|part a|scope)", c.section, re.I)), best.chunks[0] if best.chunks else None)
                best_sop = {"doc_id": best.doc_id, "version": best.version, "status": best.status, "approval_date": best.approval_date, "title": best.title}
                citations.insert(0, Citation(source_type="SOP", doc_id=best.doc_id, version=best.version,
                                             section=chunk.section if chunk else None,
                                             snippet=_snippet(chunk.text, QUERY_TERMS.get(fm, [])) if chunk else None, eligible=True))

        # ---- required parts: manual rows + similar repairs + SOP scope, validated against inventory catalogue
        cat = {p["part_number"]: p for p in catalogue}
        model_parts = list(cat)
        votes: Counter[str] = Counter()
        for h in similar:
            used = [p for p in str(h.get("parts_used", "")).split(";") if p] or _abbrev_parts(str(h.get("work_notes", "")), model_parts)
            votes.update(set(used))
            citations.append(Citation(source_type="WORK_ORDER_HISTORY", doc_id=h["wo_number"], section=h.get("opened_at", "")[:10],
                                      snippet=str(h.get("work_notes", ""))[:160]))
        manual_parts: set[str] = set()
        for c in citations:
            if c.source_type == "OEM_MANUAL" and c.snippet:
                manual_parts.update(documents.PART_RE.findall(c.snippet))
        sop_parts: set[str] = set()
        if best_sop:
            d = next(x for x in documents.by_id(best_sop["doc_id"]) if x.version == best_sop["version"])
            for c in d.chunks:
                if re.search(r"scope", c.section, re.I):
                    sop_parts.update(c.parts)
        conditional: set[str] = set()
        for c in citations:
            if c.source_type == "OEM_MANUAL" and c.snippet:
                conditional |= _conditional_parts(c.snippet)
        if best_sop:
            conditional |= _conditional_parts(d.text)
        n = max(1, len(similar))
        required: list[dict[str, Any]] = []
        for pn in sorted(set(votes) | manual_parts | sop_parts):
            if pn not in cat:
                continue  # not compatible with this model per Inventory API
            p = cat[pn]
            related = str(p.get("related_failure_modes", ""))
            share = votes[pn] / n
            basis = []
            if pn in manual_parts:
                basis.append("OEM manual troubleshooting")
            if pn in sop_parts:
                basis.append("SOP scope")
            if votes[pn]:
                basis.append(f"{votes[pn]}/{len(similar)} similar repairs")
            if pn in conditional and share < 0.3:
                continue  # conditional ("replace X instead if shaft damaged") and not supported by repair history
            if pn in conditional:
                basis.append("conditional in SOP/manual")
            if (fm in related) and (pn in manual_parts or pn in sop_parts or share >= 0.3) or (not related and share >= 0.5):
                required.append({"part_number": pn, "description": p.get("description"), "qty": 1,
                                 "unit_cost_inr": int(p.get("unit_cost_inr", 0)), "criticality": p.get("criticality"),
                                 "basis": basis, "history_share": round(share, 2)})
        mvals = {k: v for k, v in detail.items() if isinstance(v, dict)}
        sig_txt = "; ".join(f"{k} recent {v['recent_mean']} vs baseline {v['baseline_mean']}±{v['baseline_std']} (z={v['z']})" for k, v in mvals.items())
        explanation = (f"[STUB template, no LLM] Signal pattern on {mid} ({model}): {sig_txt}. "
                       f"Best match: {fm} (score {top:.2f}; next {ranked[1][0] if len(ranked) > 1 else '-'} {second:.2f}). "
                       f"{len(similar)} similar historical repair(s) on this machine/model"
                       + (f"; parts most used: {', '.join(p for p, _ in votes.most_common(3))}." if votes else ".")
                       + ("" if best_sop else " No eligible current SOP was retrieved for this failure mode."))
        return DiagnosisResult(machine_id=mid, machine_model=model, failure_mode=fm, confidence=confidence, explanation=explanation,
                               recommended_action=RECOMMENDED.get(fm), required_parts=required, sop=best_sop,
                               sop_candidates=sop_candidates, citations=citations[:12],
                               similar_repairs=[{"wo_number": h["wo_number"], "opened_at": h.get("opened_at"), "downtime_hours": h.get("downtime_hours"), "parts_used": h.get("parts_used")} for h in similar][:10],
                               alternatives=[{"failure_mode": k, "score": round(v, 2)} for k, v in ranked],
                               safety_classification=None, rag_version=self.version, is_stub=True,
                               no_result_reason=None if best_sop else "NO_ELIGIBLE_SOP")


COND_RE = re.compile(r"(instead|seized|shaft (or housing )?(is )?damaged|if damaged)", re.I)


def _conditional_parts(text: str) -> set[str]:
    """Parts mentioned only as a conditional alternative (e.g. 'If the shaft is damaged, replace the cartridge X instead')."""
    out: set[str] = set()
    flat = text.replace("\n", " ")
    for m in documents.PART_RE.finditer(flat):
        before = flat[max(0, m.start() - 120): m.start()]
        after = flat[m.end(): m.end() + 12]
        # only the current sentence/row before the part counts
        before = re.split(r"(?<=[.;])\s|SP-[A-Z0-9-]+", before)[-1]
        if COND_RE.search(before) or "instead" in after.lower():
            out.add(m.group(0))
    return out


def _unindexed_candidates(fm: str, model: str) -> list[str]:
    """Register entries (incl. scanned ones) whose title matches the failure mode, model-filtered."""
    terms = QUERY_TERMS.get(fm, [])[:1]
    out = []
    for d in documents.load():
        if d.doc_type == "SOP" and documents.model_matches(d, model) and not d.doc_id.startswith("SOP-GEN") \
                and any(t in d.title.lower() for t in terms) and d.doc_id not in out:
            out.append(d.doc_id)
    return out


def _snippet(text: str, terms: list[str], width: int = 220) -> str:
    low = text.lower()
    idx = min([low.find(t) for t in terms if low.find(t) >= 0] or [0])
    s = text[max(0, idx - 40): idx + width].replace("\n", " ")
    return s.strip()


class HttpDiagnosisAdapter:
    """Contract-only client for R3's service: POST {RAG_SERVICE_URL}/diagnose."""
    name = "http"

    def __init__(self, url: str):
        self.url = url.rstrip("/")

    def diagnose(self, ctx: dict[str, Any]) -> DiagnosisResult:
        payload = {"machine": ctx["machine"], "ml": ctx["ml"], "sim_now": ctx["sim_now"].isoformat(),
                   "history": ctx.get("history", []), "symptom": ctx.get("symptom")}
        try:
            r = httpx.post(f"{self.url}/diagnose", json=payload, timeout=float(db.setting("http_timeout_s")) * 4)
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise RAGUnavailable(f"RAG service unavailable: {type(e).__name__}") from e
        return DiagnosisResult(**r.json())


_OVERRIDE: DiagnosisAdapter | None = None


def get_diagnosis_adapter() -> DiagnosisAdapter:
    """RAG_ADAPTER=r3 (default) uses the vendored R3 handoff; if it cannot load,
    the STUB is used and the fallback is visible in health / workflow state."""
    if _OVERRIDE is not None:
        return _OVERRIDE
    from .. import curveball
    if not curveball.enabled():
        return StubKeywordDiagnosis()  # R3's filter has the curveball rules built in; OFF compares against R4 rules only
    mode = os.environ.get("RAG_ADAPTER", "r3")
    if mode == "http" and os.environ.get("RAG_SERVICE_URL"):
        return HttpDiagnosisAdapter(os.environ["RAG_SERVICE_URL"])
    if mode == "r3":
        from . import r3_rag
        if r3_rag.available():
            return r3_rag.R3Diagnosis()
    return StubKeywordDiagnosis()


def set_diagnosis_adapter(adapter: DiagnosisAdapter | None) -> None:
    global _OVERRIDE
    _OVERRIDE = adapter
