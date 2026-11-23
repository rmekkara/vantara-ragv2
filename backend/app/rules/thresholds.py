"""Deterministic threshold rules: diagnosis confidence routing and the
purchase-requisition approval limit. No LLM involvement."""
from __future__ import annotations

from typing import Any

PR_APPROVAL_LIMIT_INR = 200_000  # policy constant (brief + SOP-GEN-004); not UI-tunable


def confidence_route(confidence: float | None, settings: dict[str, Any]) -> str:
    """>= continue -> CONTINUE; >= review -> REVIEW (Maintenance Manager); else HUMAN_DIAGNOSIS."""
    if confidence is None:
        return "HUMAN_DIAGNOSIS"
    if confidence >= float(settings["confidence_continue"]):
        return "CONTINUE"
    if confidence >= float(settings["confidence_review"]):
        return "REVIEW"
    return "HUMAN_DIAGNOSIS"


def pr_amount(unit_price_inr: int, qty: int, express: bool = False, express_surcharge_pct: float = 0.0) -> int:
    """Mirrors the Procurement API arithmetic exactly (int truncation)."""
    val = int(unit_price_inr) * int(qty)
    if express:
        val = int(val * (1 + float(express_surcharge_pct) / 100))
    return val


def pr_requires_approval(amount_inr: int) -> bool:
    return int(amount_inr) > PR_APPROVAL_LIMIT_INR
