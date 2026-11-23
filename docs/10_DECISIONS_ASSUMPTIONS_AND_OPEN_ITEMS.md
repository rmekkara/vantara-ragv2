# Decisions, Assumptions and Open Items

## Decisions already made for implementation
- webpage, not desktop native
- React + TypeScript + Vite
- FastAPI BFF/backend
- SQLite for capstone app state
- one orchestrator with specialist agents
- controlled Action Layer only for writes
- local-first demo
- provided mock APIs remain the enterprise-system source
- Azure architecture remains design target, but Azure is not required for local demo success
- pilot emphasizes IMM + VMC
- all machines may remain browseable
- simulation clock is visible and treated as "now" for replay logic
- role simulation may be used for demo approvals, but backend role rules must still be enforced

## Assumptions that must be configurable
- high-risk anomaly threshold
- diagnosis confidence thresholds
- maintenance-planning notice target
- procurement-notice target
- approval expiry
- max orchestrator steps
- retry counts/timeouts
- cached SOP availability in edge mode

## Important presentation-derived assumptions
- Planner prefers ~48 hours notice
- Procurement prefers ~1 week notice
- Maintenance Manager approves every work-order release
- P1-CRITICAL production override goes to VP Manufacturing
- technicians prefer short/simple answers and want the source shown
- Hindi support is desirable
- stock-level product ownership is currently a business gap
- operations owner after go-live is unresolved

## Open handoffs
Claude should not invent final values if the team has not provided them.

Need from R1:
- final pilot targets
- ROI data shown in app
- ownership decisions

Need from R2:
- final model API/function
- actual threshold/config
- edge scoring implementation

Need from R3:
- final RAG endpoint/function
- exact citation schema
- exact required-part extraction strategy
- retrieval eval outputs

Need from R5:
- final control matrix
- threat/security controls
- observability thresholds
- guardrail tests
- alert severity

## Important conflict to preserve
Brief says >=70% of failures detected >=24h early.
Presentation analysis says simple current-signal baseline is 40% by count.
Do not silently "fix" this.
Build the app so actual evaluation metrics are shown honestly.

## Old source warning
Older Claude roadmap documents may list Muhammed as R3 and Nisha as R5.
That is obsolete.
