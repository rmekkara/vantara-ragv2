"""Plain-string enums shared by the ingest and runtime packages."""

from enum import StrEnum


class DocTypeEnum(StrEnum):
    """Kind of evidence a chunk comes from."""

    SOP = "SOP"
    OEM_MANUAL = "OEM_MANUAL"
    MAINTENANCE_EVENT = "MAINTENANCE_EVENT"


class ApprovalStatusEnum(StrEnum):
    """Document-control status taken from the document register."""

    APPROVED = "APPROVED"
    DRAFT = "DRAFT"
    OEM = "OEM"
    UNREGISTERED = "UNREGISTERED"


class SafetyClassEnum(StrEnum):
    """Safety class of a chunk. Anything but STANDARD is restricted."""

    STANDARD = "STANDARD"
    HIGH_VOLTAGE = "HIGH_VOLTAGE"
    CONFINED_SPACE = "CONFINED_SPACE"


class EligibilityReasonEnum(StrEnum):
    """Result of the SOP eligibility check. Only ELIGIBLE may reach the LLM."""

    ELIGIBLE = "ELIGIBLE"
    NOT_APPROVED = "NOT_APPROVED"
    REGISTER_MISSING = "REGISTER_MISSING"
    SUPERSEDED = "SUPERSEDED"
    EXPIRED = "EXPIRED"
    FUTURE_DATED = "FUTURE_DATED"
    WRONG_MODEL = "WRONG_MODEL"
    RESTRICTED = "RESTRICTED"
    OCR_LOW_QUALITY = "OCR_LOW_QUALITY"
    NOT_PROCEDURAL = "NOT_PROCEDURAL"


class ResponseStatusEnum(StrEnum):
    """Outcome of a diagnosis or technician answer."""

    OK = "OK"
    NO_VALID_SOP = "NO_VALID_SOP"
    NO_RESULT = "NO_RESULT"
    LOW_CONFIDENCE = "LOW_CONFIDENCE"
    ESCALATE_RESTRICTED = "ESCALATE_RESTRICTED"
    ERROR = "ERROR"
