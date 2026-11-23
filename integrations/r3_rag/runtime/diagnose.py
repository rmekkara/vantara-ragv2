"""Diagnosis service: ``python -m runtime.diagnose --help``."""

import argparse
import csv
import logging
import sys
from datetime import datetime

from config import (
    DATA_DIR,
    FAILURE_MODE_QUERIES,
    MIN_DIAGNOSIS_CONFIDENCE,
    RAG_VERSION,
    RESTRICTED_NOTICE,
    SIGNAL_AFFINITY,
    SIGNAL_ALIASES,
)
from contracts import (
    AnomalyContextBaseModel,
    CitationBaseModel,
    DiagnosisRequestBaseModel,
    DiagnosisResponseBaseModel,
    ResponseStatusEnum,
    SafetyClassEnum,
    SopRefBaseModel,
)
from runtime.retrieve import SearchHit, get_index

LOGGER = logging.getLogger(__name__)
ACTION_MAX_CHARS = 600
ELECTRICAL_MODE = "ELECTRICAL_TRIP"
NO_SOP_ACTION = (
    "No current approved SOP for this model. Escalate to the Maintenance Manager; no procedural guidance given."
)


def rank_failure_modes(signals: list[str], counts: dict[str, int]) -> list[tuple[str, float]]:
    """Rank modes by signal affinity times how often the model failed that way.

    Returns:
        ``(mode, share)`` pairs, best first. Shares sum to 1.
    """
    names = {SIGNAL_ALIASES.get(name, name) for name in signals}
    weights = {
        mode: counts.get(mode, 0) * sum(SIGNAL_AFFINITY.get(name, {}).get(mode, 0.0) for name in names)
        for mode in counts
    }
    total = sum(weights.values())
    if total == 0:
        return []
    return sorted(((mode, weight / total) for mode, weight in weights.items() if weight > 0), key=lambda pair: -pair[1])


def load_parts(machine_model: str, failure_mode: str) -> list[str]:
    """List spare parts for a failure mode that fit the model (spare_parts_master)."""
    with (DATA_DIR / "spare_parts_master.csv").open(encoding="utf-8") as handle:
        return [
            row["part_number"]
            for row in csv.DictReader(handle)
            if failure_mode in row["related_failure_modes"].split(";")
            and (machine_model in row["compatible_models"].split(";") or row["compatible_models"] == "ALL")
        ]


def summarise_action(hits: list[SearchHit]) -> str:
    """Quote the eligible sections of the best SOP so the action stays grounded.

    Sections of the top hit's document are joined in document order. The
    title and the scope paragraph are skipped, since they add no step.
    """
    doc = hits[0].chunk.doc
    sections = sorted(
        (h.chunk for h in hits if h.chunk.doc is doc or h.chunk.doc.doc_id == doc.doc_id), key=lambda c: c.chunk_id
    )
    body = " ".join(c.get_body() for c in sections if not c.section.endswith("Scope"))
    quote = body if len(body) <= ACTION_MAX_CHARS else body[:ACTION_MAX_CHARS].rsplit(" ", 1)[0] + " ..."
    return f"Follow {doc.doc_id} v{doc.version}: {quote}"


def build_response(request: DiagnosisRequestBaseModel) -> DiagnosisResponseBaseModel:
    """Diagnose one machine from ML context and governed evidence."""
    index = get_index()
    as_of = request.as_of_time
    ranked = rank_failure_modes(
        request.anomaly_context.main_signals, index.failure_mode_counts(request.machine_model, as_of)
    )
    base = {"machine_id": request.machine_id, "machine_model": request.machine_model, "rag_version": RAG_VERSION}
    if not ranked:
        return DiagnosisResponseBaseModel(
            **base, status=ResponseStatusEnum.LOW_CONFIDENCE, explanation="No repair history matches the signals."
        )
    mode, confidence = ranked[0]
    confidence = round(confidence, 2)
    sops = index.search_sops(FAILURE_MODE_QUERIES[mode], request.machine_model, as_of, top_k=8)
    excluded = sorted(f"{name}: {reason.value}" for name, reason in sops.excluded.items())
    events = index.search_events(
        f"{mode} {' '.join(request.anomaly_context.main_signals)}", request.machine_model, as_of, top_k=3
    )
    manuals = index.search_manuals(FAILURE_MODE_QUERIES[mode], request.machine_model)
    citations = [
        CitationBaseModel(doc_id=h.chunk.doc.doc_id, section=h.chunk.section, page=h.chunk.page)
        for h in [*sops.hits[:1], *manuals, *events]
    ]
    explanation = (
        f"Signals {', '.join(request.anomaly_context.main_signals)} and {request.machine_model} repair history "
        f"point to {mode} ({confidence:.0%} of weighted history). Similar past repairs: "
        f"{', '.join(h.chunk.doc.doc_id for h in events) or 'none'}."
    )
    common = {
        **base,
        "failure_mode": mode,
        "confidence": confidence,
        "required_parts": load_parts(request.machine_model, mode),
        "eligible_sop_count": len(sops.hits),
        "excluded_sops": excluded,
    }
    if mode == ELECTRICAL_MODE:
        return DiagnosisResponseBaseModel(
            **common,
            explanation=explanation,
            recommended_action=RESTRICTED_NOTICE,
            citations=citations,
            safety_classification=SafetyClassEnum.HIGH_VOLTAGE,
            status=ResponseStatusEnum.ESCALATE_RESTRICTED,
        )
    if confidence < MIN_DIAGNOSIS_CONFIDENCE:
        return DiagnosisResponseBaseModel(
            **common,
            explanation=explanation,
            recommended_action="Low confidence. Maintenance Manager to review before any work order.",
            citations=citations,
            status=ResponseStatusEnum.LOW_CONFIDENCE,
        )
    if not sops.hits:
        return DiagnosisResponseBaseModel(
            **common,
            explanation=explanation,
            recommended_action=NO_SOP_ACTION,
            citations=citations,
            status=ResponseStatusEnum.NO_VALID_SOP,
        )
    top = sops.hits[0].chunk.doc
    action = summarise_action(sops.hits)
    if mode == "SERVO_DRIVE_OVERHEAT":
        action += f" {RESTRICTED_NOTICE}"
    return DiagnosisResponseBaseModel(
        **common,
        explanation=explanation,
        recommended_action=action,
        citations=citations,
        sop=SopRefBaseModel(
            doc_id=top.doc_id,
            version=top.version,
            status=top.approval_status.value,
            approval_date=str(top.approval_date),
        ),
        status=ResponseStatusEnum.OK,
    )


def diagnose(request: DiagnosisRequestBaseModel) -> DiagnosisResponseBaseModel:
    """Public entry point. Never raises: failures return ``status=ERROR``."""
    try:
        return build_response(request)
    except Exception as error:  # noqa: BLE001 - R4 needs a structured error, not a stack trace
        LOGGER.exception("Diagnosis failed for %s", request.machine_id)
        return DiagnosisResponseBaseModel(
            machine_id=request.machine_id,
            machine_model=request.machine_model,
            rag_version=RAG_VERSION,
            status=ResponseStatusEnum.ERROR,
            error=type(error).__name__,
        )


def main() -> None:
    """Command line wrapper that prints the response JSON."""
    parser = argparse.ArgumentParser(description="Diagnose a machine from ML signals.")
    parser.add_argument("--machine-id", required=True)
    parser.add_argument("--model", required=True, help='e.g. "Kestrel VM-850"')
    parser.add_argument("--signals", nargs="+", required=True)
    parser.add_argument("--risk", default="HIGH")
    parser.add_argument("--as-of", default="2026-10-15T17:00:00+05:30")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    request = DiagnosisRequestBaseModel(
        machine_id=args.machine_id,
        machine_model=args.model,
        anomaly_context=AnomalyContextBaseModel(risk=args.risk, main_signals=args.signals),
        as_of_time=datetime.fromisoformat(args.as_of),
    )
    sys.stdout.write(diagnose(request).model_dump_json(indent=2) + "\n")


if __name__ == "__main__":
    main()
