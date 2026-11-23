"""Repair-history chunks from ``maintenance_logs.csv``."""

import csv
import re
from datetime import datetime

from config import DATA_DIR
from contracts import ApprovalStatusEnum, ChunkBaseModel, DocTypeEnum, DocumentMetadataBaseModel

PART_NUMBER = re.compile(r"SP-[A-Z0-9]+(?:-[A-Z0-9.]+)+")
WHITESPACE = re.compile(r"\s+")


def load_machine_models() -> dict[str, str]:
    """Map machine id to machine model from ``machines.csv``."""
    with (DATA_DIR / "machines.csv").open(encoding="utf-8") as handle:
        return {row["machine_id"]: row["model"] for row in csv.DictReader(handle)}


def load_event_chunks() -> list[ChunkBaseModel]:
    """Turn every corrective and breakdown work order into one chunk.

    Preventive work orders are skipped: their notes are generic and
    would drown out real failures. Part numbers are taken from the
    ``parts_used`` column and from the free-text notes, because a few
    rows only mention parts in the notes.
    """
    models = load_machine_models()
    chunks: list[ChunkBaseModel] = []
    with (DATA_DIR / "maintenance_logs.csv").open(encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            model = models.get(row["machine_id"])
            if row["wo_type"] == "PREVENTIVE" or model is None:
                continue
            notes = WHITESPACE.sub(" ", row["work_notes"]).strip()
            parts = sorted({*filter(None, row["parts_used"].split(";")), *PART_NUMBER.findall(notes)})
            opened = datetime.fromisoformat(row["opened_at"])
            doc = DocumentMetadataBaseModel(
                doc_id=row["wo_number"],
                doc_type=DocTypeEnum.MAINTENANCE_EVENT,
                title=f"Work order {row['wo_number']}",
                version="1",
                approval_status=ApprovalStatusEnum.OEM,
                applicable_models=[model],
            )
            failure_code = row["failure_code"] or None
            chunks.append(
                ChunkBaseModel(
                    chunk_id=row["wo_number"],
                    text=f"{model} {row['problem_reported']}. {notes} {failure_code or ''}".strip(),
                    section="maintenance_history",
                    page=1,
                    doc=doc,
                    machine_id=row["machine_id"],
                    machine_model=model,
                    event_date=opened,
                    failure_code=failure_code,
                    parts=parts,
                )
            )
    return chunks
