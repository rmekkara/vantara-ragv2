from dataclasses import replace

from app import db, query_costs


def test_query_costs_use_provider_counts_and_estimate_changed_prompts(monkeypatch, tmp_path):
    db.init(str(tmp_path / "query-costs.db"))
    monkeypatch.setattr(
        query_costs,
        "ENV",
        replace(query_costs.ENV, llm_input_cost_inr_per_1m_tokens=100, llm_output_cost_inr_per_1m_tokens=200),
    )

    reported = query_costs.record_query(
        model="local-model",
        prompt="short question",
        completion="brief answer",
        usage_metadata={"input_tokens": 5, "output_tokens": 10},
    )
    estimated_short = query_costs.record_query("local-model", "x" * 40, "y" * 20)
    estimated_long = query_costs.record_query("local-model", "x" * 400, "y" * 80)

    assert reported["token_source"] == "provider"
    assert reported["estimated_cost_inr"] == 0.0025
    assert estimated_long["input_tokens"] > estimated_short["input_tokens"]
    assert estimated_long["output_tokens"] > estimated_short["output_tokens"]
    assert estimated_long["estimated_cost_inr"] > estimated_short["estimated_cost_inr"]

    summary = query_costs.summary()
    assert summary["query_count"] == 3
    assert summary["recent_queries"][0]["estimated_cost_inr"] == estimated_long["estimated_cost_inr"]
    assert "prompt" not in summary["recent_queries"][0]


def test_redacted_cost_summary_contains_no_usage_data():
    summary = query_costs.redacted_summary()
    assert summary["query_count"] is None
    assert summary["recent_queries"] == []
