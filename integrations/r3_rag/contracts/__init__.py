"""Pydantic contracts of the R3 RAG component."""

from contracts.chunk import ChunkBaseModel
from contracts.diagnosis import (
    AnomalyContextBaseModel,
    CitationBaseModel,
    DiagnosisRequestBaseModel,
    DiagnosisResponseBaseModel,
    SopRefBaseModel,
    TechnicianAnswerBaseModel,
)
from contracts.document_metadata import DocumentMetadataBaseModel
from contracts.enums import (
    ApprovalStatusEnum,
    DocTypeEnum,
    EligibilityReasonEnum,
    ResponseStatusEnum,
    SafetyClassEnum,
)

__all__ = [
    "AnomalyContextBaseModel",
    "ApprovalStatusEnum",
    "ChunkBaseModel",
    "CitationBaseModel",
    "DiagnosisRequestBaseModel",
    "DiagnosisResponseBaseModel",
    "DocTypeEnum",
    "DocumentMetadataBaseModel",
    "EligibilityReasonEnum",
    "ResponseStatusEnum",
    "SafetyClassEnum",
    "SopRefBaseModel",
    "TechnicianAnswerBaseModel",
]
