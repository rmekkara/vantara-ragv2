"""Governed retrieval: filter first, then rank."""

import logging
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache

import joblib
import numpy as np

from config import INDEX_DIR, MIN_RETRIEVAL_SCORE, TOP_K
from contracts import ChunkBaseModel, EligibilityReasonEnum
from runtime.filters import check_sop_eligibility, is_eligible_event, is_eligible_manual

LOGGER = logging.getLogger(__name__)


@dataclass
class SearchHit:
    """A ranked chunk and its cosine score."""

    chunk: ChunkBaseModel
    score: float


@dataclass
class SopSearchResult:
    """Eligible SOP hits plus the SOP versions the filter rejected."""

    hits: list[SearchHit]
    eligible_count: int  # eligible chunks overall, before ranking
    excluded: dict[str, EligibilityReasonEnum] = field(default_factory=dict)


class GovernedIndex:
    """TF-IDF index over SOPs, manuals and repair events.

    Only chunks that pass the eligibility filter are ever scored, so
    restricted or expired text cannot reach a caller.
    """

    def __init__(self) -> None:
        """Load ``index/index.joblib`` built by ``ingest.build_index``."""
        payload = joblib.load(INDEX_DIR / "index.joblib")
        self.vectorizer = payload["vectorizer"]
        self.matrix = payload["matrix"]
        self.chunks: list[ChunkBaseModel] = payload["chunks"]

    def rank(self, query: str, positions: list[int], top_k: int) -> list[SearchHit]:
        """Score only the chunks at ``positions`` against the query."""
        if not positions:
            return []
        scores = (self.matrix[positions] @ self.vectorizer.transform([query]).T).toarray().ravel()
        order = np.argsort(-scores)[:top_k]
        return [
            SearchHit(self.chunks[positions[i]], float(scores[i])) for i in order if scores[i] >= MIN_RETRIEVAL_SCORE
        ]

    def search_sops(self, query: str, machine_model: str, as_of: datetime, top_k: int = TOP_K) -> SopSearchResult:
        """Search eligible SOP chunks and record why others were rejected."""
        eligible: list[int] = []
        excluded: dict[str, EligibilityReasonEnum] = {}
        for position, chunk in enumerate(self.chunks):
            if chunk.doc.doc_type.value != "SOP":
                continue
            reason = check_sop_eligibility(chunk, machine_model, as_of)
            if reason == EligibilityReasonEnum.ELIGIBLE:
                eligible.append(position)
            elif reason != EligibilityReasonEnum.WRONG_MODEL:
                label = f"{chunk.doc.doc_id} v{chunk.doc.version}"
                # A restricted section does not make the rest of the SOP unusable.
                excluded[f"{label} [{chunk.section}]" if reason == EligibilityReasonEnum.RESTRICTED else label] = reason
        return SopSearchResult(self.rank(query, eligible, top_k), len(eligible), excluded)

    def find_best_rejection(self, query: str, machine_model: str, as_of: datetime) -> str | None:
        """Name the best-matching SOP the filter rejected, with its reason.

        Used to tell a technician why no answer was given. Only the
        document label and reason are returned, never its text.
        """
        rejected = {
            position: reason
            for position, chunk in enumerate(self.chunks)
            if chunk.doc.doc_type.value == "SOP"
            and (reason := check_sop_eligibility(chunk, machine_model, as_of))
            not in (EligibilityReasonEnum.ELIGIBLE, EligibilityReasonEnum.WRONG_MODEL)
        }
        hits = self.rank(query, list(rejected), 1)
        if not hits:
            return None
        position = self.chunks.index(hits[0].chunk)
        doc = hits[0].chunk.doc
        return f"{doc.doc_id} v{doc.version} is {rejected[position].value}"

    def search_events(self, query: str, machine_model: str, as_of: datetime, top_k: int = TOP_K) -> list[SearchHit]:
        """Search past repairs of the same model that happened before ``as_of``."""
        positions = [i for i, chunk in enumerate(self.chunks) if is_eligible_event(chunk, machine_model, as_of)]
        return self.rank(query, positions, top_k)

    def search_manuals(self, query: str, machine_model: str, top_k: int = 1) -> list[SearchHit]:
        """Search OEM manual reference text of the same model."""
        positions = [i for i, chunk in enumerate(self.chunks) if is_eligible_manual(chunk, machine_model)]
        return self.rank(query, positions, top_k)

    def failure_mode_counts(self, machine_model: str, as_of: datetime) -> dict[str, int]:
        """Count coded failures per mode for a model, up to ``as_of``."""
        counts: dict[str, int] = {}
        for chunk in self.chunks:
            if chunk.failure_code and is_eligible_event(chunk, machine_model, as_of):
                counts[chunk.failure_code] = counts.get(chunk.failure_code, 0) + 1
        return counts


@lru_cache(maxsize=1)
def get_index() -> GovernedIndex:
    """Load the index once per process."""
    LOGGER.info("Loading governed index")
    return GovernedIndex()
