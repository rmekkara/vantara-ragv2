"""Role-governed knowledge document upload, approval and ingestion endpoints."""
from __future__ import annotations

import hashlib
import re
import sqlite3
import uuid
from datetime import date
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .. import db, documents, knowledge, trace
from .deps import require_roles

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])
_VERSION_RE = re.compile(r"^\d+(?:\.\d+){0,5}$")
_DOC_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$")


class DecisionIn(BaseModel):
    decision: str = Field(pattern="^(APPROVED|REJECTED)$")
    comment: str = Field(default="", max_length=500)


class RetrievalTestIn(BaseModel):
    query: str = Field(min_length=2, max_length=500)
    model: str | None = Field(default=None, max_length=120)
    limit: int = Field(default=5, ge=1, le=10)


@router.get("")
def overview(ident: dict = Depends(require_roles(*knowledge.KNOWLEDGE_ROLES))) -> dict[str, Any]:
    return knowledge.overview(ident)


@router.post("/documents", status_code=201)
async def upload_document(
    file: UploadFile = File(...),
    doc_type: str = Form(...),
    doc_id: str = Form(...),
    version: str = Form(...),
    title: str = Form(...),
    applicable_models: str = Form("ALL"),
    approval_date: date = Form(...),
    ident: dict = Depends(require_roles(*knowledge.KNOWLEDGE_ROLES)),
) -> dict[str, Any]:
    policy = knowledge.DOCUMENT_TYPES.get(doc_type)
    if policy is None:
        raise HTTPException(422, "Unknown document type.")
    if ident["role"] not in policy["uploaders"]:
        raise HTTPException(403, f"Only {', '.join(policy['uploaders'])} may upload this document type.")
    if not _DOC_ID_RE.fullmatch(doc_id):
        raise HTTPException(422, "Document ID must be 2–64 letters, numbers, dots, underscores or hyphens.")
    if not _VERSION_RE.fullmatch(version):
        raise HTTPException(422, "Version must be numeric, for example 1.0 or 2.1.3.")
    if not title.strip() or len(title) > 200:
        raise HTTPException(422, "Title must contain 1–200 characters.")
    if not applicable_models.strip() or len(applicable_models) > 300:
        raise HTTPException(422, "Applicable models must contain 1–300 characters.")
    if approval_date > date.today():
        raise HTTPException(422, "Approval date cannot be in the future.")

    original_filename = Path(file.filename or "").name
    extension = Path(original_filename).suffix.lower()
    if extension not in policy["extensions"]:
        raise HTTPException(415, f"{policy['label']} supports: {', '.join(policy['extensions'])}.")
    payload = await file.read(knowledge.MAX_UPLOAD_BYTES + 1)
    if not payload:
        raise HTTPException(422, "The uploaded file is empty.")
    if len(payload) > knowledge.MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"Files must be {knowledge.MAX_UPLOAD_BYTES // (1024 * 1024)} MB or smaller.")
    if extension == ".pdf" and not payload.startswith(b"%PDF-"):
        raise HTTPException(415, "The uploaded file is not a valid PDF.")
    if extension == ".docx":
        try:
            import zipfile
            from io import BytesIO

            with zipfile.ZipFile(BytesIO(payload)) as archive:
                if "word/document.xml" not in archive.namelist():
                    raise HTTPException(415, "The uploaded DOCX has no Word document content.")
        except zipfile.BadZipFile as exc:
            raise HTTPException(415, "The uploaded file is not a valid DOCX.") from exc
    if extension in (".txt", ".csv", ".md", ".json"):
        try:
            payload.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise HTTPException(415, "Text files must use UTF-8 encoding.") from exc
    if doc_type == "agent_configuration":
        try:
            knowledge._extract_text(payload, extension, is_configuration=True)
        except knowledge.KnowledgeError as exc:
            raise HTTPException(exc.status_code, exc.detail) from exc

    if any(d.doc_id == doc_id and d.version == version for d in documents.load()):
        raise HTTPException(409, f"{doc_id} version {version} already exists in the static document register.")

    identifier = str(uuid.uuid4())
    upload_dir = knowledge.REPOSITORY_DIR / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    stored_path = upload_dir / f"{identifier}{extension}"
    now = db.utcnow()
    safe_filename = re.sub(r"[\x00-\x1f\x7f]", "", original_filename)[:255] or f"upload{extension}"
    models = ", ".join(part.strip() for part in applicable_models.split(",") if part.strip())
    if not models:
        raise HTTPException(422, "At least one applicable model is required.")
    stored_path.write_bytes(payload)
    try:
        db.execute(
            "INSERT INTO knowledge_documents "
            "(id, doc_id, version, doc_type, title, original_filename, storage_path, file_ext, sha256, size_bytes, "
            "applicable_models, approval_date, plant, uploaded_by, uploader_role, required_approver, required_ingester, "
            "status, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, ?)",
            (
                identifier, doc_id, version, doc_type, title.strip(), safe_filename, str(stored_path), extension,
                hashlib.sha256(payload).hexdigest(), len(payload), models, approval_date.isoformat(), ident.get("plant"),
                ident["user"], ident["role"], policy["approver"], policy["ingester"], now, now,
            ),
        )
    except sqlite3.IntegrityError as exc:
        stored_path.unlink(missing_ok=True)
        raise HTTPException(409, f"{doc_id} version {version} already exists in the repository.") from exc
    except Exception:
        stored_path.unlink(missing_ok=True)
        raise

    trace.record(
        component="Knowledge", event="document_uploaded", actor=f"{ident['user']} ({ident['role']})",
        decision="PENDING_APPROVAL", input_summary={"doc_id": doc_id, "version": version, "doc_type": doc_type},
    )
    row = knowledge._row(identifier)
    return {"document": knowledge._safe_doc(row, ident["role"])}


@router.get("/documents/{document_id}/download")
def download_document(document_id: str, ident: dict = Depends(require_roles(*knowledge.KNOWLEDGE_ROLES))) -> FileResponse:
    row = knowledge._row(document_id)
    if row is None:
        raise HTTPException(404, "Document not found.")
    if not knowledge._visible(row, ident):
        raise HTTPException(404, "Document not found.")
    if ident["role"] not in (row["uploader_role"], row["required_approver"], row["required_ingester"]) \
            and ident["role"] not in ("Agent Manager", "IT/OT Admin"):
        raise HTTPException(403, "This role cannot download this document.")
    path = Path(row["storage_path"])
    if not path.is_file():
        raise HTTPException(404, "Stored document file is missing.")
    media_types = {
        ".pdf": "application/pdf",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".txt": "text/plain",
        ".csv": "text/csv",
        ".md": "text/markdown",
        ".json": "application/json",
    }
    return FileResponse(path, filename=row["original_filename"], media_type=media_types[row["file_ext"]])


@router.post("/documents/{document_id}/decision")
def decide_document(
    document_id: str,
    body: DecisionIn,
    ident: dict = Depends(require_roles(*knowledge.KNOWLEDGE_ROLES)),
) -> dict[str, Any]:
    row = knowledge._row(document_id)
    if row is None:
        raise HTTPException(404, "Document not found.")
    if not knowledge._visible(row, ident):
        raise HTTPException(404, "Document not found.")
    if ident["role"] != row["required_approver"]:
        raise HTTPException(403, f"Only {row['required_approver']} may decide this document.")
    if row["status"] != "PENDING_APPROVAL":
        raise HTTPException(409, "Only documents pending approval can be decided.")
    if body.decision == "REJECTED" and not body.comment.strip():
        raise HTTPException(422, "A rejection comment is required.")

    now = db.utcnow()
    with db.tx() as connection:
        updated_count = connection.execute(
            "UPDATE knowledge_documents SET status=?, approved_by=?, approved_at=?, decision_comment=?, updated_at=? "
            "WHERE id=? AND status='PENDING_APPROVAL'",
            (body.decision, ident["user"], now, body.comment.strip() or None, now, document_id),
        ).rowcount
        if updated_count != 1:
            raise HTTPException(409, "This document was already reviewed.")
    trace.record(
        component="Knowledge", event="document_reviewed", actor=f"{ident['user']} ({ident['role']})",
        decision=body.decision, input_summary={"doc_id": row["doc_id"], "version": row["version"], "comment": body.comment},
    )
    updated = knowledge._row(document_id)
    if updated is None:
        raise HTTPException(500, "Document approval was recorded but its updated record could not be loaded.")
    return {"document": knowledge._safe_doc(updated, ident["role"])}


@router.post("/documents/{document_id}/ingest")
def ingest_document(
    document_id: str,
    ident: dict = Depends(require_roles(*knowledge.KNOWLEDGE_ROLES)),
) -> dict[str, Any]:
    try:
        document = knowledge.ingest_document(document_id, ident)
    except knowledge.KnowledgeError as exc:
        trace.record(
            component="Knowledge", event="document_ingestion_failed", actor=f"{ident['user']} ({ident['role']})",
            status="FAILED", decision="FAILED", error=exc.detail, input_summary={"document_id": document_id},
        )
        raise HTTPException(exc.status_code, exc.detail) from exc
    trace.record(
        component="Knowledge", event="document_ingested", actor=f"{ident['user']} ({ident['role']})",
        decision="INDEXED", input_summary={"doc_id": document["doc_id"], "version": document["version"],
                                          "chunk_count": document["chunk_count"]},
    )
    return {"document": document}


@router.post("/retrieval-test")
def retrieval_test(
    body: RetrievalTestIn,
    ident: dict = Depends(require_roles("Agent Manager")),
) -> dict[str, Any]:
    try:
        results = knowledge.validate_retrieval(body.query, body.model, body.limit)
    except knowledge.KnowledgeError as exc:
        trace.record(
            component="Knowledge", event="retrieval_test_failed", actor=f"{ident['user']} ({ident['role']})",
            status="FAILED", decision="FAILED", error=exc.detail,
            input_summary={"query_length": len(body.query), "model": body.model},
        )
        raise HTTPException(exc.status_code, exc.detail) from exc
    trace.record(
        component="Knowledge", event="retrieval_tested", actor=f"{ident['user']} ({ident['role']})",
        decision="COMPLETED", input_summary={"query_length": len(body.query), "model": body.model},
        output_summary={"matches": len(results), "doc_ids": [result["doc_id"] for result in results]},
    )
    return {"query": body.query, "model": body.model, "results": results}
