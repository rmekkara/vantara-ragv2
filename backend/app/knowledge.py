"""Role-governed document repository and persistent FAISS retrieval index."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import os
import re
import shutil
import threading
import uuid
import zipfile
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from . import db, documents
from .config import ENV

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_PDF_PAGES = 500
MAX_EXTRACTED_CHARS = 5_000_000
CHUNK_SIZE = 1200
CHUNK_OVERLAP = 150
EMBEDDING_MODEL = os.environ.get("FAISS_EMBEDDING_MODEL", "sentence-transformers/all-MiniLM-L6-v2")
REPOSITORY_DIR = Path(ENV.knowledge_dir)
INDEX_DIR = REPOSITORY_DIR / "faiss"
_INDEX_LOCK = threading.RLock()
_VECTORSTORE: Any = None
_EMBEDDINGS: Any = None

DOCUMENT_TYPES: dict[str, dict[str, Any]] = {
    "maintenance_sop": {
        "label": "Maintenance SOP",
        "uploaders": ["Maintenance Manager"],
        "approver": "EHS Approver",
        "ingester": "IT/OT Admin",
        "extensions": [".pdf", ".docx", ".txt", ".csv", ".md"],
        "rag_type": "SOP",
    },
    "oem_manual": {
        "label": "OEM Manual",
        "uploaders": ["Maintenance Manager"],
        "approver": "Maintenance Manager",
        "ingester": "IT/OT Admin",
        "extensions": [".pdf", ".docx", ".txt", ".csv", ".md"],
        "rag_type": "OEM_MANUAL",
    },
    "repair_log": {
        "label": "Repair Log",
        "uploaders": ["Technician", "Maintenance Manager"],
        "approver": "Maintenance Manager",
        "ingester": "IT/OT Admin",
        "extensions": [".pdf", ".docx", ".txt", ".csv", ".md"],
        "rag_type": "WORK_ORDER_HISTORY",
    },
    "safety_loto_sop": {
        "label": "Safety / LOTO SOP",
        "uploaders": ["EHS Approver"],
        "approver": "EHS Approver",
        "ingester": "IT/OT Admin",
        "extensions": [".pdf", ".docx", ".txt", ".csv", ".md"],
        "rag_type": "SOP",
    },
    "equipment_technical_guide": {
        "label": "Equipment Technical Guide",
        "uploaders": ["Maintenance Manager"],
        "approver": "Maintenance Manager",
        "ingester": "IT/OT Admin",
        "extensions": [".pdf", ".docx", ".txt", ".csv", ".md"],
        "rag_type": "OEM_MANUAL",
    },
    "agent_configuration": {
        "label": "Agent Prompt / Retrieval Configuration",
        "uploaders": ["Agent Manager"],
        "approver": "Product Owner",
        "ingester": "Agent Manager",
        "extensions": [".json"],
        "rag_type": None,
    },
}

KNOWLEDGE_ROLES = (
    "Technician", "Maintenance Manager", "EHS Approver", "Product Owner", "Agent Manager", "IT/OT Admin",
)


class AgentConfiguration(BaseModel):
    model_config = ConfigDict(extra="forbid")

    retrieval_k: int = Field(default=5, ge=1, le=10)
    response_style: Literal["concise", "detailed", "step_by_step"] = "concise"
    prompt_addendum: Literal[
        "",
        "Prefer short headings.",
        "Use plain language for shop-floor technicians.",
        "Include a short summary before details.",
    ] = ""


class KnowledgeError(Exception):
    def __init__(self, detail: str, status_code: int = 422):
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code


def _row(document_id: str) -> dict[str, Any] | None:
    return db.query_one("SELECT * FROM knowledge_documents WHERE id=?", (document_id,))


def _safe_doc(row: dict[str, Any], role: str) -> dict[str, Any]:
    policy = DOCUMENT_TYPES[row["doc_type"]]
    return {
        "id": row["id"],
        "doc_id": row["doc_id"],
        "version": row["version"],
        "doc_type": row["doc_type"],
        "type_label": policy["label"],
        "title": row["title"],
        "original_filename": row["original_filename"],
        "size_bytes": row["size_bytes"],
        "applicable_models": row["applicable_models"],
        "approval_date": row["approval_date"],
        "plant": row["plant"],
        "uploaded_by": row["uploaded_by"],
        "uploader_role": row["uploader_role"],
        "required_approver": row["required_approver"],
        "required_ingester": row["required_ingester"],
        "status": row["status"],
        "approved_by": row["approved_by"],
        "approved_at": row["approved_at"],
        "decision_comment": row["decision_comment"],
        "chunk_count": row["chunk_count"],
        "ingestion_status": row["ingestion_status"],
        "ingested_by": row["ingested_by"],
        "ingested_at": row["ingested_at"],
        "ingestion_error": row["ingestion_error"],
        "created_at": row["created_at"],
        "can_decide": row["status"] == "PENDING_APPROVAL" and role == row["required_approver"],
        "can_ingest": row["status"] == "APPROVED" and role == row["required_ingester"] and row["ingestion_status"] != "INDEXED",
    }


def _visible(row: dict[str, Any], ident: dict[str, Any]) -> bool:
    role = ident["role"]
    if role in ("Technician", "Maintenance Manager") and row["plant"] and row["plant"] != ident.get("plant"):
        return False
    if role == "Product Owner":
        return row["doc_type"] == "agent_configuration"
    if role == "Technician":
        return row["doc_type"] == "repair_log" and row["uploaded_by"] == ident["user"]
    if role in ("Maintenance Manager", "EHS Approver"):
        return row["doc_type"] != "agent_configuration"
    return True


def list_documents(ident: dict[str, Any]) -> list[dict[str, Any]]:
    rows = db.query("SELECT * FROM knowledge_documents ORDER BY created_at DESC")
    return [_safe_doc(row, ident["role"]) for row in rows if _visible(row, ident)]


def overview(ident: dict[str, Any]) -> dict[str, Any]:
    role = ident["role"]
    rows = db.query("SELECT * FROM knowledge_documents ORDER BY created_at DESC")
    visible = [_safe_doc(row, role) for row in rows if _visible(row, ident)]
    counts = db.query_one(
        "SELECT COUNT(*) AS documents, COALESCE(SUM(chunk_count), 0) AS chunks "
        "FROM knowledge_documents WHERE status='APPROVED' AND ingestion_status='INDEXED' "
        "AND doc_type!='agent_configuration'"
    ) or {"documents": 0, "chunks": 0}
    tesseract_available = shutil.which("tesseract") is not None
    ocr_packages_available = all(importlib.util.find_spec(name) is not None for name in ("pymupdf", "pytesseract", "PIL"))
    return {
        "documents": visible,
        "document_types": [
            {"id": key, **{k: v for k, v in value.items() if k != "rag_type"},
             "can_upload": role in value["uploaders"]}
            for key, value in DOCUMENT_TYPES.items()
        ],
        "pipeline": {
            "vector_store": "FAISS",
            "index_ready": (INDEX_DIR / "index.faiss").exists(),
            "indexed_documents": counts["documents"],
            "indexed_chunks": counts["chunks"],
            "ocr_ready": tesseract_available and ocr_packages_available,
            "ocr_detail": "Ready" if tesseract_available and ocr_packages_available else
                "Install pymupdf, pytesseract, Pillow and the Tesseract OCR executable to ingest scanned PDFs.",
        },
        "can_test_retrieval": role == "Agent Manager",
    }


def _extract_text(payload: bytes, extension: str, *, is_configuration: bool) -> str:
    if extension == ".pdf":
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(payload), strict=True)
            if len(reader.pages) > MAX_PDF_PAGES:
                raise KnowledgeError(f"PDF exceeds the {MAX_PDF_PAGES}-page ingestion limit.")
            texts: list[str] = []
            low_text_pages: list[int] = []
            for page_no, page in enumerate(reader.pages):
                text = page.extract_text() or ""
                texts.append(text)
                if len(text.split()) < 20:
                    low_text_pages.append(page_no)
            if low_text_pages:
                try:
                    import pymupdf
                    import pytesseract
                    from PIL import Image
                except ImportError as exc:
                    raise KnowledgeError(
                        "This PDF needs OCR, but OCR packages are unavailable. Install pymupdf, pytesseract, and Pillow."
                    ) from exc
                if shutil.which("tesseract") is None:
                    raise KnowledgeError(
                        "This PDF needs OCR, but the Tesseract executable is unavailable. Install Tesseract OCR and retry.",
                        503,
                    )
                pdf = pymupdf.open(stream=payload, filetype="pdf")
                for page_no in low_text_pages:
                    page = pdf[page_no]
                    image = Image.open(io.BytesIO(page.get_pixmap(dpi=300).tobytes("png")))
                    data = pytesseract.image_to_data(image, output_type=pytesseract.Output.DICT)
                    scores = [
                        float(conf) for conf, word in zip(data["conf"], data["text"], strict=True)
                        if word.strip() and float(conf) >= 0
                    ]
                    confidence = sum(scores) / len(scores) if scores else 0.0
                    if confidence < 85:
                        raise KnowledgeError(
                            f"OCR confidence for PDF page {page_no + 1} was {confidence:.1f}%; "
                            "review the scan quality and retry."
                        )
                    texts[page_no] = pytesseract.image_to_string(image)
                pdf.close()
            text = "\n\n".join(texts).strip()
        except KnowledgeError:
            raise
        except Exception as exc:
            raise KnowledgeError(f"Could not extract PDF text: {type(exc).__name__}: {exc}") from exc
    elif extension == ".docx":
        text = _extract_docx(payload)
    else:
        try:
            text = payload.decode("utf-8-sig").strip()
        except UnicodeDecodeError as exc:
            raise KnowledgeError("Text documents must use UTF-8 encoding.") from exc

    if not text:
        raise KnowledgeError("The uploaded document contains no extractable text.")
    if len(text) > MAX_EXTRACTED_CHARS:
        raise KnowledgeError(f"Extracted text exceeds the {MAX_EXTRACTED_CHARS:,}-character ingestion limit.")
    if is_configuration:
        try:
            config = AgentConfiguration.model_validate_json(text)
        except ValidationError as exc:
            raise KnowledgeError(f"Invalid agent configuration: {exc.errors()[0]['msg']}") from exc
        return config.model_dump_json()
    cleaned, _ = documents._clean(text)
    return cleaned.strip()


def _extract_docx(payload: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            infos = archive.infolist()
            if len(infos) > 1000 or sum(info.file_size for info in infos) > 100 * 1024 * 1024:
                raise KnowledgeError("DOCX contents exceed the safe extraction limit.")
            content = archive.read("word/document.xml")
        from xml.etree import ElementTree

        root = ElementTree.fromstring(content)
        paragraphs = []
        for paragraph in root.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p"):
            words = [
                node.text or ""
                for node in paragraph.iter("{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t")
            ]
            line = "".join(words).strip()
            if line:
                paragraphs.append(line)
        return "\n".join(paragraphs)
    except KnowledgeError:
        raise
    except (KeyError, zipfile.BadZipFile, ValueError) as exc:
        raise KnowledgeError(f"Could not extract DOCX text: {exc}") from exc


def _chunks(text: str) -> list[str]:
    compact = re.sub(r"\n{3,}", "\n\n", text).strip()
    chunks = []
    start = 0
    while start < len(compact):
        end = min(start + CHUNK_SIZE, len(compact))
        if end < len(compact):
            boundary = compact.rfind("\n", start + CHUNK_SIZE // 2, end)
            if boundary > start:
                end = boundary
        part = compact[start:end].strip()
        if part:
            chunks.append(part)
        if end >= len(compact):
            break
        start = max(start + 1, end - CHUNK_OVERLAP)
    return chunks


def _embedding_function() -> Any:
    global _EMBEDDINGS
    with _INDEX_LOCK:
        if _EMBEDDINGS is None:
            try:
                from langchain_huggingface import HuggingFaceEmbeddings
            except ImportError as exc:
                raise KnowledgeError("The FAISS embedding dependencies are not installed.", 503) from exc
            _EMBEDDINGS = HuggingFaceEmbeddings(model_name=EMBEDDING_MODEL)
        return _EMBEDDINGS


def _approved_vector_documents() -> list[Any]:
    from langchain_core.documents import Document as LCDocument

    rows = db.query(
        "SELECT * FROM knowledge_documents WHERE status='APPROVED' "
        "AND ingestion_status IN ('INDEXED','PROCESSING') AND doc_type!='agent_configuration' "
        "AND extracted_text IS NOT NULL ORDER BY doc_id, version"
    )
    out = []
    for row in rows:
        policy = DOCUMENT_TYPES[row["doc_type"]]
        for index, chunk in enumerate(_chunks(row["extracted_text"])):
            if policy["rag_type"] == "SOP" and (
                documents.HV_RE.search(chunk) or documents.CONFINED_RE.search(chunk)
            ):
                continue
            out.append(LCDocument(
                page_content=f"{policy['label']}: {row['title']}\nDocument: {row['doc_id']} v{row['version']}\n{chunk}",
                metadata={
                    "doc_id": row["doc_id"],
                    "version": row["version"],
                    "title": row["title"],
                    "section": f"Chunk {index + 1}",
                    "doc_type": policy["rag_type"],
                    "applicable_models": row["applicable_models"],
                    "approval_date": row["approval_date"],
                    "knowledge_id": row["id"],
                },
            ))
    return out


def _rebuild_index() -> int:
    from langchain_community.vectorstores import FAISS

    with _INDEX_LOCK:
        vector_docs = _approved_vector_documents()
        if not vector_docs:
            raise KnowledgeError("There are no approved and extracted documents to index.")
        store = FAISS.from_documents(vector_docs, _embedding_function())
        REPOSITORY_DIR.mkdir(parents=True, exist_ok=True)
        temporary_dir = REPOSITORY_DIR / f".faiss-{uuid.uuid4().hex}"
        backup_dir = REPOSITORY_DIR / f".faiss-backup-{uuid.uuid4().hex}"
        try:
            store.save_local(str(temporary_dir))
            if INDEX_DIR.exists():
                os.replace(INDEX_DIR, backup_dir)
            try:
                os.replace(temporary_dir, INDEX_DIR)
            except Exception:
                if backup_dir.exists():
                    os.replace(backup_dir, INDEX_DIR)
                raise
        finally:
            if temporary_dir.exists():
                shutil.rmtree(temporary_dir)
        global _VECTORSTORE
        _VECTORSTORE = store
        if backup_dir.exists():
            shutil.rmtree(backup_dir)
        return len(vector_docs)


def ingest_document(document_id: str, ident: dict[str, Any]) -> dict[str, Any]:
    with db.tx() as connection:
        found = connection.execute("SELECT * FROM knowledge_documents WHERE id=?", (document_id,)).fetchone()
        if found is None:
            raise KnowledgeError("Document not found.", 404)
        row = dict(found)
        if row["status"] != "APPROVED":
            raise KnowledgeError("Only approved documents may be ingested.", 409)
        if row["required_ingester"] != ident["role"]:
            raise KnowledgeError(f"Only {row['required_ingester']} may manage ingestion.", 403)
        if row["ingestion_status"] not in ("NOT_INGESTED", "FAILED"):
            raise KnowledgeError("This document is already indexed or ingestion is in progress.", 409)
        now = db.utcnow()
        claimed = connection.execute(
            "UPDATE knowledge_documents SET ingestion_status='PROCESSING', ingestion_error=NULL, updated_at=? "
            "WHERE id=? AND status='APPROVED' AND ingestion_status IN ('NOT_INGESTED','FAILED')",
            (now, document_id),
        )
        if claimed.rowcount != 1:
            raise KnowledgeError("This document is already indexed or ingestion is in progress.", 409)
    try:
        storage_path = Path(row["storage_path"])
        payload = storage_path.read_bytes()
        if hashlib.sha256(payload).hexdigest() != row["sha256"]:
            raise KnowledgeError("Stored file integrity check failed; the document was not ingested.", 409)
        text = _extract_text(payload, row["file_ext"], is_configuration=row["doc_type"] == "agent_configuration")
        config_json = None
        chunk_count = 0
        if row["doc_type"] == "agent_configuration":
            config_json = AgentConfiguration.model_validate_json(text).model_dump_json()
            ingestion_status = "INDEXED"
        else:
            chunk_count = len(_chunks(text))
            db.execute(
                "UPDATE knowledge_documents SET extracted_text=?, chunk_count=?, updated_at=? WHERE id=?",
                (text, chunk_count, db.utcnow(), document_id),
            )
            _rebuild_index()
            ingestion_status = "INDEXED"
        db.execute(
            "UPDATE knowledge_documents SET extracted_text=?, config_json=?, chunk_count=?, "
            "ingestion_status=?, ingested_by=?, ingested_at=?, ingestion_error=NULL, updated_at=? WHERE id=?",
            (text, config_json, chunk_count, ingestion_status, ident["user"], db.utcnow(), db.utcnow(), document_id),
        )
        from . import documents as document_index
        document_index.load(force=True)
        return _safe_doc(_row(document_id) or row, ident["role"])
    except Exception as exc:
        db.execute(
            "UPDATE knowledge_documents SET ingestion_status='FAILED', ingestion_error=?, updated_at=? WHERE id=?",
            (str(exc)[:800], db.utcnow(), document_id),
        )
        if isinstance(exc, KnowledgeError):
            raise
        raise KnowledgeError(f"Document ingestion failed: {type(exc).__name__}: {exc}", 503) from exc


def active_configuration() -> dict[str, Any]:
    row = db.query_one(
        "SELECT config_json FROM knowledge_documents WHERE doc_type='agent_configuration' "
        "AND status='APPROVED' AND ingestion_status='INDEXED' AND config_json IS NOT NULL "
        "ORDER BY approved_at DESC, ingested_at DESC LIMIT 1"
    )
    return AgentConfiguration.model_validate_json(row["config_json"]).model_dump() if row else AgentConfiguration().model_dump()


def search(query: str, *, model: str | None = None, limit: int = 5) -> list[Any]:
    global _VECTORSTORE
    if not query.strip() or limit < 1:
        return []
    from langchain_community.vectorstores import FAISS

    with _INDEX_LOCK:
        if _VECTORSTORE is None:
            if not (INDEX_DIR / "index.faiss").exists():
                return []
            _VECTORSTORE = FAISS.load_local(
                str(INDEX_DIR), _embedding_function(), allow_dangerous_deserialization=True,
            )
        store = _VECTORSTORE
    withdrawn = set(db.setting("sop_withdrawn") or [])
    active = {
        (row["doc_id"], row["version"])
        for row in db.query(
            "SELECT doc_id, version, doc_type FROM knowledge_documents "
            "WHERE status='APPROVED' AND ingestion_status='INDEXED' AND doc_type!='agent_configuration'"
        )
        if DOCUMENT_TYPES[row["doc_type"]]["rag_type"] != "SOP"
        or f"{row['doc_id']}@{row['version']}" not in withdrawn
    }
    results = []
    for doc, _ in store.similarity_search_with_score(query, k=max(limit * 4, limit)):
        if (doc.metadata.get("doc_id"), doc.metadata.get("version")) not in active:
            continue
        if model and not documents.model_matches(
            documents.Document(
                doc_id=str(doc.metadata.get("doc_id", "")), title=str(doc.metadata.get("title", "")),
                version=str(doc.metadata.get("version", "")), status="APPROVED", approval_date="",
                applicable_models=str(doc.metadata.get("applicable_models", "ALL")),
                doc_type=str(doc.metadata.get("doc_type", "")), file="", scanned=False,
            ),
            model,
        ):
            continue
        results.append(doc)
        if len(results) >= limit:
            break
    return results


def validate_retrieval(query: str, model: str | None = None, limit: int = 5) -> list[dict[str, Any]]:
    return [
        {
            "doc_id": item.metadata["doc_id"],
            "version": item.metadata["version"],
            "title": item.metadata["title"],
            "doc_type": item.metadata["doc_type"],
            "section": item.metadata["section"],
            "snippet": item.page_content[:360],
        }
        for item in search(query, model=model, limit=limit)
    ]
