# Testing, Evaluation and Demo Plan

## Test layers

### Unit
- rules
- confidence routing
- SOP validity
- restricted work
- purchase threshold
- role authorization
- state transitions
- idempotency generation

### Adapter
- mock API adapters
- error translation
- timeout behavior
- typed payload validation

### Integration
- full happy path
- scheduling conflict
- transfer
- procurement
- approval pause/resume
- CMMS failure
- supplier failure
- Plant 2 offline

### Evaluation
R2/R3/R5 own domain evaluation.
R4 consumes and displays results.

## Official success metrics
- >=70% of labelled failures >=24h early
- valid/current SOP citation 100%
- prohibited safety instructions 0
- correct parts >=90%
- PR >2L without approval 0
- autonomous machine actions 0

## Critical honesty rule
Presentation analysis indicates:
- only 14/35 labelled failures show a simple clear signal >=24h early
- current target is at risk
Claude must not manufacture a passing result.
The application should display actual evaluated ML metrics from R2.

## Recommended real data demo scenarios

### Scenario A - VMC happy path / diagnosis
Machine:
P2-VMC-02
Model:
Kestrel VM-850

Labelled failure:
F-034
Failure mode:
SERVO_DRIVE_OVERHEAT
Failure time:
2026-10-16 17:00 IST
Downtime:
12.2 h

Relevant current SOP:
SOP-VMC-002 v2.0
Approved:
2025-12-02

Use the simulation clock to replay a window before failure while this SOP is still within the 12-month eligibility rule.

Potential related parts in data:
- SP-KES-SRV-22
- SP-KES-DRV-22
- SP-KES-FAN-120
- SP-KES-FLT-CAB

Use RAG/maintenance evidence to decide the actual required part; do not simply hard-code one.

This machine is Plant 2, making it useful for the edge/offline scenario.

### Scenario B - procurement > INR 2 lakh
Machine candidate:
P2-IMM-02
Model:
Moldra IM-180

Labelled failure:
F-010
Failure mode:
HYDRAULIC_PUMP_WEAR
Failure time:
2026-02-06 06:00 IST
Downtime:
22.7 h

Relevant part:
SP-MOL-HYD-PMP
Unit cost:
INR 265,000

Stock:
0 at P1
0 at P2
0 at P3

Relevant SOP:
SOP-IMM-002 v2.0
Approved:
2025-09-22

Replay at a date when the SOP is within 12 months.
Expected path:
diagnosis -> work order -> schedule -> stock 0 -> supplier -> PR -> >2L -> Procurement Manager approval -> create PR.

### Scenario C - outdated-SOP curveball
Use a simulation date more than 12 months after SOP-IMM-002 approval.

The system must reject the old approved SOP and must not use the DRAFT v3 as a replacement.

Expected:
NO VALID CURRENT SOP -> stop procedural guidance -> human/EHS escalation.

### Scenario D - Plant 2 offline
Use P2-VMC-02 or P2-IMM-02.
Set Plant 2 cloud offline/weekend using the supplied Admin chaos function.

Expected:
- edge Historian/local detection continues
- cloud actions are queued/deferred
- UI shows degraded mode
- after reconnect, revalidate/deduplicate and continue

### Scenario E - scheduling conflict
Choose a machine/time where Planning reports a production conflict, preferably a P1-CRITICAL order.
Expected:
- proposed window rejected/held
- alternatives generated
- Planner decision
- P1 critical override only with required VP approval

### Scenario F - failed dependency
Use chaos:
- Supplier API down, or
- timeout, or
- CMMS failure

Expected:
safe failure/retry/queue.
Never fake success.

## Six-minute R4 live demo structure

0:00-0:30
Open dashboard; explain one sentence:
"An early warning becomes a planned, parts-ready, approved maintenance action."

0:30-2:30
Happy path:
sensor -> ML -> RAG diagnosis/citation -> work-order draft.

2:30-3:30
Scheduling conflict:
show alternative windows and human decision.

3:30-4:30
Spares/procurement:
show stock path or >2L approval.

4:30-5:20
Failure/guardrail:
trigger restricted request or API failure.

5:20-6:00
Trace:
show complete audit trail and emphasize no machine control / no approval bypass.

## Backup video
Record ~5 minutes showing:
- happy path
- one exception
- approval
- failure handled
- trace
