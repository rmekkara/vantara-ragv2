# Roles, Responsibilities, Handoffs and Development Dependencies

## Team
R1 Nazli - FDE Lead
R2 Rajeev - Architect
R3 Nisha - Data & RAG
R4 Eusuff - Agent Engineer / Development Integrator
R5 Muhammed - Platform & Trust

## R1 Nazli

Owns:
- business problem and prioritization
- two priority classes
- success metrics
- MTBF / MTTR / OEE business targets
- ROI
- stakeholders
- readiness/problem framing
- final executive narrative

Development handoff to Eusuff:
- confirmed pilot scope
- final business KPI definitions
- selected machine classes
- business acceptance criteria
- any ROI fields that should appear in UI
- stakeholder/approval ownership
- final demo narrative

R4 should not hard-code business assumptions that R1 has not signed off.

## R2 Rajeev

Owns:
- system architecture
- ML vs LLM vs rules split
- predictive ML design/model
- edge/cloud
- OT/IT security architecture
- Azure/AWS decision
- architectural decision records
- Plant 2 edge behavior

Development handoff to Eusuff:
- callable ML adapter/service
- input schema
- output schema
- model version
- risk thresholds or configuration
- failure/unavailable behavior
- edge/local scoring method
- architecture constraints

Minimum ML interface:
```json
{
  "machine_id": "P2-VMC-02",
  "health_score": 31,
  "anomaly_score": 0.87,
  "risk": "HIGH",
  "predicted_failure_window": "24-48 hours",
  "main_signals": ["temperature_trend", "spindle_load_pct"],
  "model_version": "..."
}
```

R4 may use a stub while R2 is incomplete, but the stub must sit behind the same adapter.

## R3 Nisha

Owns:
- sensor cleaning pipeline
- unit normalization/gaps/drift
- OCR
- document ingestion
- metadata
- chunking
- current-SOP filtering
- RAG retrieval
- diagnosis evidence
- retrieval evaluation

Development handoff to Eusuff:
- diagnosis/RAG callable interface
- returned citations
- confidence
- failure mode
- recommended action
- required parts when supportable
- SOP metadata
- no-result state
- retrieval version
- evaluation results

Minimum diagnosis interface:
```json
{
  "machine_id": "P2-VMC-02",
  "machine_model": "Kestrel VM-850",
  "failure_mode": "SERVO_DRIVE_OVERHEAT",
  "confidence": 0.86,
  "explanation": "...",
  "recommended_action": "...",
  "required_parts": ["SP-KES-FAN-120", "SP-KES-FLT-CAB"],
  "sop": {
    "doc_id": "SOP-VMC-002",
    "version": "2.0",
    "status": "APPROVED",
    "approval_date": "2025-12-02"
  },
  "citations": [],
  "safety_classification": "...",
  "rag_version": "..."
}
```

R4 may use a stub while R3 is incomplete, but no final demo claim should imply the stub is real RAG.

## R4 Eusuff

Owns development integration:
- application repo
- React web frontend
- FastAPI application backend/BFF
- orchestration graph
- workflow state/persistence
- adapters to teammate components
- adapters to supplied mock APIs
- Action Layer
- approval workflow implementation
- scheduling-conflict implementation
- spares/transfer/procurement workflow
- offline queue
- retry/backoff/idempotency
- trace event generation
- demo/failure-lab UX
- end-to-end integration testing
- live demo and backup recording
- README/run instructions with R3

R4 does not personally own:
- final ML model quality
- final RAG retrieval quality
- business ROI assumptions
- trust policy authorship

But R4 is responsible for integrating all of them correctly.

## R5 Muhammed

Owns:
- guardrail definitions
- restricted-work refusal
- approval policy
- least privilege/security expectations
- audit schema
- observability requirements
- model drift requirements
- cost monitoring
- stale feed alerts
- guardrail test set
- failure runbook

Development handoff to Eusuff:
a code-enforceable matrix:

| control | trigger | decision | approver | failure behavior | audit fields | severity | test |
|---|---|---|---|---|---|---|---|

Examples:
- HV -> refuse -> EHS
- confined-space -> refuse -> EHS
- PR >2L -> wait -> Procurement Manager
- P1 critical production conflict -> wait -> VP
- WO release -> wait -> Maintenance Manager
- low-confidence diagnosis -> wait -> Maintenance Manager/expert
- stale sensor -> stop relying on latest score

## Integration rule
No teammate component may force R4 to rewrite the orchestration graph because its internal implementation changed.
Use adapters/contracts.
