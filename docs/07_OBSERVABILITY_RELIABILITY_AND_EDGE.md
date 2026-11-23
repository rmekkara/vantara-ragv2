# Observability, Reliability and Plant 2 Edge Mode

## Trace
Every workflow gets:
- workflow_id
- trace_id

Every significant event logs:
- timestamp
- component/agent
- tool/API
- input status
- output status
- model version
- RAG/prompt version
- SOP version
- approval state
- latency
- token/cost data if applicable
- retry count
- error
- action confirmation

Trace chain:
Sensor -> Prediction -> Evidence -> Reasoning -> Decision -> Approval -> Action

## Dashboard groups

### Sensor/data health
- freshness
- missing readings
- duplicates
- invalid/out-of-range
- stuck sensor
- unit mismatch
- processing failure

### ML
- recall
- precision
- false-positive rate
- >=24h early detection rate
- score distribution
- feature drift
- data drift
- model version

### RAG
Targets/metrics:
- Hit@5 >=90% proposed
- correct machine-model retrieval >=95% proposed
- current SOP citation 100%
- citation correctness 100%
- restricted SOP leakage 0%
- unsupported answer <5% proposed
- low-confidence escalation 100%
- no-result rate
- P95 retrieval latency

### Agents/workflows
- workflow success rate
- failed-safe count
- tool error rate
- retry count
- P50/P95/P99 latency
- pending approvals
- stuck workflows
- maximum-step termination
- cost per completed workflow

## Reliability behavior

Historian unavailable:
retry -> stale/unavailable warning -> no fresh prediction.

ML unavailable:
no predictive decision; safe degraded state.

RAG unavailable:
no unsupported diagnosis; escalate/hold.

No valid SOP:
stop procedure and escalate.

LLM timeout:
limited exponential-backoff retry -> safe message/hold.

CMMS unavailable:
queue work-order action; do not claim success.

Planning unavailable:
do not auto-schedule.

Inventory unavailable:
do not assume stock.

Supplier unavailable:
hold procurement routing and surface dependency failure.

Procurement timeout:
idempotent retry.

Approval unavailable:
keep pending.

Agent loop:
terminate at configured max step count.

## Retry strategy
Temporary read failures:
1s, 2s, 4s backoff, then fail safely.

Write retries:
must be idempotent.

## Plant 2 offline mode

When cloud link is down:
Allowed locally:
- sensor collection
- validation
- local ML score
- critical anomaly alert
- local event logging
- optional cached eligible knowledge if architecture supports it

Deferred:
- cloud LLM
- central CMMS write
- procurement
- cloud-dependent actions

Queue record should store:
- action type
- original workflow
- payload hash
- approval snapshot/reference
- queued time
- reason
- idempotency key

On reconnect:
1. reload queued event
2. validate state
3. deduplicate
4. re-check stale/expired approvals as needed
5. re-check SOP eligibility if required
6. execute
7. confirm
8. audit

Do not mark queued actions as submitted.
