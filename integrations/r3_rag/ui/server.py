"""Local console server: ``python -m ui.server`` then open http://127.0.0.1:8765.

Standard library only. It serves the static page and three JSON calls that
wrap the R3 runtime, so the UI shows exactly what R4 would receive.
"""

import json
import logging
import os
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from pydantic import AwareDatetime, BaseModel, ValidationError

from config import SIGNAL_AFFINITY, SOP_VALIDITY_MONTHS
from contracts import DiagnosisRequestBaseModel, DocTypeEnum, EligibilityReasonEnum
from ingest.metadata import load_register
from ingest.normalize_logs import load_machine_models
from runtime.diagnose import diagnose
from runtime.filters import add_months, check_sop_eligibility
from runtime.retrieve import get_index
from runtime.technician_qa import answer_question

LOGGER = logging.getLogger(__name__)
UI_DIR = Path(__file__).resolve().parent
HOST, PORT = "127.0.0.1", int(os.environ.get("PORT", "8765"))
DEFAULT_AS_OF = "2026-10-15T17:00:00+05:30"
CONTENT_TYPES = {".html": "text/html", ".css": "text/css", ".js": "text/javascript"}
STATIC_FILES = {
    "/": "index.html",
    "/app.css": "app.css",
    "/app.js": "app.js",
    "/tokens.css": "tokens.css",
    "/base.css": "base.css",
}


class AskRequestBaseModel(BaseModel):
    """Body of ``POST /api/ask``."""

    question: str
    machine_model: str
    as_of_time: AwareDatetime


def build_ledger(machine_model: str, as_of: datetime) -> list[dict[str, str | int | None]]:
    """Give every registered document a verdict for one model and date.

    The verdict comes from the same filter the runtime uses, so this table
    is the filter made visible.
    """
    index = get_index()
    rows: list[dict[str, str | int | None]] = []
    for doc in load_register():
        chunks = [chunk for chunk in index.chunks if chunk.doc.file == doc.file]
        reasons = [check_sop_eligibility(chunk, machine_model, as_of) for chunk in chunks]
        expiry = add_months(doc.approval_date, SOP_VALIDITY_MONTHS).isoformat() if doc.approval_date else None
        if doc.doc_type == DocTypeEnum.OEM_MANUAL:
            verdict = "REFERENCE_ONLY" if chunks else "NOT_INDEXED"
        elif not chunks:
            verdict = "NOT_INDEXED"
        elif EligibilityReasonEnum.WRONG_MODEL in reasons:
            verdict = EligibilityReasonEnum.WRONG_MODEL.value
        elif EligibilityReasonEnum.ELIGIBLE in reasons:
            verdict = "USABLE"
        else:
            verdict = next(
                (r for r in reasons if r != EligibilityReasonEnum.RESTRICTED), EligibilityReasonEnum.RESTRICTED
            ).value
        rows.append(
            {
                "doc_id": doc.doc_id,
                "version": doc.version,
                "title": doc.title,
                "doc_type": doc.doc_type.value,
                "approval_date": doc.approval_date.isoformat() if doc.approval_date else None,
                "expiry_date": expiry,
                "register_status": doc.approval_status.value,
                "verdict": verdict,
                "restricted_sections": sum(reason == EligibilityReasonEnum.RESTRICTED for reason in reasons),
            }
        )
    return rows


class ConsoleHandler(BaseHTTPRequestHandler):
    """Routes static files and the JSON API."""

    def send_json(self, payload: object, status: HTTPStatus = HTTPStatus.OK) -> None:
        """Write a JSON response."""
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 - name fixed by BaseHTTPRequestHandler
        """Serve static files, ``/api/meta`` and ``/api/ledger``."""
        url = urlparse(self.path)
        if url.path in STATIC_FILES:
            file = UI_DIR / STATIC_FILES[url.path]
            body = file.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", f"{CONTENT_TYPES[file.suffix]}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif url.path == "/api/meta":
            models = load_machine_models()
            self.send_json(
                {
                    "machines": [{"id": k, "model": v} for k, v in models.items()],
                    "signals": sorted(SIGNAL_AFFINITY),
                    "default_as_of": DEFAULT_AS_OF,
                }
            )
        elif url.path == "/api/ledger":
            query = parse_qs(url.query)
            try:
                as_of = datetime.fromisoformat(query["as_of"][0])
                self.send_json(build_ledger(query["model"][0], as_of))
            except (KeyError, ValueError):
                self.send_json({"error": "model and an ISO as_of are required"}, HTTPStatus.UNPROCESSABLE_ENTITY)
        else:
            self.send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)

    def do_POST(self) -> None:  # noqa: N802 - name fixed by BaseHTTPRequestHandler
        """Serve ``/api/diagnose`` and ``/api/ask``."""
        route = urlparse(self.path).path
        raw = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        try:
            if route == "/api/diagnose":
                self.send_json(diagnose(DiagnosisRequestBaseModel.model_validate_json(raw)).model_dump(mode="json"))
            elif route == "/api/ask":
                request = AskRequestBaseModel.model_validate_json(raw)
                self.send_json(
                    answer_question(request.question, request.machine_model, request.as_of_time).model_dump(mode="json")
                )
            else:
                self.send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
        except ValidationError as error:
            self.send_json(
                {"error": "invalid request", "detail": error.errors(include_url=False, include_context=False)},
                HTTPStatus.UNPROCESSABLE_ENTITY,
            )

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        """Route request logs through ``logging``."""
        LOGGER.info(format, *args)


def main() -> None:
    """Start the server on localhost."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    get_index()
    LOGGER.info("Console at http://%s:%d", HOST, PORT)
    ThreadingHTTPServer((HOST, PORT), ConsoleHandler).serve_forever()


if __name__ == "__main__":
    main()
