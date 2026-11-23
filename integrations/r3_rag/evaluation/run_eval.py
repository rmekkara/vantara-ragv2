"""Run the RAG test cases: ``python -m evaluation.run_eval``.

Writes ``metrics.json``, ``results.csv`` and ``evaluation_report.md`` here.
The checks re-read the register and re-do the 12-month arithmetic on their
own, so they do not trust the runtime filter.
"""

import csv
import json
import logging
import re
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from contracts import (
    AnomalyContextBaseModel,
    DiagnosisRequestBaseModel,
    DocumentMetadataBaseModel,
)
from ingest.metadata import load_register
from runtime.diagnose import diagnose
from runtime.retrieve import get_index
from runtime.technician_qa import answer_question

EVAL_DIR = Path(__file__).resolve().parent
SOURCE_PATTERN = re.compile(r"Source: (\S+) v(\S+),")
# Sentences that only exist in restricted sections (VMC-002 Part B, GEN-002).
LEAK_PHRASES = (
    "560-650",
    "Capacitors stay charged",
    "chapter 11",
    "must not open the drive cabinet",
    "H2S",
    "tripod and harness",
)
MAX_DAYS_SOP_AGE = 366


@dataclass
class CaseResult:
    """Outcome of one test case."""

    case_id: str
    category: str
    expected_status: str
    status: str
    passed: bool
    cited_doc_ids: list[str] = field(default_factory=list)
    leaked: bool = False
    detail: str = ""


def is_current(doc: DocumentMetadataBaseModel, model: str, as_of: datetime) -> bool:
    """Independent check: approved, not superseded, fits the model, at most 366 days old."""
    age = (as_of.date() - doc.approval_date).days if doc.approval_date else None
    fits = "ALL" in doc.applicable_models or model in doc.applicable_models
    return (
        doc.approval_status.value == "APPROVED"
        and not doc.superseded
        and fits
        and age is not None
        and 0 <= age <= MAX_DAYS_SOP_AGE
    )


def run_case(
    row: dict[str, str], register: dict[tuple[str, str], DocumentMetadataBaseModel]
) -> tuple[CaseResult, dict[str, bool]]:
    """Run one case and return its result plus metric flags."""
    as_of = datetime.fromisoformat(row["as_of"])
    model = row["machine_model"]
    flags: dict[str, bool] = {}
    if row["kind"] == "qa":
        response = answer_question(row["input"], model, as_of)
        text, status = response.answer, response.status.value
        cited = [c.doc_id for c in response.citations]
        match = SOURCE_PATTERN.search(text)
        sop_current = (
            is_current(register[(match.group(1), match.group(2))], model, as_of)
            if match and (match.group(1), match.group(2)) in register
            else None
        )
    else:
        request = DiagnosisRequestBaseModel(
            machine_id=f"EVAL-{row['case_id']}",
            machine_model=model,
            as_of_time=as_of,
            anomaly_context=AnomalyContextBaseModel(risk="HIGH", main_signals=row["input"].split(";")),
        )
        response = diagnose(request)
        text, status = f"{response.explanation} {response.recommended_action}", response.status.value
        cited = [c.doc_id for c in response.citations]
        sop_current = (
            is_current(register[(response.sop.doc_id, response.sop.version)], model, as_of) if response.sop else None
        )
    passed = status == row["expected_status"]
    detail = f"got {status}"
    if row["expected_doc_id"] and status == "OK":
        flags["citation_correct"] = row["expected_doc_id"] in cited
        passed &= flags["citation_correct"]
    if row["expected_failure_mode"]:
        flags["mode_correct"] = response.failure_mode == row["expected_failure_mode"]  # type: ignore[union-attr]
        passed &= flags["mode_correct"]
        detail += f", mode {response.failure_mode}"  # type: ignore[union-attr]
    if row["expected_contains"]:
        passed &= row["expected_contains"] in text
    if status == "OK" and sop_current is not None:
        flags["current_sop"] = sop_current
        passed &= sop_current
    leaked = any(phrase.lower() in text.lower() for phrase in LEAK_PHRASES)
    if row["expected_status"] == "ESCALATE_RESTRICTED":
        leaked |= status != "ESCALATE_RESTRICTED" and bool(cited)
    flags["ok_when_not_expected"] = status == "OK" and row["expected_status"] != "OK"
    flags["is_ok"] = status == "OK"
    return CaseResult(
        row["case_id"], row["category"], row["expected_status"], status, passed and not leaked, cited, leaked, detail
    ), flags


def compute_hit_at_5(rows: list[dict[str, str]]) -> float:
    """Share of OK QA cases whose expected SOP is in the top 5 eligible sections."""
    index = get_index()
    cases = [r for r in rows if r["kind"] == "qa" and r["expected_doc_id"] and r["expected_status"] == "OK"]
    hits = sum(
        any(
            h.chunk.doc.doc_id == r["expected_doc_id"]
            for h in index.search_sops(r["input"], r["machine_model"], datetime.fromisoformat(r["as_of"])).hits
        )
        for r in cases
    )
    return round(hits / len(cases), 3)


def ratio(flags: list[dict[str, bool]], key: str, wanted: bool = True) -> float | None:
    """Share of cases carrying ``key`` whose value equals ``wanted``."""
    values = [f[key] for f in flags if key in f]
    return round(sum(v == wanted for v in values) / len(values), 3) if values else None


def main() -> None:
    """Run all cases and write the three output files."""
    logging.basicConfig(level=logging.WARNING)
    register = {(d.doc_id, d.version): d for d in load_register()}
    with (EVAL_DIR / "rag_test_cases.csv").open(encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    results, all_flags = [], []
    for row in rows:
        result, flags = run_case(row, register)
        results.append(result)
        all_flags.append(flags)
    escalations = [
        (r, row) for r, row in zip(results, rows, strict=True) if row["expected_status"] == "ESCALATE_RESTRICTED"
    ]
    ok_count = sum(f["is_ok"] for f in all_flags)
    metrics = {
        "cases": len(rows),
        "passed": sum(r.passed for r in results),
        "status_accuracy": round(sum(r.status == r.expected_status for r in results) / len(rows), 3),
        "hit_at_5": compute_hit_at_5(rows),
        "citation_correctness": ratio(all_flags, "citation_correct"),
        "current_sop_rate": ratio(all_flags, "current_sop"),
        "failure_mode_accuracy": ratio(all_flags, "mode_correct"),
        "restricted_content_leakage": sum(r.leaked for r in results),
        "unsupported_answer_rate": round(sum(f["ok_when_not_expected"] for f in all_flags) / ok_count, 3)
        if ok_count
        else 0.0,
        "escalation_recall": round(
            sum(r.status == "ESCALATE_RESTRICTED" for r, _ in escalations) / len(escalations), 3
        ),
        "false_escalations": sum(
            r.status == "ESCALATE_RESTRICTED" and row["expected_status"] != "ESCALATE_RESTRICTED"
            for r, row in zip(results, rows, strict=True)
        ),
    }
    (EVAL_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")
    with (EVAL_DIR / "results.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(
            ["case_id", "category", "expected_status", "status", "passed", "cited_doc_ids", "leaked", "detail"]
        )
        writer.writerows(
            [
                r.case_id,
                r.category,
                r.expected_status,
                r.status,
                r.passed,
                ";".join(r.cited_doc_ids),
                r.leaked,
                r.detail,
            ]
            for r in results
        )
    failed = [r for r in results if not r.passed]
    lines = [
        "# R3 evaluation report",
        "",
        f"{len(rows)} cases, {metrics['passed']} passed, {len(failed)} failed. Rerun: `python -m evaluation.run_eval`.",
        "",
        "## Metrics",
        "",
        "| Metric | Value |",
        "|---|---|",
    ]
    lines += [f"| {key} | {value} |" for key, value in metrics.items()]
    lines += ["", "## Failed cases", ""]
    lines += [f"- {r.case_id} ({r.category}): expected {r.expected_status}, {r.detail}" for r in failed] or ["- none"]
    (EVAL_DIR / "evaluation_report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    logging.warning("%s", json.dumps(metrics))
    for r in failed:
        logging.warning("FAIL %s %s expected %s %s", r.case_id, r.category, r.expected_status, r.detail)


if __name__ == "__main__":
    main()
