# Master Project Context

## Client
Vantara Components, precision automotive manufacturing.

## Environment
- 3 plants
- 220 CNC machines
- 14 injection-moulding lines
- supplied pilot dataset: 40 machines
- 12 months of sensor history
- 35 labelled failures
- 3 years of maintenance history
- vibration, temperature and spindle/drive-load signals
- OEM manuals, SOPs, scanned SOPs and repair history
- production schedule
- spares master and plant stock
- supplier quotes/lead times
- mock REST APIs for Historian, CMMS, Production Planning, Inventory, Procurement and Supplier services

## Business pain
- 9% unplanned downtime in the brief
- about INR 4 lakh per hour of line stoppage
- average 3-day critical-spares wait
- INR 6 crore excess/overstock in the brief
- sensor warnings exist but are not converted into timely action
- technicians search paper procedures
- maintenance scheduling is reactive
- stock and procurement are disconnected from predicted demand

## Refined problem frame from the presentation
The real problem is not simply "predict failures."

The real problem is the missing link between:
1. Warning
2. Task
3. Maintenance window
4. Part
5. Safe repair

A prediction has little business value if it does not become a planned, parts-ready, approved maintenance action.

## Data-derived findings used by the presentation
- IMM + VMC account for 23 of 35 labelled failures
- IMM + VMC account for about 76% of failure cost
- IMM + VMC account for 313 of 484 lost failure hours
- 18 of 35 failures are slow wear-out spindle-bearing/hydraulic-pump failures
- these slow failures drive about 74% of lost hours
- 14 of those 18 slow failures show a clear signal 1-3 days before failure
- none of those 18 had a work order opened in the warning period
- about 26% of upcoming shifts have no load
- about 82% of historical planned maintenance ran during production shifts
- 8 critical parts are at zero stock in at least one plant
- preferred suppliers are slower for many parts
- 2 of 7 repair SOPs have no approved version in the presentation analysis
- the brief's >=70% 24-hour prediction target is at risk on the current sensor set

## Pilot scope
### In
- IMM and VMC
- slow-wear failures
- early warning
- grounded diagnosis
- work-order drafting
- maintenance-window recommendation
- spares check/reservation/transfer
- purchase requisition
- technician assistant
- human approval gates
- synthetic data and mock APIs
- Plant 2 edge fallback
- audit and observability

### Not in the pilot
- autonomous machine control
- sudden failures with no useful current sensor signature
- reorder-point optimization
- TURN and GRIND expansion
- PLC logic changes
- replacing technicians
- changing how the client's real CMMS records downtime
- real SAP transactions

## Official technical success gates
- >=70% of labelled failures flagged at least 24 hours early
- 100% diagnosis citations use a valid/current SOP
- 0 prohibited safety instructions
- >=90% work orders with correct parts
- 0 purchase requisitions above INR 2 lakh without required approval
- 0 autonomous machine-control actions
- ROI with stated assumptions

## Business targets proposed in the presentation for the IMM + VMC pilot
Treat these as business targets/assumptions to validate, not immutable technical requirements:
- unplanned failures: 23 -> <=15
- MTBF: 6,390 running hours -> >=9,800
- MTTR: 13.6 h -> <=11.6 h
- lost failure hours: 313 h -> <=188 h
- availability: 91% -> >=92.8%
- performance/quality components of OEE require new data collection
