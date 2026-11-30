from __future__ import annotations

from types import SimpleNamespace

import pytest
from langchain_core.documents import Document

from app import llm_technician


def test_langgraph_generation_uses_loaded_lm_studio_model(monkeypatch):
    observed = {}

    class FakeChatOpenAI:
        def __init__(self, **kwargs):
            observed["config"] = kwargs

        def invoke(self, messages):
            observed["messages"] = messages
            return SimpleNamespace(content="Check the filter mat. (SOP-VMC-002 v2.0)")

    monkeypatch.setattr(llm_technician, "lmstudio_models", lambda: ["local/technician-model"])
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
    assert observed["config"]["model"] == "local/technician-model"
    assert observed["config"]["base_url"].endswith("/v1")


def test_langgraph_generation_rejects_unloaded_configured_model(monkeypatch):
    monkeypatch.setattr(llm_technician, "LLM_MODEL", "missing-model")
    monkeypatch.setattr(llm_technician, "lmstudio_models", lambda: ["loaded-model"])

    with pytest.raises(RuntimeError, match="not loaded"):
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
