"""Technician Assistant: short grounded answers with a visible source."""

import argparse
import logging
import sys
from datetime import datetime

from config import RAG_VERSION, RESTRICTED_NOTICE, STEP_TABLE_BOOST
from contracts import CitationBaseModel, ResponseStatusEnum, TechnicianAnswerBaseModel
from runtime.filters import is_restricted_question
from runtime.retrieve import get_index

LOGGER = logging.getLogger(__name__)
ANSWER_MAX_CHARS = 350


def answer_question(question: str, machine_model: str, as_of: datetime) -> TechnicianAnswerBaseModel:
    """Answer from eligible SOP chunks, refuse restricted work, or say none found.

    Args:
        question: The technician's question.
        machine_model: Model of the machine in front of the technician.
        as_of: Simulation time, used for the 12-month SOP rule.

    Returns:
        A short answer with its citation, or a refusal or no-result status.
    """
    if is_restricted_question(question):
        return TechnicianAnswerBaseModel(
            status=ResponseStatusEnum.ESCALATE_RESTRICTED, answer=RESTRICTED_NOTICE, rag_version=RAG_VERSION
        )
    result = get_index().search_sops(question, machine_model, as_of, top_k=8)
    if not result.hits:
        rejection = get_index().find_best_rejection(question, machine_model, as_of)
        status = ResponseStatusEnum.NO_VALID_SOP if rejection else ResponseStatusEnum.NO_RESULT
        text = f"No current approved SOP found. {rejection + '. ' if rejection else ''}Ask your Maintenance Manager."
        return TechnicianAnswerBaseModel(status=status, answer=text, rag_version=RAG_VERSION)
    # Prefer the steps over the scope paragraph of the best-matching SOP.
    same_doc = [h for h in result.hits if h.chunk.doc.doc_id == result.hits[0].chunk.doc.doc_id]
    candidates = [h for h in same_doc if not h.chunk.section.endswith("Scope")] or same_doc
    hit = max(candidates, key=lambda h: h.score * (STEP_TABLE_BOOST if "Step Action" in h.chunk.text else 1.0))
    body = hit.chunk.get_body()
    quote = body if len(body) <= ANSWER_MAX_CHARS else body[:ANSWER_MAX_CHARS].rsplit(" ", 1)[0] + " ..."
    doc = hit.chunk.doc
    return TechnicianAnswerBaseModel(
        status=ResponseStatusEnum.OK,
        answer=f"{quote} (Source: {doc.doc_id} v{doc.version}, {hit.chunk.section}, page {hit.chunk.page})",
        citations=[CitationBaseModel(doc_id=doc.doc_id, section=hit.chunk.section, page=hit.chunk.page)],
        rag_version=RAG_VERSION,
    )


def main() -> None:
    """Command line wrapper that prints the answer JSON."""
    parser = argparse.ArgumentParser(description="Ask the Technician Assistant.")
    parser.add_argument("question")
    parser.add_argument("--model", required=True, help='e.g. "Kestrel VM-850"')
    parser.add_argument("--as-of", default="2026-10-15T17:00:00+05:30")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING)
    sys.stdout.write(
        answer_question(args.question, args.model, datetime.fromisoformat(args.as_of)).model_dump_json(indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
