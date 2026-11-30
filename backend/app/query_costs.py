"""Persist estimated per-call model usage without retaining prompt content."""
from __future__ import annotations

from math import ceil
from typing import Any

from . import db
from .config import ENV


def _count(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        return None
    return value


def _provider_counts(usage_metadata: Any, response_metadata: Any) -> tuple[int | None, int | None]:
    usage = usage_metadata if isinstance(usage_metadata, dict) else {}
    response = response_metadata if isinstance(response_metadata, dict) else {}
    token_usage = response.get("token_usage")
    if not isinstance(token_usage, dict):
        token_usage = {}
    input_tokens = _count(usage.get("input_tokens"))
    if input_tokens is None:
        input_tokens = _count(token_usage.get("prompt_tokens"))
    output_tokens = _count(usage.get("output_tokens"))
    if output_tokens is None:
        output_tokens = _count(token_usage.get("completion_tokens"))
    return input_tokens, output_tokens


def _estimate_tokens(text: str) -> int:
    return ceil(len(text.encode("utf-8")) / 4) if text else 0


def record_query(
    model: str,
    prompt: str,
    completion: str,
    usage_metadata: Any = None,
    response_metadata: Any = None,
    latency_ms: float | None = None,
) -> dict[str, Any]:
    reported_input, reported_output = _provider_counts(usage_metadata, response_metadata)
    input_tokens = reported_input if reported_input is not None else _estimate_tokens(prompt)
    output_tokens = reported_output if reported_output is not None else _estimate_tokens(completion)
    if reported_input is not None and reported_output is not None:
        token_source = "provider"
    elif reported_input is not None or reported_output is not None:
        token_source = "mixed"
    else:
        token_source = "estimated_utf8_bytes_div_4"

    cost = (
        input_tokens * ENV.llm_input_cost_inr_per_1m_tokens
        + output_tokens * ENV.llm_output_cost_inr_per_1m_tokens
    ) / 1_000_000
    cost = round(cost, 8)
    created_at = db.utcnow()
    db.execute(
        """INSERT INTO llm_query_costs
           (created_at, model, input_tokens, output_tokens, estimated_cost_inr, token_source, latency_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (created_at, model, input_tokens, output_tokens, cost, token_source, latency_ms),
    )
    return {
        "created_at": created_at,
        "model": model,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "estimated_cost_inr": cost,
        "token_source": token_source,
        "latency_ms": latency_ms,
    }


def summary() -> dict[str, Any]:
    totals = db.query_one(
        """SELECT COUNT(*) AS query_count,
                  COALESCE(SUM(input_tokens), 0) AS input_tokens,
                  COALESCE(SUM(output_tokens), 0) AS output_tokens,
                  COALESCE(SUM(estimated_cost_inr), 0) AS estimated_cost_inr
           FROM llm_query_costs"""
    )
    count = int(totals["query_count"]) if totals else 0
    total_tokens = int(totals["input_tokens"] + totals["output_tokens"]) if totals else 0
    recent = db.query(
        """SELECT id, created_at, model, input_tokens, output_tokens, estimated_cost_inr,
                  token_source, latency_ms
           FROM llm_query_costs ORDER BY id DESC LIMIT 10"""
    )
    return {
        "llm_calls": count,
        "query_count": count,
        "input_tokens": int(totals["input_tokens"]) if totals else 0,
        "output_tokens": int(totals["output_tokens"]) if totals else 0,
        "tokens": total_tokens,
        "average_tokens_per_query": round(total_tokens / count, 1) if count else None,
        "estimated_cost_inr": round(float(totals["estimated_cost_inr"]), 8) if totals else 0.0,
        "cost_per_query_inr": round(float(totals["estimated_cost_inr"]) / count, 8) if count else None,
        "last_query_cost_inr": recent[0]["estimated_cost_inr"] if recent else None,
        "cost_per_workflow_inr": None,
        "input_rate_inr_per_1m_tokens": ENV.llm_input_cost_inr_per_1m_tokens,
        "output_rate_inr_per_1m_tokens": ENV.llm_output_cost_inr_per_1m_tokens,
        "recent_queries": recent,
        "note": (
            "Estimated model-equivalent cost, not an Ollama/LM Studio bill or energy measurement. "
            "Provider token usage is used when available; otherwise tokens are estimated as UTF-8 prompt/answer bytes ÷ 4. "
            "Cost records retain token counts, not prompt/answer text; separate audit traces follow their existing retention behavior. "
            "GPU seconds and per-workflow cost are not measured."
        ),
    }


def redacted_summary() -> dict[str, Any]:
    return {
        "llm_calls": None,
        "query_count": None,
        "input_tokens": None,
        "output_tokens": None,
        "tokens": None,
        "average_tokens_per_query": None,
        "estimated_cost_inr": None,
        "cost_per_query_inr": None,
        "last_query_cost_inr": None,
        "cost_per_workflow_inr": None,
        "input_rate_inr_per_1m_tokens": None,
        "output_rate_inr_per_1m_tokens": None,
        "recent_queries": [],
        "note": "Query cost and token data are restricted for this role.",
    }
