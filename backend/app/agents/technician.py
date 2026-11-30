"""Technician Assistant (read-only, no enterprise action).

Answers only from eligible current approved SOP content for the machine's
model, in short simple language, always with the source. Refuses and
escalates high-voltage / confined-space procedural requests.
"""
from __future__ import annotations

import re
import uuid
from typing import Any

from .. import approvals, db, documents, trace
from ..adapters.enterprise import admin, historian
from ..rules import safety as safety_rule
from ..rules import sop as sop_rule

NO_SOP_MSG = "I cannot provide a procedure because no valid approved SOP is available. Please contact the supervisor/EHS."
REFUSE_MSG = {
    "HIGH_VOLTAGE": "I cannot give steps for high-voltage work (drive cabinet, 415 V, DC bus, panels). Only a licensed electrician with an Electrical Work Permit may do this (SOP-GEN-003). I have escalated this to EHS.",
    "CONFINED_SPACE": "I cannot give steps for confined-space entry (e.g. the central coolant pit). Only the trained entry team under an EHS permit may do this (SOP-GEN-002). I have escalated this to EHS.",
}
STOP = {"the", "a", "an", "how", "do", "i", "to", "what", "is", "of", "for", "on", "in", "and", "my", "this", "machine", "please", "step", "steps", "procedure", "should", "can", "you", "me", "with"}


def ask(machine_id: str, question: str, simple: bool = True, language: str = "en", user: str = "technician") -> dict[str, Any]:
    sid = f"TA-{uuid.uuid4().hex[:8].upper()}"
    m = historian.get_machine(machine_id)
    if m is None:
        return {"session_id": sid, "answer_type": "ERROR", "answer": f"Unknown machine {machine_id}", "sources": []}
    model = m["model"]
    now = admin.sim_now()
    base = dict(component="TechnicianAssistant", workflow_id=sid, trace_id=sid, machine_id=machine_id, sim_ts=now.isoformat(), actor=user)
    notes: list[str] = []

    restricted = safety_rule.classify_question(question)
    if restricted:
        approvals.request(workflow_id=sid, trace_id=sid, machine_id=machine_id, gate="EHS_ESCALATION",
                          reason=f"Technician asked for {restricted.replace('_', ' ').lower()} procedure on {machine_id}: '{question[:160]}'",
                          impact="Request refused; permit-holder team must handle", sim_ts=now.isoformat())
        trace.record(**base, event="restricted_request_refused", decision="REFUSE_EHS_ESCALATION", status="BLOCKED",
                     input_summary=question, output_summary=restricted)
        return {"session_id": sid, "answer_type": "REFUSED", "restriction": restricted, "answer": REFUSE_MSG[restricted], "sources": [], "notes": notes}

    if machine_id.startswith("P2") and _p2_offline() and not db.setting("edge_cached_sop"):
        trace.record(**base, event="assistant_unavailable_offline", status="DEGRADED", input_summary=question)
        return {"session_id": sid, "answer_type": "UNAVAILABLE", "answer": "Plant 2 is in edge mode and cached SOP knowledge is disabled. Please contact the supervisor.",
                "sources": [], "notes": notes}

    from .. import curveball
    from ..adapters import r3_rag
    if r3_rag.enabled() and curveball.enabled():
        return _ask_r3(sid, machine_id, model, question, now, base, notes, language)

    terms = [w for w in re.findall(r"[a-z0-9\-]+", question.lower()) if w not in STOP and len(w) > 2]
    hits = [h for h in documents.search(terms, model=model, doc_types=("SOP",)) if not h[1].doc_id.startswith("SOP-GEN-00") or "loto" in terms or "lock" in question.lower()]
    if not hits:
        trace.record(**base, event="assistant_no_supported_answer", decision="NO_RESULT", input_summary=question)
        return {"session_id": sid, "answer_type": "NO_ANSWER", "answer": "I could not find this in an approved SOP for " + model + ". Please ask your supervisor.",
                "sources": [], "notes": notes}
    doc_id = hits[0][1].doc_id
    doc, checks = sop_rule.best_eligible(doc_id, model, now)
    if doc is None:
        trace.record(**base, event="assistant_no_valid_sop", decision="NO_VALID_SOP", status="BLOCKED", input_summary=question,
                     output_summary=[{"doc": f"{c['doc_id']} v{c['version']}", "failed": [x['check'] for x in c['checks'] if not x['pass']]} for c in checks])
        approvals.request(workflow_id=sid, trace_id=sid, machine_id=machine_id, gate="NO_VALID_SOP_ESCALATION",
                          reason=f"Technician asked '{question[:120]}' but {doc_id} has no eligible version", impact="No procedure given", sim_ts=now.isoformat())
        return {"session_id": sid, "answer_type": "NO_VALID_SOP", "answer": NO_SOP_MSG, "sources": [], "eligibility": checks, "notes": notes}

    steps = safety_rule.procedure_steps(doc)
    if simple:
        steps = [_simplify(s) for s in steps]  # never truncate a safety procedure
    blocked = [c.section for c in doc.chunks if c.restricted_hv or c.restricted_confined]
    if blocked:
        notes.append("Some sections of this SOP are restricted (" + "; ".join(blocked) + ") and are not shown.")
    loto = None
    if "SOP-GEN-001" in doc.text:
        ldoc, _ = sop_rule.best_eligible("SOP-GEN-001", model, now)
        loto = f"First apply LOTO per {ldoc.doc_id} v{ldoc.version}." if ldoc else "LOTO SOP not eligible - stop and contact supervisor."
    section = next((c.section for c in doc.chunks if re.search(r"(procedure|part a)", c.section, re.I)), None)
    trace.record(**base, event="assistant_answered", decision="ANSWERED", sop_version=f"{doc.doc_id} v{doc.version}", input_summary=question,
                 output_summary={"steps": len(steps)})
    return {"session_id": sid, "answer_type": "ANSWER", "answer": loto, "steps": steps,
            "sources": [{"doc_id": doc.doc_id, "version": doc.version, "section": section, "approval_date": doc.approval_date, "title": doc.title}],
            "notes": notes, "is_stub": True, "retrieval_version": documents.INDEX_VERSION}


def _ask_r3(sid: str, machine_id: str, model: str, question: str, now, base: dict[str, Any], notes: list[str],
            language: str = "en") -> dict[str, Any]:
    """R3 owns retrieval; R4 still applied its own restricted-work check above, and audits/escalates here."""
    from ..adapters import r3_rag
    r = r3_rag.answer(question, model, now, language)
    st = r["status"]
    if st == "ESCALATE_RESTRICTED":
        approvals.request(workflow_id=sid, trace_id=sid, machine_id=machine_id, gate="EHS_ESCALATION",
                          reason=f"Technician asked for restricted work on {machine_id}: '{question[:160]}' (R3 refusal)",
                          impact="Request refused; permit-holder team must handle", sim_ts=now.isoformat())
        trace.record(**base, event="restricted_request_refused", decision="REFUSE_EHS_ESCALATION", status="BLOCKED", input_summary=question,
                     prompt_version=r["rag_version"], output_summary="R3 ESCALATE_RESTRICTED")
        return {"session_id": sid, "answer_type": "REFUSED", "restriction": "RESTRICTED", "answer": r["answer"], "sources": [], "notes": notes,
                "retrieval_version": r["rag_version"]}
    if st == "NO_VALID_SOP":
        approvals.request(workflow_id=sid, trace_id=sid, machine_id=machine_id, gate="NO_VALID_SOP_ESCALATION",
                          reason=f"Technician asked '{question[:120]}' but no eligible SOP exists ({r['answer']})", impact="No procedure given", sim_ts=now.isoformat())
        trace.record(**base, event="assistant_no_valid_sop", decision="NO_VALID_SOP", status="BLOCKED", input_summary=question, prompt_version=r["rag_version"],
                     output_summary=r["answer"])
        return {"session_id": sid, "answer_type": "NO_VALID_SOP", "answer": NO_SOP_MSG, "detail": r["answer"], "sources": [], "notes": notes,
                "retrieval_version": r["rag_version"]}
    if st != "OK":
        if language != "en":
            notes.append("The local language model was unavailable; the R3 fallback answer is in English.")
        trace.record(**base, event="assistant_no_supported_answer", decision=st, input_summary=question, prompt_version=r["rag_version"])
        return {"session_id": sid, "answer_type": "NO_ANSWER", "answer": f"I could not find this in an approved SOP for {model}. Please ask your supervisor.",
                "sources": [], "notes": notes, "retrieval_version": r["rag_version"]}
    if language != "en" and not r["rag_version"].startswith("LangGraph-FAISS-"):
        notes.append("The local language model was unavailable; the R3 fallback answer is in English.")
    src = r["citations"]
    loto = None
    if src and any("SOP-GEN-001" in d.text for d in documents.by_id(src[0]["doc_id"]) if d.version == src[0]["version"]):
        ldoc, _ = sop_rule.best_eligible("SOP-GEN-001", model, now)
        loto = f"First apply LOTO per {ldoc.doc_id} v{ldoc.version}." if ldoc else "LOTO SOP not eligible - stop and contact supervisor."
    trace.record(**base, event="assistant_answered", decision="ANSWERED", sop_version=", ".join(f"{c['doc_id']} v{c['version']}" for c in src),
                 prompt_version=r["rag_version"], input_summary=question)
    return {"session_id": sid, "answer_type": "ANSWER", "answer": loto, "quote": r["answer"], "steps": [], "sources": src, "notes": notes,
            "is_stub": False, "retrieval_version": r["rag_version"]}


def _simplify(step: str) -> str:
    s = re.sub(r"\s+", " ", step).strip()
    return s[0].upper() + s[1:] if s else s


def _p2_offline() -> bool:
    try:
        return bool(admin.health().get("plant2_cloud_offline"))
    except Exception:
        return False
