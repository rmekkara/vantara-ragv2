# System Architecture and Orchestration

## Recommended implementation

Frontend:
React + TypeScript + Vite

Backend/BFF:
FastAPI + Pydantic

Orchestration:
LangGraph preferred.
An explicit deterministic graph/state machine is acceptable if it preserves the same contracts.

Persistence:
SQLite for capstone:
- workflow state
- approvals
- trace events
- queued offline actions
- idempotency records
- app configuration

External integration:
Instructor mock APIs through typed adapter modules.

AI:
- ML adapter: Rajeev's callable model/service
- RAG/Diagnosis adapter: Nisha's callable service
- LLM only for explanation/drafting/interpretation where permitted

## Core architecture

Frontend
  -> FastAPI application backend
      -> Orchestrator
          -> ML adapter (read)
          -> Diagnosis/RAG adapter (read)
          -> deterministic rules
          -> Work Order Agent
          -> Scheduling Agent
          -> Spares Agent
          -> Procurement Agent
          -> human approval engine
          -> controlled Action Layer
              -> CMMS
              -> Planning maintenance request
              -> Inventory reservation/transfer
              -> Procurement PR/decision
      -> trace/audit store
      -> offline queue
      -> observability API

The orchestrator itself does not directly write to enterprise systems.

## Components

### ML Anomaly Tool
Computes:
- health/anomaly score
- risk
- predicted failure window
- main contributing signals
- model version

No LLM-derived score.

### Diagnosis Agent
Uses RAG to:
- retrieve eligible current evidence
- interpret anomaly + historical repairs
- produce likely cause
- confidence
- citations
- recommended action
- likely required parts

No enterprise write.

### Work Order Agent
Drafts:
- work description
- tools
- parts
- LOTO
- SOP references
- duration

No unrestricted CMMS write.
Action Layer creates the DRAFT and releases only when approval requirements are satisfied.

### Scheduling Agent
Reads Production Planning.
Proposes windows.
Does not stop a machine.
Does not override production.
Generates alternatives when conflict exists.

### Spares Agent
Reads:
- parts master
- stock
- compatibility
- related failure modes
Determines local reserve / inter-plant transfer / procurement need.

No direct inventory mutation outside Action Layer.

### Procurement Agent
Drafts supplier choice and purchase requisition.
Amount is calculated deterministically.
Approval rule > INR 2 lakh is code-enforced.

### Technician Assistant
Separate contextual RAG experience.
Read-only.
No enterprise action.

### Human Approval Engine
Persists pending approvals and validates role on decision.

### Action Layer
Only path for enterprise writes.
Responsibilities:
- schema validation
- approval validation
- idempotency
- write request
- write confirmation
- error handling
- trace event
- never report success without confirmation

## Workflow state

One state object per predictive-maintenance event.

Suggested structure:

```json
{
  "workflow_id": "MW-...",
  "trace_id": "TR-...",
  "status": "DIAGNOSING",
  "created_at": "...",
  "updated_at": "...",

  "machine": {
    "machine_id": "...",
    "plant": "...",
    "machine_class": "...",
    "model": "...",
    "criticality": "...",
    "downtime_cost_inr_per_hour": 0
  },

  "trigger": {
    "source": "historian",
    "sensor_window": {},
    "data_quality": {}
  },

  "ml": {
    "health_score": null,
    "anomaly_score": null,
    "risk": null,
    "predicted_failure_window": null,
    "main_signals": [],
    "model_version": null
  },

  "diagnosis": {
    "failure_mode": null,
    "confidence": null,
    "explanation": null,
    "recommended_action": null,
    "required_parts": [],
    "citations": [],
    "rag_version": null
  },

  "safety": {
    "eligible_sop": null,
    "sop_version": null,
    "approval_date": null,
    "machine_match": null,
    "restricted_work": false,
    "loto_required": false,
    "decision": null
  },

  "work_order": {
    "draft": null,
    "cmms_id": null,
    "status": null
  },

  "schedule": {
    "duration_hours": null,
    "proposed_windows": [],
    "selected_window": null,
    "conflict": null,
    "planner_decision": null
  },

  "spares": {
    "required_parts": [],
    "stock_results": [],
    "reservation_ids": [],
    "transfer_ids": []
  },

  "procurement": {
    "quotes": [],
    "draft_pr": null,
    "pr_id": null,
    "amount": null,
    "status": null
  },

  "approvals": [],

  "actions": [],
  "errors": [],
  "retry_count": 0,
  "offline_queue_ids": []
}
```

## Workflow graph

START
-> load machine context
-> data-quality check
-> ML score
-> risk threshold

If not actionable:
-> close as monitored/no action

If actionable:
-> diagnosis
-> confidence route
-> SOP/safety validation

If no valid evidence:
-> human escalation

If restricted high-voltage/confined-space:
-> refuse + EHS escalation

If allowed:
-> draft WO
-> create DRAFT via Action Layer if desired
-> work-order approval
-> scheduling
-> conflict route if needed
-> spares check

If local stock:
-> reserve via Action Layer

Else if other-plant stock:
-> transfer via Action Layer

Else:
-> supplier quote
-> draft PR
-> amount rule
-> procurement approval if >2L
-> create PR via Action Layer

Then:
-> finalize maintenance readiness
-> audit/trace
-> READY_FOR_MAINTENANCE

## Do not use agents where deterministic logic is enough
- anomaly score -> ML
- purchase amount -> code
- INR 2 lakh threshold -> rule
- SOP age/status -> rule
- machine-model match -> rule
- HV/confined-space restriction -> rule
- spare quantity arithmetic -> code/API
- machine control -> prohibited
- approvals -> human
