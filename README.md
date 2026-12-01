# Vantara Predictive Maintenance Operations — G4 FDE Capstone

Operator-facing predictive-maintenance workflow product for the fictional client **Vantara Components**:

> sensor warning → ML risk → grounded diagnosis → safety check → work order → production-aware window → spares → procurement → human approval → controlled enterprise action → complete audit trace.

Advisory only. There is **no machine / PLC / SCADA control** anywhere in this code. Every enterprise write goes through one controlled **Action Layer**.

Team: R1 Nazli (FDE Lead) · R2 Rajeev (Architect, ML) · R3 Muhammed (Data & RAG) · R4 Eusuff (Agent Engineer / Integrator) · R5 Nisha (Platform & Trust).

> Role mapping confirmed by the team on 23 Nov 2026 (R3 = Muhammed, R5 = Nisha). It supersedes the mapping in the implementation package under `docs/`.

---

## Quick start (local, ~5 minutes)

Prerequisites: Python 3.11+, Node 18+.

```powershell
python -m venv .venv
.\.venv\Scripts\pip install -r backend\requirements.txt
cd frontend; npm install; cd ..
copy .env.example .env      # then set MOCK_API_KEY and API_KEY (instructor key is in provided/README.md)
python scripts\eval_ml_baseline.py   # writes backend/eval/ml_baseline_eval.json (honest back-test)
python scripts\eval_parts.py         # writes backend/eval/parts_eval.json (parts accuracy vs. real work orders)
.\scripts\start_all.ps1              # mock API :8000, backend :8100, app :5173
python scripts\health_check.py
```

macOS / Linux: `python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt`, then `scripts/start_all.sh`.

Open **http://localhost:5173**. Swagger: mock APIs http://localhost:8000/docs, backend http://localhost:8100/docs.
Containers: `docker compose up --build` (set `API_KEY` and `MOCK_API_KEY` in `.env`), then open http://localhost:5173 (production web app served by nginx).

### Technician Assistant: Ollama + LangGraph + FAISS

The `/technician` page uses a local LangGraph workflow, FAISS SOP retrieval and Ollama's local OpenAI-compatible API:

```powershell
# Install Ollama from https://ollama.com/download/windows, then download a local model:
ollama pull llama3.2:3b
# .env.example selects Ollama and llama3.2:3b by default. Override OLLAMA_MODEL if desired.
python scripts\build_llm_faiss.py
.\scripts\start_all.ps1
```

The baseline FAISS index contains SOP chunks and is stored in `backend/data/faiss_technician`. At query time LangGraph retrieves
eligible, machine-model-matching SOP chunks, re-validates their approval age and status, and sends approved managed-knowledge
matches to the local Ollama model. High-voltage/confined-space requests are refused before retrieval. Ollama runs locally and requires no API key;
`OLLAMA_API_KEY` is a placeholder for its OpenAI-compatible client. No LangGraph Platform API key is needed.
To use LM Studio instead, set `TECHNICIAN_LLM_PROVIDER=lmstudio` and provide `LMSTUDIO_BASE_URL` and `LMSTUDIO_MODEL`.
If Ollama or the FAISS index is unavailable,
the existing R3 RAG implementation remains the fallback.
Agent Manager query-cost monitoring records each completed model call. It uses provider token counts when
available, otherwise estimates tokens from UTF-8 prompt/answer bytes, and applies the configurable
`LLM_INPUT_COST_INR_PER_1M_TOKENS` / `LLM_OUTPUT_COST_INR_PER_1M_TOKENS` assumptions (defaults: ₹20 / ₹60).
These are model-equivalent estimates, not a local inference bill or energy measurement. Cost records retain token
counts, not prompt/answer text; separate technician audit traces follow their existing retention behavior.

### Document repository and RAG management

Open **Knowledge & RAG** from the app navigation. Uploaders, approvers, and ingestion managers follow the role matrix in
[`docs/roles_and_permissions.md`](docs/roles_and_permissions.md). Documents remain pending until the designated human approver
reviews them. Only approved versions can be ingested; the IT/OT Admin manages maintenance-document indexing, while the
Agent Manager ingests Product-Owner-approved agent configuration and can test retrieval.

Uploaded files and extracted text are stored under `KNOWLEDGE_DIR` (default `backend/data/knowledge`); Docker persists it
in the existing `appdata` volume. The managed FAISS index supplements the shipped R3 baseline and is used by diagnosis
retrieval and the Technician Assistant. Agent configuration is JSON with bounded `retrieval_k` (1–10), `response_style`
(`concise`, `detailed`, or `step_by_step`), and optional presentation-only `prompt_addendum` selected from a fixed safe allowlist.
The fixed assistant safety policy is not configurable.

Supported maintenance uploads are PDF, DOCX, TXT, CSV, and Markdown (25 MB maximum); agent configuration is JSON.
The backend image installs Tesseract for scanned-PDF OCR. Local Windows runs need the Tesseract executable installed
separately; the page reports when OCR is unavailable and ingestion fails with an explicit reason.

The Technician Assistant also accepts microphone queries. Select the microphone button to record (up to 60 seconds);
audio is transcribed locally with Faster-Whisper (`WHISPER_MODEL=base` by default). The recognized text is shown in the
editable question field before the same LangGraph, approved-SOP FAISS retrieval and safety checks used for typed
questions begin. **Stop search** cancels the active browser request and leaves the transcript editable. The Whisper
model downloads on the first voice query. Replies are read aloud by the device's available speech voice by default;
use **Spoken replies** to toggle that behavior. Text queries remain available and unchanged.

Reset / seed for a demo: `python scripts/reset_demo.py` (full reset) or `python scripts/reset_demo.py A` (reset + load scenario A).

Tests (start the instructor mock API themselves on port 8765):

```powershell
.\.venv\Scripts\python -m pytest tests -q
```

### CI/CD (`.github/workflows/ci-cd.yml`)

Runs on every push and pull request (and on demand from the Actions tab):

| Stage | What it does |
|---|---|
| **Backend tests** | Python 3.11; the full test suite, which starts the unmodified instructor mock API with a test key. |
| **Frontend build** | Node 22; type check and production build. The built site is kept as the `web-app-dist` artifact. |
| **Images + smoke test** | Builds the three containers (instructor mock API, backend, nginx web app), starts the stack with `docker compose`, and requires `scripts/health_check.py` to report `RESULT: READY` and the web app and API to answer through nginx. |
| **Release bundle (deploy)** | On pushes to `main` only, after everything above passed: publishes `vantara-release-<commit>` as a run artifact (built web app, `docker-compose.yml`, `nginx.conf`, `VERSION.txt`, smoke-test report), kept 30 days. Download it from the run's page in the Actions tab. |

Deploy on any Docker host from the bundle's commit: check out that commit, set `API_KEY` and `MOCK_API_KEY`, then `docker compose up -d --build`. Images are not pushed to a container registry: private package storage on the free GitHub plan (~500 MB) cannot hold them, and public images would expose the private code and the instructor data. The stages are gated: the bundle is only published if tests, the frontend build and the smoke test pass.

---

## Repository

```
provided/          instructor data pack + mock API, UNMODIFIED (mock_api/, data/, Dockerfile, README.md)
backend/app/
  config.py        env (.env) + runtime-tunable assumptions (thresholds, retries, notice targets)
  db.py            SQLite: workflows, workflow_events, approvals, action_records (idempotency), offline_queue, app_settings
  trace.py         trace/audit events + structured JSON logs (secrets scrubbed)
  adapters/
    enterprise/    typed mock-API adapters: historian (+P2 edge fallback), cmms, planning, inventory, suppliers, procurement, admin
                   base.py: auth header, timeouts, 1s/2s/4s read retries, error translation (DependencyError / ApiError)
    ml.py          ML adapter contract (R2) + STUB baseline z-score scorer
    rag.py         Diagnosis/RAG adapter contract (R3) + STUB keyword retrieval diagnosis
  documents.py     STUB document index (pypdf text, section chunks, HV/confined flags, injection-line stripping)
  sensors.py       minimal unit normalisation + data-quality checks (STUB for R3's pipeline)
  rules/           deterministic rules: sop.py (eligibility), safety.py (gate, HV/confined), thresholds.py (confidence, PR limit), policy.py (roles, gates, control matrix)
  agents/          diagnosis, work_order, scheduling, spares, procurement, technician (read + draft only)
  approvals.py     human approval engine (backend role enforcement, expiry)
  action_layer.py  ONLY write path: schema, approval/role/SOP re-validation, idempotency, reconcile, confirm, queue
  orchestrator.py  explicit deterministic state graph, one state per maintenance event, max-step cap
  offline_queue.py Plant 2 / dependency-outage queue: revalidate, dedupe, replay, resume
  runtime.py       background workflow execution + poller (P2 link changes, queue replay)
  fleet.py         fleet ML scan at the current simulation clock
  api/             FastAPI routes (see below)
frontend/          React + TypeScript + Vite, 13 pages; Dockerfile + nginx.conf for the production web image
tests/             unit, guardrail, integration (against the real mock API)
.github/workflows/ ci-cd.yml: tests, frontend build, container smoke test, publish to GitHub Container Registry
docker-compose.yml full stack in containers (also what CI/CD smoke-tests)
scripts/           start_all, reset_demo, health_check, eval_ml_baseline, eval_parts, demo_cli
docs/              implementation package specs (source priority, architecture, contracts, guardrails...)
```

UI/UX: the interface follows `docs/design/UI_UX_DESIGN_SPEC.md` (tokens, components, light/dark, motion choreography, accessibility). Design system lives in `frontend/src/design/` (tokens.css, motion.ts) and `frontend/src/components/` (motion primitives, overlays, controls, logo). Every element animates on enter, exit and change; `prefers-reduced-motion` disables movement.

Frontend routes: Operations Overview · Machines · Machine detail · Active Workflows · Workflow detail (timeline, diagnosis & evidence, safety gate, work order, planning, spares & procurement, approvals, actions & queue) · Maintenance Planning · Work Orders · Spares & Inventory · Procurement · Approvals · Technician Assistant · Knowledge & RAG · Observability · Audit Trail · Demo / Failure Lab · Settings / Integrations.

Backend API: `/api/dashboard`, `/api/machines[/{id}[/sensors]]`, `/api/workflows[/{id}[/events|/resume|/cancel]]`, `/api/approvals[/{id}/decision]`, `/api/work-orders`, `/api/planning/{machine}`, `/api/spares/{machine}`, `/api/procurement`, `/api/technician/ask`, `/api/knowledge` (upload, download, approve/reject, ingest, retrieval test), `/api/observability/summary`, `/api/audit`, `/api/integrations/health`, `/api/demo/{state,reset,clock,chaos,scenario/{key}}`, `/api/settings`, `/api/queue`.

---

## Workflow graph (same graph for happy and exception paths)

```
LOAD_CONTEXT → DATA_QUALITY ─(stale/frozen)→ FAILED_SAFE
             → ML_SCORE ─(ML down)→ FAILED_SAFE
             → RISK_GATE ─(not actionable)→ MONITORING_ONLY
                         ─(Plant 2 offline)→ local alert + QUEUED_OFFLINE (diagnosis deferred)
             → DIAGNOSIS ─(RAG down)→ HELD_DEPENDENCY
             → CONFIDENCE_GATE  ≥0.80 continue · 0.60–0.79 Maintenance Manager review · <0.60 ESCALATED
             → SAFETY_GATE  PASS · HUMAN_SAFETY_APPROVAL (EHS) · REFUSE_EHS_ESCALATION → SAFETY_BLOCKED · NO_VALID_SOP → ESCALATED
             → WO_DRAFT (Action Layer: CMMS DRAFT) → WO_APPROVAL (Maintenance Manager) → WO_RELEASE (Action Layer)
             → SCHEDULING (Planning windows, no-load first) → PLANNER_GATE (Planner; P1-CRITICAL override → VP Manufacturing)
             → SPARES (reserve local / inter-plant transfer)  → PROCUREMENT (quotes, deterministic amount, PR)
             → PR_APPROVAL (> ₹2,00,000 → Procurement Manager) → FINALIZE (schedule WO, readiness check) → READY_FOR_MAINTENANCE
```

Any read dependency failure → `HELD_DEPENDENCY` (nothing assumed, resumable). Write failures (timeouts / 5xx) are reconciled, retried with the same idempotency key, then queued — never reported as success.

## Demo scenarios (Demo / Failure Lab → Load, then start the workflow on the machine page)

| Key | Scenario | Machine / clock | What happens (computed live) |
|---|---|---|---|
| A | VMC servo overheat | P2-VMC-02 @ 2026-10-16 06:00 | HIGH temperature trend → SERVO_DRIVE_OVERHEAT (0.81) → SOP-VMC-002 v2.0 → parts SP-KES-FAN-120 + SP-KES-FLT-CAB; fan replacement is inside the HV drive cabinet → EHS approval, steps withheld → WO → window → reserve → READY |
| B | Procurement > ₹2 lakh | P2-IMM-02 @ 2026-02-05 08:00 | HYDRAULIC_PUMP_WEAR → SOP-IMM-002 v2.0 (stored energy → EHS) → pump zero stock in all plants → supplier choice → PR > ₹2,00,000 → Procurement Manager → RELEASED |
| C | Outdated SOP curveball | P2-IMM-01 @ default now 2026-11-14 | live hydraulic signature; SOP-IMM-002 v2.0 > 12 months old, v3 DRAFT → NO VALID CURRENT SOP → no WO, escalated |
| D | Plant 2 offline | P2-VMC-02 + plant2_cloud=offline | edge historian + local score + local alert; diagnosis / CMMS writes queued; set online → replay, dedupe, continue |
| E | P1-CRITICAL conflict | P2-VMC-02 @ 2026-10-16 05:00, requested start 06:00 | Planner rejects (P1-CRITICAL OEM-B) with counter-proposals → Planner picks one, or requests override → VP Manufacturing |
| F | Supplier API down | scenario B clock + /suppliers 100% errors | procurement routing held, nothing assumed; clear chaos → resume |

`python scripts/demo_cli.py start P2-VMC-02` / `approve <workflow>` drive the same flows from a terminal (backup for the live demo).

## Honest status of teammate components (STUBS behind stable contracts)

| Component | Owner | Current implementation | Replace by |
|---|---|---|---|
| ML anomaly model | R2 Rajeev | `STUB-baseline-zscore-0.1`: recent 12 h running mean vs 14-day baseline per signal | `ML_ADAPTER=http` + `ML_SERVICE_URL` (POST /score → contract in docs/04), or register in `adapters/ml.py` |
| Diagnosis / RAG | R3 | **Integrated:** R3 handoff `rag-v1`, vendored unchanged in `integrations/r3_rag` (TF-IDF retrieval over OCR'd SOPs/manuals/repair history, code-enforced SOP filter, status routing). No LLM. Falls back to `STUB-keyword-rag-0.1` if it cannot load (shown in Settings → Integrations) | `RAG_ADAPTER=r3` (default) · `stub` · `http` |
| OCR / ingestion | R3 | Done by R3 (Tesseract, OCR confidence cut-off 85). The shipped index is used; rebuilding it needs `pymupdf`, `pytesseract` and Tesseract | R3 rebuild: `python -m ingest.build_index` inside `integrations/r3_rag` |
| Sensor cleaning | R3 Muhammed | °F→°C normalisation, stale/frozen/duplicate/gap checks | R3 pipeline behind `sensors.py` |
| Guardrail matrix | R5 Nisha | implementation default in `rules/policy.py` (shown on Settings) | final matrix |
| Business KPIs / ROI | R1 Nazli | Deck success targets shown as a scorecard (Observability; business outcomes on the VP / Plant Head desk) with baselines recomputed from the data; costs from R2; value and payback marked illustrative | signed-off KPI definitions and R1's ROI model |

### R3 RAG integration notes

- `backend/app/adapters/r3_rag.py` loads R3 in-process and maps its `DiagnosisResponseBaseModel` / `TechnicianAnswerBaseModel` onto our contracts. `integrations/r3_rag` is kept byte-identical to the handoff, so a new handoff is a drop-in replacement.
- **Routing follows R3's `status`**, because R3's `confidence` is a share of weighted repair history (its own scale, threshold 0.5), not our 0.80 / 0.60 scale: `OK` → continue, `LOW_CONFIDENCE` → Maintenance Manager review, `NO_VALID_SOP` → our safety gate escalates, `ESCALATE_RESTRICTED` → refused + EHS, `ERROR` → workflow held.
- **R4 parts validation** (`rules/parts.py`, all adapters): a proposed part is kept only if used in ≥ 30 % of similar repairs or named in a technician section of the eligible SOP; drops are recorded with the reason. R3 proposes every catalogue part for the failure mode — e.g. scenario A also gets the servo motor and servo drive, which no similar repair used; both are dropped.
- R4's own SOP rule and safety gate still re-check every R3 output, and R4's restricted-question check runs before R3's.
- Open items for R3: evidence-based parts, confidence semantics, `sop` missing on `LOW_CONFIDENCE`, partial-HV safety class, technician answers sometimes quote a non-procedural section, pinned build versions, Hit@5 0.875 vs 0.90 target, Hinglish case.

The orchestration graph does not change when a stub is replaced. Stubs are labelled `STUB` in code, logs, workflow state (`stubs_in_use`) and the UI.

## Measured results (do not overstate)

`scripts/eval_ml_baseline.py` back-tests the stub scorer on all 35 labelled failures (vectorised replica, 120/120 spot-check agreement with the live adapter):

- **≥24 h early detection: 16/35 = 45.7 % — target ≥ 70 % is NOT met.**
- Slow-wear (spindle bearing / hydraulic pump) failures detected ≥24 h early: 16/18.
- Recall within 72 h: 68.6 %. False-positive rate: 0.06 % of ~280k healthy machine-hours. Alert-episode precision: 26 %.

Against the team deck's success slide (pilot = IMM + VMC, labelled year Nov 2025 – Oct 2026):

- **Pilot lost hours flagged ≥ 24 h early: 199.9 of 313.4 h = 64 % — deck target ≥ 60 % is met** (10 of 23 pilot failures).
- **Alerts that are real (failure within 7 days): 21/52 pilot alert episodes = 40 % — deck target ≥ 65 % is NOT met.**
- Same stand-in score at R2's HIGH threshold 0.85: 57 % of pilot lost hours (misses 60 %), 74 % of alerts real (meets 65 %). Neither threshold meets both targets.
- R2's own model, as reported by R2 (chronological 70/30 split): 1 of 5 test failures flagged ≥ 24 h early = 20 %; hourly precision 6.94 %, recall 12.3 %. Recorded in `backend/eval/r2_model_eval.json`, not re-run here.
- Business baseline (recomputed, `backend/eval/success_baseline.json`): 23 unplanned failures, 313.4 lost hours, 141,781 running hours, MTBF 6,164 h, MTTR 13.6 h, failure cost ₹12.92 Cr — matching the deck. Business targets (≤ 15 failures, MTBF ≥ 9,450 h, MTTR ≤ 11.6 h, ≤ 188 lost hours, availability ≥ 92.8 %) are measured from go-live.
- Costs (R2): build ₹40–80 L (base ₹60 L), running ₹15–30 L a year (base ₹22 L), Azure, ≤ ₹200 per alert. Hitting the lost-hours target is worth about ₹5.2 Cr a year at the pilot's own downtime cost per hour (illustrative; R1 owns the ROI).

This is consistent with the presentation's finding that the current sensor set puts the 70 % target at risk; the Observability page always shows the measured value. RAG metrics come from R3's own evaluation (34 labelled cases, 33 passed): Hit@5 0.875 (below the 0.90 target), current-SOP citation 1.0, citation correctness 1.0, restricted-content leakage 0, escalation recall 1.0. Model-match retrieval as a separate metric and P95 retrieval latency are still "not measured".

`scripts/eval_parts.py` measures the **correct parts ≥ 90 %** target: it replays the app's own diagnosis (R3 RAG + R4 parts validation) 24 h before every labelled failure and compares the recommended parts with the parts used on that failure's real work order. 18 of the 35 work orders record no parts in the instructor log, so 17 are scored:

- **Exact part set: 0/17 = 0 % — target ≥ 90 % is NOT met.**
- Only 6 of the 17 get a parts recommendation 24 h ahead (the rest escalate for human diagnosis). Of those: precision 90 %, recall 53 %; 5 of 6 miss only the grease or hydraulic oil the technicians also used. Failure mode correct in 5 of 6.

Other success gates, as implemented and tested: current-SOP citation in work orders is re-checked live (Observability); HV / confined-space procedural steps are never emitted (tests/test_safety.py); PR > ₹2 lakh cannot be released without the Procurement Manager (backend + mock API, tests); no machine-control code path exists (AST test).

## Key decisions & assumptions (configurable on Settings unless marked policy)

- Anomaly thresholds per model: the stand-in uses MEDIUM ≥ 0.45 / HIGH ≥ 0.70 (calibrated to its own score); R2's model uses R2's `score.py` thresholds MEDIUM ≥ 0.55 / HIGH ≥ 0.85, applied by the app to R2's anomaly score when `ML_ADAPTER=http`. Both pairs are on Settings.
- Confidence thresholds 0.80 / 0.60, actionable risk = HIGH, planner notice 48 h, procurement notice 7 days, approval expiry 72 h, max 40 orchestrator steps, 3 read retries (1 s, 2 s, 4 s), stale feed > 3 h.
- Policy constants (not UI-editable): PR approval limit ₹2,00,000; SOP validity 12 months from approval date vs the **simulation clock**.
- Safety-sensitive work (stored hydraulic energy, partial HV scope) requires EHS approval before a WO is drafted; if *all* recommended work is HV/confined-space the workflow is refused and escalated.
- Conditional parts ("replace the cartridge instead if the shaft is damaged") are only included when repair history supports them.
- Plant 2 offline: the app treats writes for Plant 2 machines and cloud diagnosis as deferred; queued items are revalidated (approval still valid, SOP still eligible, deduplicated) before replay.
- Planned repair duration estimate = 60 % of median historical breakdown repair time (assumption, shown on the WO).
- Sign-in is a demo, **not production IAM**. Standard demo roles use the client-side account list; Agent Manager is checked by the backend using a local-only `AGENT_MANAGER_PASSWORD` from `.env` (never commit the real value). Role headers remain spoofable. See [docs/roles_and_permissions.md](docs/roles_and_permissions.md). Failure Lab: Product Owner / IT/OT Admin; thresholds and curveball switch: Product Owner only.
- Technician names are dropped / masked before model calls. The Technician Assistant uses the configured local Ollama/LM Studio model with LangGraph + FAISS when available; the existing R3 retrieval path remains the fallback.
- Approver names are recorded in the CMMS `approved_by` field and audit trail.

## AI assistance declaration

The application code was written by an AI coding assistant, Claude Code, which also made most of the technical decisions in it (for example the plain-Python state graph, the single Action Layer write path with idempotency keys, the deterministic safety gate, SQLite for the pilot and the CI/CD pipeline). It worked from the team's implementation package, and its design decisions follow `docs/00_SOURCE_PRIORITY_AND_RULES.md`. R4 directed the work and checked the results.

Not written or decided by Claude Code:

- **R2:** the ML model, its anomaly thresholds (0.55 / 0.85) and the cost figures. The app's z-score scorer is a clearly marked stand-in until R2's model is connected.
- **R3:** the retrieval, OCR and SOP-eligibility filter in `integrations/r3_rag`, used unchanged.
- **R1:** the success targets and KPI definitions.
- **Instructor:** the mock enterprise APIs and data in `provided/`, used unchanged.

The team remains responsible for reviewing the code and for the final model, RAG, guardrail and KPI components listed above.
