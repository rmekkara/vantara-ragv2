"""Document-level metadata taken from the document register."""

from datetime import date

from pydantic import BaseModel

from contracts.enums import ApprovalStatusEnum, DocTypeEnum


class DocumentMetadataBaseModel(BaseModel):
    """Control record of one document, one row per file.

    Attributes:
        doc_id: Register document id (a work order number for events).
        applicable_models: Machine models the document covers. ``["ALL"]``
            means every model.
        superseded: True when a newer approved version of the same
            ``doc_id`` exists.
        ocr_confidence: Mean OCR word confidence, None for digital files.
    """

    doc_id: str
    doc_type: DocTypeEnum
    title: str
    version: str
    approval_status: ApprovalStatusEnum
    approval_date: date | None = None
    applicable_models: list[str]
    superseded: bool = False
    scanned: bool = False
    file: str = ""
    ocr_confidence: float | None = None
    language: str = "en"
