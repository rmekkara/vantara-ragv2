"""Document register loading and safety classification."""

import csv
import re
from datetime import date

from config import CONFINED_SPACE_MARKERS, DOCUMENTS_DIR, HIGH_VOLTAGE_MARKERS
from contracts import (
    ApprovalStatusEnum,
    DocTypeEnum,
    DocumentMetadataBaseModel,
    SafetyClassEnum,
)

VERSION_IN_FILENAME = re.compile(r"_v(\d+(?:\.\d+)?)", re.IGNORECASE)


def parse_models(raw: str) -> list[str]:
    """Split the register's ``applicable_models`` cell into model names."""
    if raw.strip().upper().startswith("ALL"):
        return ["ALL"]
    return [name.strip() for name in raw.split(";") if name.strip()]


def parse_status(raw: str) -> ApprovalStatusEnum:
    """Map the register status text to an enum. Blank means unregistered."""
    text = raw.strip().upper()
    if text.startswith("APPROVED"):
        return ApprovalStatusEnum.APPROVED
    if text.startswith("DRAFT"):
        return ApprovalStatusEnum.DRAFT
    if text == "OEM":
        return ApprovalStatusEnum.OEM
    return ApprovalStatusEnum.UNREGISTERED


def parse_approval_date(raw: str) -> date | None:
    """Return the approval date, or None for blank or non-date cells."""
    try:
        return date.fromisoformat(raw.strip())
    except ValueError:
        return None


def parse_version(raw: str, file: str) -> str:
    """Use the register version, falling back to the one in the filename."""
    if raw.strip():
        return raw.strip()
    match = VERSION_IN_FILENAME.search(file)
    return match.group(1) if match else "unknown"


def version_key(version: str) -> tuple[int, ...]:
    """Sort key so that ``3.0`` is newer than ``2``."""
    digits = re.findall(r"\d+", version.split("-")[0])
    return tuple(int(part) for part in digits)


def mark_superseded(docs: list[DocumentMetadataBaseModel]) -> None:
    """Flag a SOP as superseded when a newer approved version exists."""
    for doc in docs:
        newer = [
            other
            for other in docs
            if other.doc_id == doc.doc_id
            and other.approval_status == ApprovalStatusEnum.APPROVED
            and version_key(other.version) > version_key(doc.version)
        ]
        doc.superseded = bool(newer)


def load_register() -> list[DocumentMetadataBaseModel]:
    """Read ``document_register.csv``, the control source for all documents."""
    docs: list[DocumentMetadataBaseModel] = []
    with (DOCUMENTS_DIR / "document_register.csv").open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            docs.append(
                DocumentMetadataBaseModel(
                    doc_id=row["doc_id"],
                    doc_type=DocTypeEnum(row["doc_type"]),
                    title=row["title"],
                    version=parse_version(row["version"], row["file"]),
                    approval_status=parse_status(row["status"]),
                    approval_date=parse_approval_date(row["approval_date"]),
                    applicable_models=parse_models(row["applicable_models"]),
                    scanned=row["scanned"].strip().upper() == "Y",
                    file=row["file"],
                )
            )
    mark_superseded(docs)
    return docs


def classify_safety(text: str) -> SafetyClassEnum:
    """Classify a chunk as restricted when it carries HV or confined-space markers."""
    upper = text.upper()
    if any(marker in upper for marker in HIGH_VOLTAGE_MARKERS):
        return SafetyClassEnum.HIGH_VOLTAGE
    if any(marker in upper for marker in CONFINED_SPACE_MARKERS):
        return SafetyClassEnum.CONFINED_SPACE
    return SafetyClassEnum.STANDARD
