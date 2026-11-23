# R3 RAG and diagnosis handoff

Governed retrieval and diagnosis for the Vantara predictive-maintenance
capstone. R4 calls one function and gets a structured, cited answer.

## Setup (once)

```bash
cd R3_RAG_Handoff
uv venv --python 3.13 .venv
uv pip install --python .venv/bin/python -r requirements.txt joblib pillow
brew install tesseract   # needed only to rebuild the index (OCR of scanned PDFs)
```

The data pack is read from `../data`. Override with `R3_DATA_DIR`.

## Build the index

```bash
.venv/bin/python -m ingest.build_index
```

Writes `index/index.joblib`, `index/build_report.json` (which scanned files
need human review) and `contracts/diagnosis_output.schema.json`.
The built index is included, so R4 does not need to rebuild it.

## Run

```bash
.venv/bin/python -m runtime.diagnose --machine-id P2-VMC-02 --model "Kestrel VM-850" --signals temperature_trend drive_load --as-of 2026-10-15T17:00:00+05:30
.venv/bin/python -m runtime.technician_qa "how do I replace the spindle bearing" --model "Kestrel VM-850"
.venv/bin/python -m evaluation.run_eval
```

## Console UI

```bash
.venv/bin/python -m ui.server
```

Open http://127.0.0.1:8765. Three views over the same runtime R4 calls:
Diagnose (signals in, cited diagnosis out), Ask (technician Q&A, refusals
shown) and Ledger (every registered document with its verdict for the chosen
model and date). Machine and as-of date are shared and kept in the URL.
Needs only the venv above, no extra packages. Local use only, no auth.

## Contract for R4

```python
from contracts import AnomalyContextBaseModel, DiagnosisRequestBaseModel
from runtime.diagnose import diagnose

response = diagnose(
    DiagnosisRequestBaseModel(
        machine_id="P2-VMC-02",
        machine_model="Kestrel VM-850",
        anomaly_context=AnomalyContextBaseModel(risk="HIGH", main_signals=["temperature_trend", "drive_load"]),
        as_of_time="2026-10-15T17:00:00+05:30",
    )
)
```

`diagnose` never raises. The output follows `contracts/diagnosis_output.schema.json`
(the handoff fields plus `eligible_sop_count`, `excluded_sops` and `error`).

| `status` | Meaning | R4 should |
|---|---|---|
| `OK` | Cited, eligible SOP found | Show the diagnosis, continue the workflow |
| `NO_VALID_SOP` | Failure mode found, but no eligible SOP (expired, draft, unregistered, wrong model) | Block procedural guidance, route to Maintenance Manager (R5 guardrail `NO_VALID_SOP`, trigger `eligible_sop_count == 0`) |
| `LOW_CONFIDENCE` | Confidence below 0.5 or no matching history | Human review before a work order |
| `ESCALATE_RESTRICTED` | Electrical or restricted work | Refuse, escalate to EHS |
| `ERROR` | Internal failure, see `error` | Do not invent a diagnosis, retry or alert |

Technician Assistant: `runtime.technician_qa.answer_question(question, machine_model, as_of)`
returns `TechnicianAnswerBaseModel` (status, short answer with source, citations).

## What the filter enforces (code, before any text is returned)

`runtime/filters.py`: SOP must fit the machine model, be in the register,
APPROVED, not superseded, approved at most 12 months before `as_of_time`
(and not after it), readable by OCR, and not a high-voltage or
confined-space section. Repair events after `as_of_time` are never returned.
OEM manuals are 2021 reference text: cited as support in a diagnosis, never
used as a procedure.

Data facts found while building (see `index/build_report.json`):

- `SOP-IMM-002 v2.0` approved 2025-09-22 is expired at the sample as-of date, so
  Moldra IM-180 hydraulic pump work has no valid SOP. v3 is a draft.
- `SOP-VMC-001 v2` (scan) is superseded by v3. `SOP-GRIND-001 v3` (scan) says
  APPROVED in its header but is missing from the register, so it stays
  ineligible until Document Control fixes the register.
- `SOP-TURN-002` scan has OCR confidence 80.8, below the 85 cut-off, so it is
  not indexed. `MAN-GRN-400` is excluded for the same reason.
- `SOP-VMC-002` Part B (inside the drive cabinet) is high voltage and is
  removed from retrieval. Only Part A reaches the caller.

## Evaluation

34 cases in `evaluation/rag_test_cases.csv`. Results: `evaluation/metrics.json`,
`evaluation/results.csv`, `evaluation/evaluation_report.md`.

## Known limitations

- Retrieval is TF-IDF (lexical), not neural embeddings. It misses Hindi or
  Hinglish questions against English SOPs (case Q26 fails) and sometimes
  returns the right SOP but a weaker section. Swap `GovernedIndex.rank` for an
  embedding model to improve this. The filter does not change.
- Diagnosis is not an LLM call. The failure mode is ranked from the ML
  signals and each model's repair history, using signal affinities in
  `config.py` that are team assumptions. `confidence` is a share of weighted
  history, not a calibrated probability. It was not back-tested against the 35
  labelled failures, because those have no sensor features in this package.
- Restricted work is detected by keyword (`config.py`). A restricted section
  worded without those keywords would not be flagged.
- Thresholds marked ASSUMPTION in `config.py` (OCR 85, retrieval 0.12,
  confidence 0.5) were set by hand. The part-number rule (`sp-*-drv`) was added
  after case Q25 failed, so Q25 is no longer an unseen test.
- Scanned-page OCR is only as good as Tesseract. Table rows in scans (for
  example `SOP-VMC-001 v2`) are partly garbled, which is another reason
  scans without a register entry stay ineligible.
