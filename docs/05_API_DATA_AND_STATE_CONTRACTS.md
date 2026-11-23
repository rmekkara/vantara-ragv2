# API, Data and State Contracts

## Supplied mock API

Base URL:
`http://localhost:8000`

Authentication:
Header `X-API-Key`
Default local key from the instructor README exists for development, but application code must read it from `.env` and never commit secrets.

## Simulation clock
Default data-pack "now":
Sat 14 Nov 2026, 08:00 IST.

Use `/admin/clock` to replay labelled failures.

The frontend should display the simulation clock because it affects:
- Historian readings
- SOP 12-month validity
- weekend Plant 2 connectivity
- schedule context

## Historian
Read only.

Required adapter capabilities:
- list machines
- get latest
- get readings window
- surface data quality / stale state
- use Plant 2 edge endpoint in degraded mode

Do not expose any machine-control write.

## Plant 2 edge
Use the supplied Plant 2 edge Historian endpoint when cloud connectivity is unavailable.

## CMMS
Capabilities:
- query WOs
- create DRAFT WO
- release/update WO with approval

Application rule:
CMMS structure validation is not enough.
Our app must validate:
- current eligible SOP
- machine/model match
- safety
- parts
before release.

## Production Planning
Capabilities:
- get schedule
- find windows
- maintenance request
- counter-proposal / hold / reject
- P1-CRITICAL conflict needs required approval according to mock behavior

Application should prefer no-load windows where possible.

## Inventory
Capabilities:
- search compatible parts
- part detail
- reserve
- release reservation
- transfer between plants

Do not reserve/transfer outside Action Layer.

## Supplier
Capabilities:
- list suppliers
- lead-time/quote lookup

Ranking should show:
- preferred vs alternate
- lead time
- express option
- price
- on-time %

Do not let an LLM calculate the purchase amount.

## Procurement
Capabilities:
- create requisition
- list
- decision

Application rule:
value > INR 200,000 -> approval required
Procurement Manager only.

## Admin/demo
Capabilities:
- clock
- chaos
- audit
- reset

Expose them only in Demo/Admin UI.

## Chaos scenarios
Support:
- timeout rate
- error rate
- target service
- latency
- stale feed
- Plant 2 cloud offline/weekend

## Internal app API

Recommended frontend-facing routes:

GET `/api/dashboard`
GET `/api/machines`
GET `/api/machines/{machine_id}`
GET `/api/machines/{machine_id}/sensors`
POST `/api/workflows`
GET `/api/workflows`
GET `/api/workflows/{workflow_id}`
GET `/api/workflows/{workflow_id}/events`
POST `/api/workflows/{workflow_id}/resume`
GET `/api/approvals`
POST `/api/approvals/{approval_id}/decision`
GET `/api/work-orders`
GET `/api/planning/{machine_id}`
GET `/api/spares/{machine_id}`
GET `/api/procurement`
POST `/api/technician/ask`
GET `/api/observability/summary`
GET `/api/audit`
GET `/api/integrations/health`
POST `/api/demo/reset`
POST `/api/demo/clock`
POST `/api/demo/chaos`

## Idempotency
Every write request generated from a workflow must include a stable idempotency key, for example:

`{workflow_id}:{action_type}:{logical_action_version}`

Retries must reuse the same key.

## Persistence tables

Suggested:
- workflows
- workflow_events
- approvals
- action_records
- offline_queue
- idempotency_records
- app_settings
- optional cached_machine_state

Do not duplicate the entire instructor dataset in SQLite unless needed.
Read source operational data through the provided API.
