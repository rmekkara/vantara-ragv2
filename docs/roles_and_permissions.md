# Login roles and permissions

Source: the team's role table (supplied 2026-11-23). This is the single reference for who signs in as what,
what each role can see, what it can do and what it cannot do. The backend enforces every row
(`backend/app/rules/policy.py`, `backend/app/api/deps.py`); the frontend uses the same list
(`frontend/src/roles.ts`) only to hide pages and buttons.

**Sign-in is a demo:** standard roles use the demo login accounts; Agent Manager uses a password
checked by the backend from the local-only `AGENT_MANAGER_PASSWORD` setting. After sign-in the app
sets `X-Demo-Role`, `X-Demo-User`, `X-Demo-Plant` and `X-Demo-Crew` headers. These headers are
spoofable: this is capstone role simulation, not production identity and access management. Never
use the demo password or auth flow for a deployed production service.

The Agent Manager demo user ID is `agentmanager`. Set its password in the ignored local `.env` file
as `AGENT_MANAGER_PASSWORD=...`; `.env.example` intentionally leaves the value empty.

## The table

| Login role | Who | Can see | Can do | Can't do |
|---|---|---|---|---|
| Technician | Technicians | Their assigned work orders; approved SOPs for their plant | Ask the assistant, upload repair logs, update job progress, close steps | Release work orders, approve documents, raise purchases, see costs |
| Shift Supervisor | Shift supervisors | Planned jobs and windows for their shift and plant | Confirm machine handover and return | Approve windows or work orders |
| Maintenance Manager | Plant maintenance managers | Alerts, diagnoses, work orders and maintenance knowledge for their plant | Release work orders, upload maintenance knowledge and repair logs, approve OEM manuals / repair logs / technical guides, reassign, handle low-confidence cases | Approve purchases over ₹2 lakh |
| Production Planner | Planners | Proposed windows; production plan | Confirm, hold or reject windows | Override critical-order clashes |
| Procurement Manager | Procurement | Parts forecasts, stock, purchase requests | Approve purchase requests over ₹2 lakh | Change work orders |
| EHS Approver | EHS Head (and plant EHS) | Safety-flagged jobs, refusals, audit trail and SOPs | Approve safety work and maintenance SOPs; upload and approve Safety / LOTO SOPs; manage which SOPs count as approved | Release non-safety work orders |
| Executive (approver + viewer) | VP Manufacturing; Plant Heads view-only | Results dashboard, all plants | VP only: approve critical-order overrides | Day-to-day actions |
| Product Owner / Admin | The ops owner, still to be named | Model health, drift, agent cost, logs and agent configuration proposals | Approve agent prompt / retrieval configuration and tune alert thresholds | Approve business actions (keeps duties separate) |
| Agent Manager | Agent governance and operations | Human handoffs, safety controls, model health, traces, ROI and knowledge index | Upload and ingest approved agent configuration; validate retrieval quality; review guardrails, evaluations, escalations, and incidents | Approve agent configuration or business actions |
| IT/OT Admin | OT/IT team | Infrastructure, connections, system health and approved document repository | Ingest approved maintenance knowledge; manage integrations, secrets, network and indexing | Approve documents or business decisions |

The Executive row is two login buttons: **VP Manufacturing** and **Plant Head**.

## How the app implements it

| Role | Scope | Pages | Home desk | Enforced actions |
|---|---|---|---|---|
| Technician | Own plant + crew (A/B) | Home, Work Orders, Technician Assistant, Knowledge & RAG | My jobs: job cards for the crew | Upload repair logs for Maintenance Manager review; tick steps and close jobs only for their crew, only after handover. Machine lists hide downtime cost. Procurement, planning, spares and workflows return 403. |
| Shift Supervisor | Own plant | Home, Machines, Planning, Work Orders | Shift handover: job cards + shift loading | Hand machine over (CMMS → IN_PROGRESS) and return it to production (workflow → COMPLETED). Cannot decide any approval. |
| Maintenance Manager | Own plant | Home, Machines, Workflows, Approvals, Planning, Work Orders, Spares, Technician Assistant, Knowledge & RAG | Floor map, planned jobs, decision queue | Start/cancel workflows, handle low-confidence review, human diagnosis, work-order release, reassign crews; upload maintenance SOPs, OEM Manuals, repair logs, and technical guides; approve the latter three categories. PR approval returns 403. |
| Production Planner | All plants | Home, Machines, Workflows, Approvals, Planning | Shift loading, booked windows, queue | Planner decision (accept, counter-proposal, request override). The P1 override itself goes to the VP. |
| Procurement Manager | All plants | Home, Approvals, Spares, Procurement | Requisitions, queue | PR approval above ₹2 lakh. Cannot start, cancel or release work orders. |
| EHS Approver | All plants | Home, Workflows, Approvals, Technician Assistant, Audit Trail, Knowledge & RAG | Safety desk: SOP list with withdraw / reinstate, recent refusals, queue | Safety approval, EHS and no-valid-SOP escalations, approve Maintenance SOPs, upload and approve Safety / LOTO SOPs, withdraw or reinstate an approved SOP version. |
| VP Manufacturing | All plants | Home, Machines, Workflows, Approvals, Observability | Results: KPIs and all plants, queue | P1-critical override only. |
| Plant Head | All plants | Home, Machines, Workflows, Observability | Results (view only) | No decisions. Approvals list returns 403. |
| Product Owner | All plants | Home, Machines, Observability, Audit Trail, Failure Lab, Settings, Knowledge & RAG | Model health: back-test, fleet risk, agent latency and cost | Approve agent prompt / retrieval configuration. Tune thresholds (Settings), curveball switch, re-score the fleet, failure drills. Cannot decide business approvals. |
| Agent Manager | All plants | Home, Agent Manager, Workflows, Approvals (read-only), Technician Assistant, Observability, Audit Trail, Settings (read-only), Knowledge & RAG | Agent governance and incident review | Inspect handoffs and policies; upload and ingest approved agent configuration, validate retrieval quality, review traces and evaluations. Cannot approve agent configuration, business actions or change runtime settings. |
| IT/OT Admin | All plants | Home, Observability, Failure Lab, Settings, Knowledge & RAG | System health: connections, edge queue | Ingest approved documents, maintain the index; failure drills (chaos, Plant 2 offline), resume held workflows, process the offline queue. Cannot approve documents, switch curveball rules or change thresholds. |

### Document and RAG lifecycle

The **Knowledge & RAG** page applies this policy in the API, not only in the UI:

| Document type | Uploaders | Approver | RAG ingestion manager |
|---|---|---|---|
| Maintenance SOPs | Maintenance Manager | EHS Approver | IT/OT Admin |
| OEM Manuals | Maintenance Manager | Maintenance Manager | IT/OT Admin |
| Repair Logs | Technician / Maintenance Manager | Maintenance Manager | IT/OT Admin |
| Safety / LOTO SOPs | EHS Approver | EHS Approver | IT/OT Admin |
| Equipment Technical Guides | Maintenance Manager | Maintenance Manager | IT/OT Admin |
| Agent prompts / retrieval configuration | Agent Manager | Product Owner | Agent Manager |

Documents are stored under the server's `KNOWLEDGE_DIR` (default `backend/data/knowledge`), reviewed with version and actor audit records, and extracted only after approval. IT/OT Admin ingests approved maintenance content into the persistent FAISS index; the Agent Manager can run retrieval checks. Approved uploaded SOPs are added to the diagnosis document catalog and Technician Assistant retrieval. Agent configuration is validated JSON (`retrieval_k` 1–10, `response_style`, and optional `prompt_addendum` from a fixed presentation-only allowlist); it is activated only after Product Owner approval and Agent Manager ingestion. Fixed safety constraints remain code-managed.

Supported uploads: PDF, DOCX, TXT, CSV, and Markdown; agent configuration is JSON. Files are limited to 25 MB. Scanned PDFs require `pymupdf`, `pytesseract`, Pillow, and the Tesseract executable; the backend container installs Tesseract and reports OCR readiness. Local Windows deployments must install Tesseract separately. The demo role headers remain spoofable and are not production IAM.

### Job lifecycle (new)

After a workflow reaches READY_FOR_MAINTENANCE it carries a job, assigned to the plant's crew A by default:

`PLANNED` → Shift Supervisor hands machine over → `HANDED_OVER` → Technician ticks steps → `IN_PROGRESS`
→ Technician closes (all steps ticked) → `CLOSED` → Shift Supervisor returns machine → `RETURNED` (workflow `COMPLETED`).

CMMS status changes (IN_PROGRESS, COMPLETED) go through the Action Layer as a new `CMMS_STATUS` action, with
idempotency keys, confirmation and offline queueing like every other write. A planned job keeps the machine
busy: no second workflow can start on it until it is back in production.

## What is honest to say about it

- **Retraining:** the ML scorer is still R2's stub. "Trigger retraining" is a *Re-score fleet* button that re-runs
  the current model; real retraining belongs to R2's pipeline. Drift is not measured yet and the app says so.
- **Manage users:** there is no user store in a demo sign-in. Settings shows a read-only *Roles and access*
  table; in production, users and roles come from the plant identity provider.
- **Agent Manager gaps:** live drift, an LLM golden-query suite, shadow/A-B
  promotion, GPU seconds, actual local inference spend and realized workflow ROI are not implemented or
  measured. Per-query token counts use provider usage when available and otherwise an explicitly estimated
  UTF-8 byte count; estimated costs use configurable assumed INR rates, not a local Ollama/LM Studio bill.
  Cost records retain token counts only; separate audit traces follow their existing retention behavior.
  Its password is configured locally through `AGENT_MANAGER_PASSWORD`; it must not be committed.
- **Secrets:** the API key lives only in the server's `.env` and never reaches the browser; IT/OT manages it on the server.

## Differences from R5's trust and guardrails pack (to settle with Nisha)

1. **P1-critical override.** This table gives it to the **VP Manufacturing alone**. Nisha's R5 matrix has a
   dual approval (Shift Supervisor + Maintenance Manager). The app follows this table.
2. **Shift Supervisor.** R5 lists the supervisor as an approver; this table says supervisors confirm handover
   and return but **cannot approve** windows or work orders. The app follows this table.
3. **Product Owner vs. Admin.** The earlier build had one "Admin" demo role that could do both business-rule
   changes and drills. It is now split: Product Owner (thresholds, curveball, model) and IT/OT Admin
   (integrations, drills), and neither can approve business actions.
