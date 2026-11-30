"""LangGraph + FAISS implementation for the Technician Assistant."""
from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any, TypedDict

import httpx
import pandas as pd

from langchain_core.documents import Document
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_community.vectorstores import FAISS
from langchain_huggingface import HuggingFaceEmbeddings
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph

from . import documents
from .config import ROOT
from .rules import sop as sop_rule

LMSTUDIO_BASE_URL = os.environ.get("LMSTUDIO_BASE_URL", "http://localhost:1234/v1").rstrip("/")
LMSTUDIO_API_KEY = os.environ.get("LMSTUDIO_API_KEY", "lm-studio")
LLM_MODEL = os.environ.get("LMSTUDIO_MODEL", "").strip()
EMBEDDING_MODEL = os.environ.get(
    "FAISS_EMBEDDING_MODEL",
    "sentence-transformers/all-MiniLM-L6-v2",
)
FAISS_DIR = Path(os.environ.get("FAISS_TECHNICIAN_DIR", str(ROOT / "backend" / "data" / "faiss_technician")))
if not FAISS_DIR.is_absolute():
    FAISS_DIR = ROOT / FAISS_DIR

_LOCK = threading.Lock()
_VECTORSTORE: FAISS | None = None


class TechnicianState(TypedDict, total=False):
    question: str
    machine_model: str
    sim_now: pd.Timestamp
    language: str
    retrieved: list[Document]
    answer: str
    sources: list[dict[str, Any]]


def enabled() -> bool:
    return os.environ.get("TECHNICIAN_LLM_ENABLED", "1") == "1"


def lmstudio_models() -> list[str]:
    try:
        response = httpx.get(f"{LMSTUDIO_BASE_URL}/models", timeout=2.0)
        response.raise_for_status()
        return [
            str(model["id"])
            for model in response.json().get("data", [])
            if isinstance(model, dict) and model.get("id")
        ]
    except Exception:
        return []


def status() -> dict[str, Any]:
    loaded_models = lmstudio_models()
    selected_model = LLM_MODEL or (loaded_models[0] if loaded_models else None)
    return {
        "enabled": enabled(),
        "engine": "LangGraph",
        "vector_store": "FAISS",
        "provider": "LM Studio",
        "api_base": LMSTUDIO_BASE_URL,
        "server_available": bool(loaded_models),
        "available_models": loaded_models,
        "llm_model": selected_model,
        "model_configured": bool(selected_model),
        "embedding_model": EMBEDDING_MODEL,
        "index_path": str(FAISS_DIR),
        "index_ready": (FAISS_DIR / "index.faiss").exists(),
    }


def embeddings() -> HuggingFaceEmbeddings:
    return HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL)


def build_index() -> int:
    """Build a FAISS index from current indexed SOP chunks."""
    docs: list[Document] = []
    for doc in documents.load():
        if doc.doc_type != "SOP" or not doc.indexed:
            continue
        for chunk in doc.chunks:
            if chunk.restricted_hv or chunk.restricted_confined:
                continue
            text = f"SOP: {doc.doc_id} v{doc.version}\nTitle: {doc.title}\nSection: {chunk.section}\n{chunk.text}"
            docs.append(Document(
                page_content=text,
                metadata={
                    "doc_id": doc.doc_id,
                    "version": doc.version,
                    "section": chunk.section,
                    "title": doc.title,
                    "approval_date": doc.approval_date,
                    "applicable_models": doc.applicable_models,
                },
            ))
    if not docs:
        raise RuntimeError("No indexed, non-restricted SOP chunks were available")
    store = FAISS.from_documents(docs, embeddings())
    FAISS_DIR.mkdir(parents=True, exist_ok=True)
    store.save_local(str(FAISS_DIR))
    global _VECTORSTORE
    _VECTORSTORE = store
    return len(docs)


def _load_vectorstore() -> FAISS:
    global _VECTORSTORE
    with _LOCK:
        if _VECTORSTORE is not None:
            return _VECTORSTORE
        if not (FAISS_DIR / "index.faiss").exists():
            build_index()
        else:
            _VECTORSTORE = FAISS.load_local(
                str(FAISS_DIR),
                embeddings(),
                allow_dangerous_deserialization=True,
            )
        return _VECTORSTORE


def _retrieve(state: TechnicianState) -> TechnicianState:
    store = _load_vectorstore()
    candidates = store.similarity_search(state["question"], k=8)
    eligible: list[Document] = []
    for candidate in candidates:
        metadata = candidate.metadata
        doc_id = metadata.get("doc_id")
        if not doc_id:
            continue
        doc, _ = sop_rule.best_eligible(doc_id, state["machine_model"], state["sim_now"])
        if doc is None:
            continue
        if metadata.get("version") != doc.version:
            continue
        eligible.append(candidate)
    return {"retrieved": eligible[:5]}


def _generate(state: TechnicianState) -> TechnicianState:
    if not state.get("retrieved"):
        return {"answer": "I could not find an eligible approved SOP passage for this machine model.", "sources": []}

    context = "\n\n".join(
        f"[Source {i + 1}: {d.metadata['doc_id']} v{d.metadata['version']} - {d.metadata['section']}]\n{d.page_content}"
        for i, d in enumerate(state["retrieved"])
    )
    language = "Hindi" if state.get("language") == "hi" else "English"
    system = (
        "You are a grounded industrial technician assistant. Answer only from the supplied SOP passages. "
        "Do not invent procedures, torque values, clearances, parts, or safety steps. "
        "Preserve safety warnings. If the passages do not support an answer, say that the SOP does not provide enough detail "
        f"and direct the technician to the supervisor. Respond in {language}. "
        "Cite sources by document ID and version."
    )
    user = f"Machine model: {state['machine_model']}\nQuestion: {state['question']}\n\nSOP context:\n{context}"
    loaded_models = lmstudio_models()
    model_id = LLM_MODEL or (loaded_models[0] if loaded_models else "")
    if not loaded_models:
        raise RuntimeError(f"LM Studio API unavailable at {LMSTUDIO_BASE_URL}")
    if LLM_MODEL and LLM_MODEL not in loaded_models:
        raise RuntimeError(f"Configured LM Studio model {LLM_MODEL!r} is not loaded; available models: {loaded_models}")
    model = ChatOpenAI(
        model=model_id,
        base_url=LMSTUDIO_BASE_URL,
        api_key=LMSTUDIO_API_KEY,
        temperature=0,
    )
    result = model.invoke([SystemMessage(content=system), HumanMessage(content=user)])

    sources: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for doc in state["retrieved"]:
        metadata = doc.metadata
        key = (str(metadata.get("doc_id")), str(metadata.get("version")))
        if key in seen:
            continue
        seen.add(key)
        sources.append({
            "doc_id": metadata.get("doc_id"),
            "version": metadata.get("version"),
            "section": metadata.get("section"),
            "approval_date": metadata.get("approval_date"),
            "title": metadata.get("title"),
        })
    return {"answer": str(result.content).strip(), "sources": sources}


def _graph():
    graph = StateGraph(TechnicianState)
    graph.add_node("retrieve", _retrieve)
    graph.add_node("generate", _generate)
    graph.add_edge(START, "retrieve")
    graph.add_edge("retrieve", "generate")
    graph.add_edge("generate", END)
    return graph.compile()


def answer(question: str, machine_model: str, sim_now: pd.Timestamp, language: str = "en") -> dict[str, Any]:
    if not enabled():
        raise RuntimeError("Technician LLM integration is disabled")
    if not lmstudio_models():
        raise RuntimeError(f"LM Studio API unavailable at {LMSTUDIO_BASE_URL}")
    state = _graph().invoke({
        "question": question,
        "machine_model": machine_model,
        "sim_now": sim_now,
        "language": language,
    })
    return {"answer": state["answer"], "sources": state["sources"]}
