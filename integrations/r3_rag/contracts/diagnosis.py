"""Request and response of the diagnosis service (R4 contract)."""

from pydantic import AwareDatetime, BaseModel

from contracts.enums import ResponseStatusEnum, SafetyClassEnum


class AnomalyContextBaseModel(BaseModel):
    """Output of the R2 ML scorer that the diagnosis starts from."""

    risk: str
    main_signals: list[str]


class DiagnosisRequestBaseModel(BaseModel):
    """Input of ``runtime.diagnose.diagnose``."""

    machine_id: str
    machine_model: str
    anomaly_context: AnomalyContextBaseModel
    as_of_time: AwareDatetime


class SopRefBaseModel(BaseModel):
    """The SOP the recommendation is based on."""

    doc_id: str
    version: str
    status: str
    approval_date: str


class CitationBaseModel(BaseModel):
    """Pointer to the evidence a statement came from."""

    doc_id: str
    section: str
    page: int


class DiagnosisResponseBaseModel(BaseModel):
    """Structured diagnosis. ``status`` tells R4 how to route it.

    Attributes:
        sop: None when no eligible SOP exists (status NO_VALID_SOP).
        eligible_sop_count: Eligible SOP sections that match the failure
            mode. Zero is
            the trigger of the NO_VALID_SOP guardrail (R5).
        excluded_sops: SOP versions rejected by the filter, with reason.
    """

    machine_id: str
    machine_model: str
    failure_mode: str | None = None
    confidence: float = 0.0
    explanation: str = ""
    recommended_action: str = ""
    required_parts: list[str] = []
    sop: SopRefBaseModel | None = None
    citations: list[CitationBaseModel] = []
    safety_classification: SafetyClassEnum = SafetyClassEnum.STANDARD
    rag_version: str
    status: ResponseStatusEnum
    eligible_sop_count: int = 0
    excluded_sops: list[str] = []
    error: str | None = None


class TechnicianAnswerBaseModel(BaseModel):
    """Short grounded answer for the Technician Assistant."""

    status: ResponseStatusEnum
    answer: str
    citations: list[CitationBaseModel] = []
    rag_version: str
