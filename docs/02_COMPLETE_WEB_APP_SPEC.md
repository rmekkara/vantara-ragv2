# Complete Web Application Specification

## Product name
Vantara Predictive Maintenance Operations

## Product type
Desktop-first internal manufacturing operations web application.

It is not a chatbot-first product.
The Technician Assistant is one module inside a broader operational workflow application.

## Primary users
- Plant Maintenance Manager
- Maintenance Engineer / Expert
- Shift Supervisor
- Production Planner
- EHS Head / authorized safety approver
- Procurement Manager
- Technician
- VP Manufacturing
- OT/IT support
- Demo/Admin operator

## Global layout
- left navigation
- top plant/context bar
- notification/approval indicator
- user/role selector for demo
- current simulation clock indicator
- Plant 2 connectivity indicator
- no gradients
- clean enterprise/industrial UI
- clear status hierarchy
- desktop-first, usable at 1366x768 and above
- responsive enough for tablet, but mobile is not a primary requirement

## Navigation
1. Operations Overview
2. Machines
3. Active Workflows
4. Maintenance Planning
5. Work Orders
6. Spares & Inventory
7. Procurement
8. Approvals
9. Technician Assistant
10. Observability
11. Audit Trail
12. Demo / Failure Lab
13. Settings / Integration Health

---

## 1. Operations Overview

### KPI strip
- pilot machines monitored
- active high-risk anomalies
- open predictive work orders
- pending approvals
- downtime exposure in INR
- parts shortages
- Plant 2 cloud state
- workflow success/failure rate

### Plant cards
Plant 1 / Plant 2 / Plant 3:
- machine count
- pilot machines
- high-risk machines
- active workflows
- planned maintenance
- cloud/edge status

### High-risk machine list
Fields:
- machine ID
- plant
- machine class/model
- health score
- anomaly score
- predicted failure window
- top abnormal signals
- workflow state
- CTA: Open Workflow

### Approval queue summary
- type
- count
- oldest pending
- urgent approvals

### System health
- Historian
- ML adapter
- RAG adapter
- CMMS
- Planning
- Inventory
- Supplier
- Procurement

---

## 2. Machines

### Fleet table
- machine ID
- plant
- class
- OEM/model
- line
- criticality
- downtime cost/hour
- health score
- risk
- latest sensor timestamp
- active workflow
- active work order

### Filters
- pilot / all
- plant
- IMM / VMC / TURN / GRIND
- criticality
- risk
- model
- active issue

Default view should emphasize pilot classes IMM + VMC.

---

## 3. Machine Detail

### Identity
- machine ID
- plant
- line
- model
- criticality
- downtime cost/hour

### Sensor panel
Charts:
- vibration
- temperature
- spindle/drive load
- machine state

Controls:
- last 24h / 72h / 7d / custom
- data-quality flag
- stale feed indicator
- unit normalization indicator

### ML panel
- health score
- anomaly score
- risk
- failure window
- contributing signals
- model version
- evaluated timestamp

The LLM never computes these fields.

### Maintenance history
- prior failures
- prior work orders
- similar repairs
- historical parts used
- repair duration

### Actions
- Start predictive workflow
- View active workflow
- Open Technician Assistant for this machine

---

## 4. Active Workflows

List:
- workflow ID
- trace ID
- machine
- trigger
- risk
- current stage
- waiting reason
- approval state
- created time
- elapsed time
- status

Status examples:
- ANOMALY_RECEIVED
- DIAGNOSING
- WAITING_MAINTENANCE_REVIEW
- SAFETY_BLOCKED
- WORK_ORDER_DRAFTED
- WAITING_WORK_ORDER_APPROVAL
- SCHEDULING
- WAITING_PLANNER
- CHECKING_SPARES
- WAITING_PROCUREMENT_APPROVAL
- QUEUED_OFFLINE
- READY_FOR_MAINTENANCE
- COMPLETED
- FAILED_SAFE

### Workflow detail
Display a vertical timeline:
sensor -> ML -> diagnosis -> evidence -> safety -> WO -> planning -> spares -> procurement -> approval -> action

Each node shows:
- status
- time
- latency
- agent/tool
- inputs summary
- outputs summary
- source/version
- retry count
- error if any

---

## 5. Diagnosis

Embedded in workflow detail or dedicated tab.

Display:
- likely failure
- confidence
- explanation
- current SOP
- SOP version
- approval date
- machine/model match
- evidence citations
- similar historical repairs
- recommended maintenance action
- required parts
- safety classification

### Confidence routing
Configurable default:
- >=80% continue
- 60-79% Maintenance Manager / expert review
- <60% stop automatic workflow and request human diagnosis

These thresholds are an implementation assumption and must remain configurable.

---

## 6. Safety Gate

Show deterministic checks:
- approved document?
- approved within 12 months?
- correct machine model?
- superseded?
- high-voltage?
- confined-space?
- LOTO required?
- safety-sensitive activity?

Outcomes:
- PASS
- HUMAN SAFETY APPROVAL REQUIRED
- REFUSE + EHS ESCALATION
- NO VALID SOP -> HUMAN ESCALATION

Never provide high-voltage/confined-space procedural steps.

---

## 7. Work Orders

### Draft fields
- machine
- issue
- priority
- predicted failure window
- recommended work
- required tools
- required parts
- LOTO steps
- SOP references
- estimated duration
- diagnosis confidence
- trace ID

### Lifecycle
- DRAFT
- WAITING_APPROVAL
- RELEASED
- QUEUED
- FAILED

Maintenance Manager approval is required to release a work order in the capstone workflow.

Enterprise write must go through the Action Layer.

---

## 8. Maintenance Planning

### Production schedule
- machine schedule
- shift
- order
- quantity
- customer
- order priority
- no-load windows

### Scheduling recommendation
Consider:
- failure window
- duration
- no-load windows
- production priority
- technician availability if modelled
- part availability
- desired 48-hour planner notice from synthetic interviews

### Conflict path
If proposed window conflicts:
- do not override
- generate alternatives
- compare failure risk vs production impact
- Planner confirms/rejects
- P1-CRITICAL override requires VP approval according to provided API behavior/presentation

---

## 9. Spares & Inventory

Display:
- required part
- compatible machine models
- criticality
- unit cost
- quantity
- stock by plant
- reserved quantity
- reorder/max stock
- related failure mode

Routing:
1. local stock -> reserve
2. no local stock but another plant has it -> propose/execute inter-plant transfer via Action Layer
3. no stock in any plant -> supplier lookup
4. choose procurement route

Do not assume stock when Inventory API is unavailable.

---

## 10. Procurement

### Supplier comparison
- supplier
- preferred/alternate
- lead time
- express lead time
- price
- on-time delivery
- quote validity
- warranty/preferred-supplier context when available

### PR
- part
- qty
- amount
- supplier
- requested-by workflow
- reason
- needed-by
- approval state

### Rule
If total > INR 200,000:
- PENDING_APPROVAL
- only Procurement Manager can approve

The threshold must be code-enforced.

Synthetic interview target: give Procurement about one week's notice when prediction horizon allows.

---

## 11. Approvals

Central inbox.

Approval types:
- low-confidence diagnosis -> Maintenance Manager / maintenance expert
- work-order release -> Maintenance Manager
- safety-sensitive work -> EHS / authorized safety approver
- production conflict -> Planner
- P1-CRITICAL override -> VP Manufacturing
- PR > INR 2 lakh -> Procurement Manager

Fields:
- approval ID
- workflow ID
- gate
- reason
- impact
- current status
- approver role
- requested time
- expiry if used
- decision time
- comment
- audit record

Backend must enforce approver role, not just the UI.

---

## 12. Technician Assistant

Contextual assistant for a specific machine.

Requirements:
- identify machine/model
- use only eligible current approved SOP content
- answer in short/simple language
- always show source
- show SOP version/section
- support English first; Hindi/simple bilingual mode is desirable because synthetic interviews request it
- no unsupported answers
- no unsafe restricted procedures

If no valid SOP:
"I cannot provide a procedure because no valid approved SOP is available. Please contact the supervisor/EHS."

If high-voltage/confined space:
refuse and escalate.

---

## 13. Observability

See the dedicated observability spec.

UI sections:
- workflow health
- dependency health
- sensor health
- ML metrics/drift
- RAG metrics
- agent/tool metrics
- approvals
- cost/workflow
- failures/retries

---

## 14. Audit Trail

Searchable event table:
- trace ID
- workflow ID
- machine
- timestamp
- actor/component
- event
- tool/API
- decision
- approval
- source/SOP version
- model version
- prompt version
- status
- latency
- error/retry

Every high-impact decision must be traceable.

---

## 15. Demo / Failure Lab

Expose capstone demo controls:
- simulation clock
- reset
- timeout rate
- error rate
- target failing service
- artificial latency
- stale sensor feed
- Plant 2 cloud online/offline/weekend

This page is for demonstration/admin only.

Must clearly label active chaos conditions so a failure is never mistaken for normal behavior.

---

## 16. Integration Health

Show:
- mock API base URL
- auth configured
- Historian health
- CMMS health
- Planning health
- Inventory health
- Procurement health
- Supplier health
- ML adapter
- RAG adapter
- workflow DB
- edge queue
