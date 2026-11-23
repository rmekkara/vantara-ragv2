# Source Priority and Conflict Rules

Use the following precedence whenever two sources differ.

## 1. Latest technical source of truth
`G4_Capstone_Roadmap_LATEST.docx`

Use this for:
- architecture
- workflow responsibilities
- Action Layer
- approval gates
- safety rules
- edge/degraded behavior
- observability
- orchestration deliverables

## 2. Original capstone case brief
`Group4_Capstone_Case_Brief.pdf`

Use this for:
- mandatory assignment scope
- minimum agentic scope
- submission/evaluation expectations
- official business problem
- official success metrics
- curveball requirements

## 3. Instructor data pack and mock API behavior
`Group4_Data_and_Mock_APIs.zip`
and
`DataPack_README.md`

This is authoritative for:
- actual machine IDs
- actual synthetic data
- REST endpoints
- API authentication
- simulation clock
- CMMS behavior
- planning behavior
- procurement approvals
- Plant 2 edge endpoint
- chaos/failure injection

If an architectural assumption conflicts with executable mock API behavior, adapt through an application adapter. Do not rewrite the instructor API unless absolutely necessary.

## 4. Current presentation
`FDE_Group4_Presentation.pptx`

Use this for:
- refined business framing
- pilot scope
- prioritization
- stakeholder expectations
- business targets
- synthetic interview assumptions
- presentation narrative

Important: several slides explicitly describe R1's proposal for R2/R4 to refine. Those proposals do not override the latest technical roadmap.

## 5. Generated implementation guidance
- `G4_R4_Development_Plan.docx`
- `G4_R4_Starter.zip`
- the Markdown files in this package

These guide implementation but are not assignment authority.

## Conflict examples

### Who writes to enterprise systems?
The latest roadmap says agents draft/reason and the controlled Action Layer performs enterprise writes.
Implement that model.

### Pilot scope
Presentation pilot scope is IMM + VMC, slow-wear failures, use cases 1-5.
Default the app to this pilot scope, while still allowing all machines to be browsed.

### Team role names
Use the user-confirmed mapping:
Nazli / Rajeev / Nisha / Eusuff / Muhammed.

### 70% early-detection target
This is an official target, not a guaranteed achieved result.
The current presentation analysis says a simple signal test only catches 14/35 failures 24h+ early.
Do not manufacture a passing result.
