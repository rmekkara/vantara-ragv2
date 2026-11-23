# Implementation Plan

Build in this order. Do not start with visual polish.

## Milestone 0 - Repository and source preservation
- create repo
- `provided/` contains unmodified instructor mock API/data
- add `.gitignore`
- add `.env.example`
- add README
- confirm API runs
- confirm Swagger
- test all critical endpoints manually

## Milestone 1 - App shell
Frontend:
- React/TS/Vite
- router
- sidebar
- top context bar
- error boundary
- API client

Backend:
- FastAPI
- config
- mock API adapter
- health route
- SQLite
- workflow tables
- trace tables

Output:
browser can list machines from the supplied API.

## Milestone 2 - Fleet and machine detail
- machine table
- filters
- machine detail
- latest sensors
- charts
- simulation clock
- stale/unit state

Output:
real instructor data visible in web UI.

## Milestone 3 - Workflow backbone
- WorkflowState
- state persistence
- workflow create/read
- event timeline
- orchestrator graph
- stub ML adapter
- stub RAG adapter

Output:
start a workflow and see state progression.

## Milestone 4 - Real external adapters
- Historian
- Planning
- Inventory
- Supplier
- CMMS
- Procurement
- Admin/chaos
- Edge P2

Output:
typed adapters with integration tests.

## Milestone 5 - Diagnosis + safety
- RAG adapter
- source display
- confidence routing
- SOP validity
- machine-model check
- restricted-work block
- no-valid-SOP escalation

Output:
workflow cannot progress on unsafe/unsupported evidence.

## Milestone 6 - Work order
- work-order drafting
- DRAFT create
- Maintenance Manager approval
- release through Action Layer
- idempotency

Output:
approved DRAFT -> RELEASED, no bypass.

## Milestone 7 - Scheduling
- window lookup
- no-load preference
- conflict path
- counter-proposals
- Planner decision
- P1-CRITICAL VP gate

Output:
no autonomous production override.

## Milestone 8 - Spares
- compatible parts
- local stock
- reserve
- other-plant stock
- transfer
- failure behavior

Output:
correct part path is visible and auditable.

## Milestone 9 - Procurement
- supplier comparison
- PR draft
- deterministic amount
- >2L gate
- Procurement Manager decision
- idempotent create

Output:
real approval pause/resume.

## Milestone 10 - Technician Assistant
- machine context
- RAG question
- source panel
- simple wording
- optional Hindi/simple mode
- refusal/no-SOP behavior

## Milestone 11 - Edge/degraded
- Plant 2 offline detection
- local/edge mode
- offline queue
- reconnect
- revalidate/dedupe
- continue

## Milestone 12 - Reliability
- retry/backoff
- timeouts
- max steps
- dependency state
- queue writes
- never fake confirmed actions

## Milestone 13 - Observability
- traces
- dashboard
- dependency health
- agent metrics
- cost
- audit table
- ML/RAG metrics integration

## Milestone 14 - Failure Lab
- reset
- clock
- chaos
- stale feed
- P2 offline
- clear active-failure banner

## Milestone 15 - Replace stubs
- Rajeev ML
- Nisha RAG
- Muhammed final guardrail config
- Nazli final KPI/business labels

No graph rewrite should be needed.

## Milestone 16 - Testing
- unit
- integration
- guardrail
- evaluation
- parts accuracy
- offline
- mentor-change-input test

## Milestone 17 - Demo freeze
- seed/replay scenarios
- reset script
- health-check script
- one-command start if possible
- README
- backup video
