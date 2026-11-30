from __future__ import annotations

from types import SimpleNamespace

import pytest
from langchain_core.documents import Document

from app import db, llm_technician, query_costs


def test_langgraph_generation_uses_configured_ollama_model(monkeypatch, tmp_path):
    db.init(str(tmp_path / "llm-cost.db"))
    observed = {}

    class FakeChatOpenAI:
        def __init__(self, **kwargs):
            observed["config"] = kwargs

        def invoke(self, messages):
            observed["messages"] = messages
            return SimpleNamespace(content="Check the filter mat. (SOP-VMC-002 v2.0)")

    monkeypatch.setattr(llm_technician, "LLM_PROVIDER_LABEL", "Ollama")
    monkeypatch.setattr(llm_technician, "LLM_BASE_URL", "http://localhost:11434/v1")
    monkeypatch.setattr(llm_technician, "available_models", lambda: ["llama3.2:3b"])
    monkeypatch.setattr(llm_technician, "LLM_MODEL", "llama3.2:3b")
    monkeypatch.setattr(llm_technician, "ChatOpenAI", FakeChatOpenAI)
    result = llm_technician._generate({
        "question": "What should I inspect?",
        "machine_model": "Kestrel VM-850",
        "language": "en",
        "retrieved": [Document(
            page_content="Inspect the filter mat.",
            metadata={
                "doc_id": "SOP-VMC-002",
                "version": "2.0",
                "section": "Checks",
                "approval_date": "2026-03-01",
                "title": "VMC checks",
            },
        )],
    })

    assert result["answer"].startswith("Check the filter mat.")
    assert result["sources"][0]["doc_id"] == "SOP-VMC-002"
    assert observed["config"]["model"] == "llama3.2:3b"
    assert observed["config"]["base_url"] == "http://localhost:11434/v1"
    assert observed["config"]["api_key"] == llm_technician.LLM_API_KEY
    usage = query_costs.summary()
    assert usage["query_count"] == 1
    assert usage["recent_queries"][0]["model"] == "llama3.2:3b"
    assert usage["recent_queries"][0]["token_source"] == "estimated_utf8_bytes_div_4"


def test_langgraph_generation_rejects_unavailable_configured_model(monkeypatch):
    monkeypatch.setattr(llm_technician, "LLM_MODEL", "missing-model")
    monkeypatch.setattr(llm_technician, "LLM_PROVIDER_LABEL", "Ollama")
    monkeypatch.setattr(llm_technician, "available_models", lambda: ["available-model"])

    with pytest.raises(RuntimeError, match="unavailable"):
        llm_technician._resolve_model(llm_technician.available_models())


def test_langgraph_generation_requires_an_available_server(monkeypatch):
    monkeypatch.setattr(llm_technician, "LLM_PROVIDER_LABEL", "Ollama")
    monkeypatch.setattr(llm_technician, "LLM_BASE_URL", "http://localhost:11434/v1")
    monkeypatch.setattr(llm_technician, "available_models", lambda: [])

    with pytest.raises(RuntimeError, match="Ollama API unavailable"):
        llm_technician._generate({
            "question": "What should I inspect?",
            "machine_model": "Kestrel VM-850",
            "retrieved": [Document(
                page_content="Inspect the filter mat.",
                metadata={
                    "doc_id": "SOP-VMC-002",
                    "version": "2.0",
                    "section": "Checks",
                    "approval_date": "2026-03-01",
                    "title": "VMC checks",
                },
            )],
        })
