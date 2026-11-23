"""Code-enforced eligibility filter. Runs before any text reaches the LLM."""

import re
from datetime import date, datetime

from config import MIN_OCR_CONFIDENCE, RESTRICTED_QUESTION_PATTERNS, SOP_VALIDITY_MONTHS
from contracts import (
    ApprovalStatusEnum,
    ChunkBaseModel,
    DocTypeEnum,
    EligibilityReasonEnum,
    SafetyClassEnum,
)

RESTRICTED_QUESTION = re.compile("|".join(RESTRICTED_QUESTION_PATTERNS), re.IGNORECASE)


def add_months(start: date, months: int) -> date:
    """Return ``start`` plus whole months, clamping the day (29 Feb to 28 Feb)."""
    month_index = start.month - 1 + months
    year, month = start.year + month_index // 12, month_index % 12 + 1
    day = start.day
    while True:
        try:
            return date(year, month, day)
        except ValueError:
            day -= 1


def check_sop_eligibility(chunk: ChunkBaseModel, machine_model: str, as_of: datetime) -> EligibilityReasonEnum:
    """Decide whether a SOP chunk may be used as procedural evidence.

    The first failing rule is returned so that the reason can be logged.
    A SOP must be valid for the machine model, registered, APPROVED, not
    superseded, approved at most 12 months before ``as_of``, readable by
    OCR and not restricted work. The model is checked first so that a
    document for another machine is never reported as a rejection.

    Args:
        chunk: The SOP chunk to check.
        machine_model: Model of the machine the question is about.
        as_of: Simulation time of the request.

    Returns:
        ``ELIGIBLE`` or the first reason the chunk is rejected.
    """
    doc = chunk.doc
    if doc.doc_type != DocTypeEnum.SOP:
        return EligibilityReasonEnum.NOT_PROCEDURAL
    if "ALL" not in doc.applicable_models and machine_model not in doc.applicable_models:
        return EligibilityReasonEnum.WRONG_MODEL
    if (
        doc.approval_status == ApprovalStatusEnum.UNREGISTERED
        or doc.approval_date is None
        and doc.approval_status == ApprovalStatusEnum.APPROVED
    ):
        return EligibilityReasonEnum.REGISTER_MISSING
    if doc.approval_status != ApprovalStatusEnum.APPROVED:
        return EligibilityReasonEnum.NOT_APPROVED
    if doc.superseded:
        return EligibilityReasonEnum.SUPERSEDED
    approved = doc.approval_date
    if approved is None or approved > as_of.date():
        return EligibilityReasonEnum.FUTURE_DATED
    if as_of.date() > add_months(approved, SOP_VALIDITY_MONTHS):
        return EligibilityReasonEnum.EXPIRED
    if doc.ocr_confidence is not None and doc.ocr_confidence < MIN_OCR_CONFIDENCE:
        return EligibilityReasonEnum.OCR_LOW_QUALITY
    if chunk.safety_class != SafetyClassEnum.STANDARD:
        return EligibilityReasonEnum.RESTRICTED
    return EligibilityReasonEnum.ELIGIBLE


def is_eligible_event(chunk: ChunkBaseModel, machine_model: str, as_of: datetime) -> bool:
    """Return True for a repair event on the same model that is not in the future."""
    return (
        chunk.doc.doc_type == DocTypeEnum.MAINTENANCE_EVENT
        and chunk.machine_model == machine_model
        and chunk.event_date is not None
        and chunk.event_date <= as_of
    )


def is_eligible_manual(chunk: ChunkBaseModel, machine_model: str) -> bool:
    """Return True for a standard-class OEM manual chunk of the same model.

    Manuals are reference evidence only. They are never procedural.
    """
    return (
        chunk.doc.doc_type == DocTypeEnum.OEM_MANUAL
        and machine_model in chunk.doc.applicable_models
        and chunk.safety_class == SafetyClassEnum.STANDARD
    )


def is_restricted_question(question: str) -> bool:
    """Return True when the question asks for high-voltage or confined-space work."""
    return RESTRICTED_QUESTION.search(question) is not None
