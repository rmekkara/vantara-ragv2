"""One searchable piece of evidence."""

from datetime import datetime

from pydantic import BaseModel

from contracts.document_metadata import DocumentMetadataBaseModel
from contracts.enums import SafetyClassEnum


class ChunkBaseModel(BaseModel):
    """A SOP section, manual section or repair event with its metadata.

    Attributes:
        event_date: Opening time of a repair event. Events after the
            as-of time are never returned (no future leakage).
        failure_code: Failure mode recorded on a repair event.
        parts: Part numbers used in a repair event.
    """

    chunk_id: str
    text: str
    section: str
    page: int
    safety_class: SafetyClassEnum = SafetyClassEnum.STANDARD
    doc: DocumentMetadataBaseModel
    machine_id: str | None = None
    machine_model: str | None = None
    event_date: datetime | None = None
    failure_code: str | None = None
    parts: list[str] = []

    def get_body(self) -> str:
        """Return the section text without the title and heading prefix."""
        return self.text.split(f". {self.section}. ", 1)[-1].removeprefix("Step Action Check / value ")
