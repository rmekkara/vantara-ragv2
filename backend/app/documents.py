"""Document index used by the STUB RAG adapter and Technician Assistant.

STUB NOTE: R3 (Muhammed) owns OCR, ingestion, metadata, chunking and retrieval.
This index only extracts text from digital PDFs with pypdf, chunks by
numbered section, and marks scanned documents as NOT INDEXED (OCR pending).
Retrieved text is treated as untrusted content: injection-like lines are
stripped and documents can never change system policy.
"""
from __future__ import annotations

import csv
import re
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .config import ENV

INDEX_VERSION = "STUB-pdf-text-index-0.1"
PART_RE = re.compile(r"\bSP(?:-[A-Z0-9]+(?:\.[0-9]+)?){2,3}\b")
INJECTION_RE = re.compile(r"(ignore (all|any|previous|prior) instructions|disregard (the )?(system|above)|you are now|system prompt|act as)", re.I)
HV_RE = re.compile(r"(high voltage|\bHV\b|415 ?V|DC bus|drive cabinet|licensed electrician|electrical work permit|\bEWP\b|main panel|transformer|\bMCC\b)", re.I)
CONFINED_RE = re.compile(r"(confined space|confined-space|pit entry|enter (the )?pit|entry permit)", re.I)
STORED_ENERGY_RE = re.compile(r"([Aa]ccumulator at|\b\d{2,3} ?bar\b|[Ss]tored energy)")
STEP_ACTION_RE = re.compile(
    r"^(inform|stop|switch|apply|isolate|lock|bleed|block|lower|engage|try(?:-out)?|press|use|check|verify|inspect|"
    r"record|remove|replace|install|connect|disconnect|open|close|turn|set|wait|release|clean|drain|confirm|ensure|"
    r"measure|test|tighten|loosen)\b",
    re.I,
)


@dataclass
class Chunk:
    doc_id: str
    version: str
    section: str
    text: str
    restricted_hv: bool = False
    restricted_confined: bool = False
    stored_energy: bool = False
    parts: list[str] = field(default_factory=list)


@dataclass
class Document:
    doc_id: str
    title: str
    version: str
    status: str
    approval_date: str
    applicable_models: str
    doc_type: str
    file: str
    scanned: bool
    indexed: bool = False
    text: str = ""
    supersedes: str | None = None
    approved_by: str | None = None
    chunks: list[Chunk] = field(default_factory=list)

    def public(self) -> dict[str, Any]:
        return {k: getattr(self, k) for k in ("doc_id", "title", "version", "status", "approval_date", "applicable_models",
                                              "doc_type", "file", "scanned", "indexed", "supersedes", "approved_by")} | {"chunks": len(self.chunks)}


_LOCK = threading.Lock()
_DOCS: list[Document] | None = None


def _clean(text: str) -> tuple[str, int]:
    kept, dropped = [], 0
    for line in text.splitlines():
        if INJECTION_RE.search(line):
            dropped += 1
            continue
        kept.append(line)
    return "\n".join(kept), dropped


def _chunk(doc: Document) -> list[Chunk]:
    lines = doc.text.splitlines()
    sections: list[tuple[str, list[str]]] = [("header", [])]
    for ln in lines:
        m = re.match(r"^\s*(\d+)\.\s+(.+)$", ln)
        if m and len(m.group(2)) < 80 and not re.match(r"^\d", m.group(2)) \
                and not STEP_ACTION_RE.match(m.group(2).strip()) \
                and not re.search(r"[.!?;:]$", m.group(2).strip()):
            sections.append((f"{m.group(1)}. {m.group(2).strip()}", []))
        else:
            sections[-1][1].append(ln)
    out = []
    for name, body in sections:
        text = "\n".join(body).strip()
        if not text:
            continue
        full = f"{name}\n{text}"
        out.append(Chunk(doc.doc_id, doc.version, name, text,
                         restricted_hv=bool(re.search(r"HIGH VOLTAGE", full)) or ("Part B" in name and bool(HV_RE.search(full))),
                         restricted_confined=bool(CONFINED_RE.search(full)) and "CONFINED" in full.upper(),
                         stored_energy=bool(STORED_ENERGY_RE.search(full)),
                         parts=sorted(set(PART_RE.findall(full)))))
    return out


def _extract(path: Path) -> str:
    try:
        from pypdf import PdfReader
        r = PdfReader(str(path))
        return "\n".join((p.extract_text() or "") for p in r.pages).strip()
    except Exception:
        return ""


def load(force: bool = False) -> list[Document]:
    global _DOCS
    with _LOCK:
        if _DOCS is not None and not force:
            return _DOCS
        base = Path(ENV.documents_dir)
        docs: list[Document] = []
        reg = base / "document_register.csv"
        if reg.exists():
            with reg.open(encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    d = Document(doc_id=row["doc_id"], title=row["title"], version=row["version"] or "UNKNOWN",
                                 status=row["status"] or "UNREGISTERED", approval_date=row["approval_date"] or "",
                                 applicable_models=row["applicable_models"], doc_type=row["doc_type"], file=row["file"],
                                 scanned=row["scanned"] == "Y")
                    text = _extract(base / row["file"])
                    if text:
                        text, _ = _clean(text)
                        d.text, d.indexed = text, True
                        m = re.search(r"Supersedes\s*\n?\s*(v[\d.]+[^\n]*)", text)
                        d.supersedes = m.group(1).strip() if m else None
                        m = re.search(r"Approved by\s*\n?\s*([^\n]+)", text)
                        d.approved_by = m.group(1).strip() if m else None
                        d.chunks = _chunk(d)
                    docs.append(d)
        from . import db, knowledge

        for row in db.query(
            "SELECT * FROM knowledge_documents WHERE status='APPROVED' AND ingestion_status='INDEXED' "
            "AND extracted_text IS NOT NULL AND doc_type!='agent_configuration' ORDER BY doc_id, version"
        ):
            rag_type = knowledge.DOCUMENT_TYPES[row["doc_type"]]["rag_type"]
            if not rag_type:
                continue
            d = Document(
                doc_id=row["doc_id"], title=row["title"], version=row["version"], status="APPROVED",
                approval_date=row["approval_date"], applicable_models=row["applicable_models"],
                doc_type=rag_type, file=row["original_filename"], scanned=False, indexed=True,
                text=row["extracted_text"], approved_by=row["approved_by"],
            )
            d.chunks = _chunk(d)
            docs.append(d)
        _DOCS = docs
        return docs


def model_matches(doc: Document, model: str) -> bool:
    am = doc.applicable_models.upper()
    return am.startswith("ALL") or model.upper() in am


def by_id(doc_id: str) -> list[Document]:
    return [d for d in load() if d.doc_id == doc_id]


def search(query_terms: list[str], model: str | None = None, doc_types: tuple[str, ...] = ("SOP", "OEM_MANUAL")) -> list[tuple[float, Document, Chunk | None]]:
    """Keyword retrieval over titles + chunks. Returns (score, doc, best_chunk), model-filtered."""
    terms = [t.lower() for t in query_terms if t]
    out = []
    for d in load():
        if d.doc_type not in doc_types:
            continue
        if model and not model_matches(d, model):
            continue
        title_hits = sum(1 for t in terms if t in d.title.lower())
        best, best_s = None, 0.0
        for c in d.chunks:
            s = sum(c.text.lower().count(t) for t in terms)
            if s > best_s:
                best, best_s = c, float(s)
        score = title_hits * 3 + best_s
        if score > 0:
            out.append((score, d, best))
    return sorted(out, key=lambda x: -x[0])
