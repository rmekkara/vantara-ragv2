"""Adapter for the R3 RAG handoff (vendored, unmodified, in integrations/r3_rag).

R3 owns retrieval, OCR, the eligibility filter and the diagnosis ranking.
This module only:
  * loads the R3 package in-process (its own top-level packages:
    config, contracts, runtime, ingest),
  * maps R3's DiagnosisResponseBaseModel onto our DiagnosisResult contract,
  * maps R3's TechnicianAnswerBaseModel for the Technician Assistant.

If R3 cannot be loaded (missing dependency, index incompatible), the caller
falls back to the STUB and the failure is reported in integration health.
R4's own safety gate and SOP rule still re-check every R3 output.
"""
from __future__ import annotations

import json
import logging
import re
import os
import sys
import threading
import warnings
from pathlib import Path
from typing import Any

import pandas as pd

from .. import documents, knowledge
from ..config import ROOT
from ..rules import sop as sop_rule
from .rag import Citation, DiagnosisResult, QUERY_TERMS, RAGUnavailable, _unindexed_candidates

log = logging.getLogger("vantara")
R3_DIR = Path(os.environ.get("R3_RAG_DIR", str(ROOT / "integrations" / "r3_rag")))
_LOCK = threading.Lock()
_STATE: dict[str, Any] = {"loaded": False, "error": None, "mods": None, "metrics": None, "build": None}


def _load() -> None:
    with _LOCK:
        if _STATE["loaded"] or _STATE["error"]:
            return
        try:
            if not (R3_DIR / "runtime" / "diagnose.py").exists():
                raise FileNotFoundError(f"R3 handoff not found at {R3_DIR}")
            os.environ.setdefault("R3_DATA_DIR", str(ROOT / "provided" / "data"))
            if str(R3_DIR) not in sys.path:
                sys.path.insert(0, str(R3_DIR))
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")  # sklearn version warnings when unpickling the shipped index
                import contracts as r3_contracts  # type: ignore
                from runtime.diagnose import diagnose  # type: ignore
                from runtime.retrieve import get_index  # type: ignore
                from runtime.technician_qa import answer_question  # type: ignore
                import config as r3_config  # type: ignore
                index = get_index()  # load + validate the shipped index once
            _STATE["mods"] = {"contracts": r3_contracts, "diagnose": diagnose, "answer_question": answer_question,
                              "config": r3_config, "chunks": len(index.chunks)}
            for key, rel in (("metrics", "evaluation/metrics.json"), ("build", "index/build_report.json")):
                p = R3_DIR / rel
                _STATE[key] = json.loads(p.read_text(encoding="utf-8")) if p.exists() else None
            _STATE["loaded"] = True
            log.info("R3 RAG loaded", extra={"fields": {"dir": str(R3_DIR), "chunks": len(index.chunks)}})
        except Exception as e:  # noqa: BLE001 - any failure means: use the stub, and say so
            _STATE["error"] = f"{type(e).__name__}: {e}"
            log.warning("R3 RAG unavailable, using STUB", extra={"fields": {"error": _STATE["error"]}})


def enabled() -> bool:
    return os.environ.get("RAG_ADAPTER", "r3") == "r3" and available()


def available() -> bool:
    _load()
    return bool(_STATE["loaded"])


def status() -> dict[str, Any]:
    _load()
    mods = _STATE["mods"] or {}
    cfg = mods.get("config")
    try:
        from .. import llm_technician
        llm_status = llm_technician.status()
    except Exception as e:
        llm_status = {"enabled": True, "engine": "LangGraph", "vector_store": "FAISS", "error": str(e)}
    return {"loaded": _STATE["loaded"], "error": _STATE["error"], "dir": str(R3_DIR),
            "rag_version": getattr(cfg, "RAG_VERSION", None), "chunks": mods.get("chunks"),
            "metrics": _STATE["metrics"], "build_report": _STATE["build"],
            "min_confidence": getattr(cfg, "MIN_DIAGNOSIS_CONFIDENCE", None),
            "llm_technician": llm_status}


def _as_of(ts: pd.Timestamp):
    return ts.to_pydatetime()


def _source_type(doc_id: str) -> str:
    if doc_id.startswith("SOP-"):
        return "SOP"
    if doc_id.startswith("MAN-"):
        return "OEM_MANUAL"
    return "WORK_ORDER_HISTORY"


def _snippet(doc_id: str, section: str, version: str | None) -> tuple[str | None, str | None]:
    """Display-only excerpt from our document index for an R3 citation."""
    for d in documents.by_id(doc_id):
        if version and d.version != version:
            continue
        for c in d.chunks:
            if c.section == section:
                return d.version, c.text.replace("\n", " ")[:220]
    return version, None


class R3Diagnosis:
    name = "R3-rag"

    def diagnose(self, ctx: dict[str, Any]) -> DiagnosisResult:
        _load()
        if not _STATE["loaded"]:
            raise RAGUnavailable(f"R3 RAG not loaded: {_STATE['error']}")
        m = _STATE["mods"]
        C = m["contracts"]
        machine, ml, sim_now = ctx["machine"], ctx["ml"], ctx["sim_now"]
        history = ctx.get("history", [])
        catalogue = {p["part_number"]: p for p in ctx.get("catalogue", [])}
        req = C.DiagnosisRequestBaseModel(
            machine_id=machine["machine_id"], machine_model=machine["model"],
            anomaly_context=C.AnomalyContextBaseModel(risk=ml.get("risk") or "UNKNOWN", main_signals=list(ml.get("main_signals") or [])),
            as_of_time=_as_of(sim_now))
        r = m["diagnose"](req)
        status = r.status.value if hasattr(r.status, "value") else str(r.status)
        if status == "ERROR":
            raise RAGUnavailable(f"R3 diagnosis returned ERROR ({r.error})")

        sop = None
        if r.sop:
            title = next((d.title for d in documents.by_id(r.sop.doc_id) if d.version == r.sop.version), r.sop.doc_id)
            sop = {"doc_id": r.sop.doc_id, "version": r.sop.version, "status": r.sop.status, "approval_date": r.sop.approval_date, "title": title}

        hist_by_wo = {h["wo_number"]: h for h in history}
        citations: list[Citation] = []
        similar = []
        for c in r.citations:
            st = _source_type(c.doc_id)
            if st == "WORK_ORDER_HISTORY":
                h = hist_by_wo.get(c.doc_id, {})
                citations.append(Citation(source_type=st, doc_id=c.doc_id, section=str(h.get("opened_at", ""))[:10] or c.section,
                                          snippet=str(h.get("work_notes", ""))[:160] or None))
                if h:
                    similar.append({"wo_number": c.doc_id, "opened_at": h.get("opened_at"), "downtime_hours": h.get("downtime_hours"), "parts_used": h.get("parts_used")})
            else:
                ver = sop["version"] if (sop and sop["doc_id"] == c.doc_id) else None
                ver, snip = _snippet(c.doc_id, c.section, ver)
                citations.append(Citation(source_type=st, doc_id=c.doc_id, version=ver, section=f"{c.section} (p.{c.page})", snippet=snip,
                                          eligible=True if st == "SOP" else None))

        if r.failure_mode:
            query = " ".join(QUERY_TERMS.get(r.failure_mode, [r.failure_mode]))
            seen_dynamic: set[tuple[str, str]] = set()
            for hit in knowledge.search(query, model=machine["model"], limit=5):
                meta = hit.metadata
                source_type = str(meta.get("doc_type", ""))
                if source_type not in ("SOP", "OEM_MANUAL", "WORK_ORDER_HISTORY"):
                    continue
                citation_key = (str(meta["doc_id"]), str(meta["version"]))
                if citation_key in seen_dynamic:
                    continue
                seen_dynamic.add(citation_key)
                if source_type == "SOP":
                    eligible_doc, _ = sop_rule.best_eligible(meta["doc_id"], machine["model"], sim_now)
                    if eligible_doc is None or eligible_doc.version != meta["version"]:
                        continue
                    if sop is None:
                        sop = {"doc_id": eligible_doc.doc_id, "version": eligible_doc.version,
                               "status": eligible_doc.status, "approval_date": eligible_doc.approval_date,
                               "title": eligible_doc.title}
                citations.append(Citation(
                    source_type=source_type, doc_id=meta["doc_id"], version=meta["version"],
                    section=meta.get("section"), snippet=hit.page_content.replace("\n", " ")[:220],
                    eligible=True if source_type == "SOP" else None,
                ))

        # SOP versions for our own gate: R3's SOP, else the model's SOPs for this failure mode.
        cand_ids: list[str] = [sop["doc_id"]] if sop else []
        if r.failure_mode:
            cand_ids += [x for x in _unindexed_candidates(r.failure_mode, machine["model"]) if x not in cand_ids]
        for e in r.excluded_sops:
            did = e.split(" ")[0]
            if did.startswith("SOP-") and not did.startswith("SOP-GEN") and did not in cand_ids and r.failure_mode:
                cand_ids.append(did)
        sop_candidates: list[dict[str, Any]] = []
        for did in cand_ids[:3]:
            sop_candidates.extend(sop_rule.eligible_versions(did, machine["model"], sim_now))

        parts = []
        for pn in r.required_parts:
            p = catalogue.get(pn, {})
            parts.append({"part_number": pn, "description": p.get("description"), "qty": 1, "unit_cost_inr": int(p.get("unit_cost_inr", 0) or 0),
                          "criticality": p.get("criticality"), "basis": ["R3: spares master match for failure mode"], "history_share": None})

        return DiagnosisResult(
            machine_id=machine["machine_id"], machine_model=machine["model"], failure_mode=r.failure_mode,
            confidence=float(r.confidence) if r.failure_mode else None,
            explanation=f"[R3 {r.rag_version}; no LLM] {r.explanation} Confidence = share of weighted repair history (R3 assumption), not a calibrated probability.",
            recommended_action=r.recommended_action or None, required_parts=parts, sop=sop, sop_candidates=sop_candidates,
            citations=citations, similar_repairs=similar, alternatives=[],
            safety_classification=r.safety_classification.value if hasattr(r.safety_classification, "value") else str(r.safety_classification),
            rag_version=r.rag_version, is_stub=False, no_result_reason=None if status == "OK" else status,
            status=status, eligible_sop_count=r.eligible_sop_count, excluded_sops=list(r.excluded_sops), adapter="R3")


def answer(question: str, model: str, sim_now: pd.Timestamp, language: str = "en") -> dict[str, Any]:
    """R3 Technician Assistant answer, mapped to plain dict fields."""
    _load()
    if not _STATE["loaded"]:
        raise RAGUnavailable(f"R3 RAG not loaded: {_STATE['error']}")
    try:
        from .. import llm_technician
        if llm_technician.enabled():
            llm_result = llm_technician.answer(question, model, sim_now, language)
            cites = llm_result["sources"]
            if cites:
                return {
                    "status": "OK",
                    "answer": llm_result["answer"],
                    "citations": cites,
                    "rag_version": llm_result["rag_version"],
                }
    except Exception as e:
        log.warning("Technician LLM/FAISS answer unavailable; using R3 fallback",
                    extra={"fields": {"error": f"{type(e).__name__}: {e}"}})
    # Adapter input normalisation: R3's tokenizer keeps '?' / '!' attached to words ("pump?" != "pump"),
    # which turned questions ending in '?' into NO_RESULT. Reported to R3; stripped here.
    clean = re.sub(r"[?!\"'`]+", " ", question).strip()
    a = _STATE["mods"]["answer_question"](clean, model, _as_of(sim_now))
    status = a.status.value if hasattr(a.status, "value") else str(a.status)
    if status != "OK":
        managed_sops = []
        for hit in knowledge.search(clean, model=model, limit=5):
            meta = hit.metadata
            if meta.get("doc_type") != "SOP":
                continue
            eligible_doc, _ = sop_rule.best_eligible(meta["doc_id"], model, sim_now)
            if eligible_doc is None or eligible_doc.version != meta["version"]:
                continue
            managed_sops.append((hit, eligible_doc))
        if managed_sops:
            answer = "\n\n".join(
                f"[{doc.doc_id} v{doc.version} · {hit.metadata['section']}]\n{hit.page_content}"
                for hit, doc in managed_sops[:3]
            )
            citations = [
                {"doc_id": doc.doc_id, "version": doc.version, "section": hit.metadata["section"],
                 "approval_date": doc.approval_date, "title": doc.title}
                for hit, doc in managed_sops[:3]
            ]
            return {"status": "OK", "answer": answer, "citations": citations, "rag_version": "Managed-FAISS-Excerpt"}
    cites = []
    for c in a.citations:
        doc, _ = sop_rule.best_eligible(c.doc_id, model, sim_now)
        cites.append({"doc_id": c.doc_id, "version": doc.version if doc else None, "section": f"{c.section} (p.{c.page})",
                      "approval_date": doc.approval_date if doc else None, "title": doc.title if doc else c.doc_id})
    return {"status": status, "answer": a.answer, "citations": cites, "rag_version": a.rag_version}
