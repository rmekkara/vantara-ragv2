"""Build the governed index: ``python -m ingest.build_index``."""

import json
import logging
import re

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer

from config import DOCUMENTS_DIR, INDEX_DIR, MIN_OCR_CONFIDENCE, RAG_VERSION, ROOT_DIR
from contracts import ApprovalStatusEnum, ChunkBaseModel, DiagnosisResponseBaseModel, DocTypeEnum
from ingest.chunk import chunk_document
from ingest.extract_pdf import extract_pages
from ingest.metadata import load_register
from ingest.normalize_logs import load_event_chunks

LOGGER = logging.getLogger(__name__)
TOKEN_PATTERN = r"[^\s,.;:()|/]+"
HEADER_STATUS = re.compile(r"\b(APPROVED|SUPERSEDED|DRAFT)\b")
HEADER_DATE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")


def build_document_chunks() -> tuple[list[ChunkBaseModel], list[dict[str, str | float | None]]]:
    """Extract and chunk every registered PDF.

    Returns:
        The chunks and a review list for scanned files whose OCR header
        disagrees with, or is missing from, the register.
    """
    chunks: list[ChunkBaseModel] = []
    review: list[dict[str, str | float | None]] = []
    for doc in load_register():
        pages = extract_pages(DOCUMENTS_DIR / doc.file)
        if doc.scanned:
            confidence = min(page.ocr_confidence or 0.0 for page in pages)
            header = " ".join(page.text for page in pages)
            status = HEADER_STATUS.search(header)
            found_date = HEADER_DATE.search(header)
            review.append(
                {
                    "file": doc.file,
                    "ocr_min_confidence": confidence,
                    "register_status": doc.approval_status.value,
                    "ocr_header_status": status.group(1) if status else None,
                    "ocr_header_date": found_date.group(1) if found_date else None,
                    "indexed": confidence >= MIN_OCR_CONFIDENCE,
                }
            )
            if confidence < MIN_OCR_CONFIDENCE:
                LOGGER.warning("Excluded %s: OCR confidence %.1f", doc.file, confidence)
                continue
        chunks.extend(chunk_document(doc, pages))
    return chunks, review


def main() -> None:
    """Build chunks, TF-IDF vectors and the build report into ``index/``."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    INDEX_DIR.mkdir(exist_ok=True)
    doc_chunks, review = build_document_chunks()
    chunks = doc_chunks + load_event_chunks()
    vectorizer = TfidfVectorizer(
        token_pattern=TOKEN_PATTERN, lowercase=True, stop_words="english", ngram_range=(1, 2), sublinear_tf=True
    )
    matrix = vectorizer.fit_transform([chunk.text for chunk in chunks])
    joblib.dump(
        {"vectorizer": vectorizer, "matrix": matrix, "chunks": chunks, "rag_version": RAG_VERSION},
        INDEX_DIR / "index.joblib",
    )
    report = {
        "rag_version": RAG_VERSION,
        "chunks": len(chunks),
        "sop_chunks": sum(c.doc.doc_type == DocTypeEnum.SOP for c in chunks),
        "manual_chunks": sum(c.doc.doc_type == DocTypeEnum.OEM_MANUAL for c in chunks),
        "event_chunks": sum(c.doc.doc_type == DocTypeEnum.MAINTENANCE_EVENT for c in chunks),
        "unregistered_docs_ineligible": sorted(
            {c.doc.file for c in chunks if c.doc.approval_status == ApprovalStatusEnum.UNREGISTERED}
        ),
        "scanned_files_for_human_review": review,
    }
    (INDEX_DIR / "build_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    schema_path = ROOT_DIR / "contracts" / "diagnosis_output.schema.json"
    schema_path.write_text(json.dumps(DiagnosisResponseBaseModel.model_json_schema(), indent=2), encoding="utf-8")
    LOGGER.info("Built %d chunks. Report: %s. Schema: %s", len(chunks), INDEX_DIR / "build_report.json", schema_path)


if __name__ == "__main__":
    main()
