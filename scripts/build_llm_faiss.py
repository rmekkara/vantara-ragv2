"""Build the persistent FAISS SOP index used by the LLM Technician Assistant."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from app import llm_technician


if __name__ == "__main__":
    print(f"Building FAISS index at {llm_technician.FAISS_DIR}")
    print(f"Embedding model: {llm_technician.EMBEDDING_MODEL}")
    print(f"{llm_technician.LLM_PROVIDER_LABEL} API: {llm_technician.LLM_BASE_URL}")
    count = llm_technician.build_index()
    print(f"Indexed {count} SOP chunks")
