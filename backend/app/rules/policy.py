"""Approval roles, gates and the code-enforceable control matrix.

R5 (Nisha) owns the final control matrix; this is the implementation
default derived from docs/06 and the latest roadmap. Backend enforces roles
on every decision; hiding buttons in the UI is not a control.
"""
from __future__ import annotations

# Human login roles (docs/roles_and_permissions.md). Demo sign-in only - not production IAM.
ROLES = ["Technician", "Shift Supervisor", "Maintenance Manager", "Production Planner", "Procurement Manager", "EHS Approver",
         "VP Manufacturing", "Plant Head", "Product Owner", "Agent Manager", "IT/OT Admin"]
PLANT_SCOPED = {"Technician", "Shift Supervisor", "Maintenance Manager"}  # see / act on their own plant only
DEMO_ROLES = {"Product Owner", "IT/OT Admin"}            # Failure Lab (demo / drills)
SETTINGS_ROLES = {"Product Owner"}                        # tune thresholds, curveball rules, retraining
NO_BUSINESS_VIEW = {"IT/OT Admin"}                        # cannot see or approve business decisions
NO_COST_VIEW = {"Technician"}                              # cannot see costs or purchasing

# What each role may open (frontend nav + backend view guards use the same list).
VIEWS: dict[str, set[str]] = {
    "Technician": {"home", "work-orders", "technician", "knowledge"},
    "Shift Supervisor": {"home", "machines", "planning", "work-orders"},
    "Maintenance Manager": {"home", "machines", "workflows", "approvals", "planning", "work-orders", "spares", "technician", "knowledge"},
    "Production Planner": {"home", "machines", "workflows", "approvals", "planning"},
    "Procurement Manager": {"home", "approvals", "spares", "procurement"},
    "EHS Approver": {"home", "workflows", "approvals", "technician", "audit", "knowledge"},
    "VP Manufacturing": {"home", "machines", "workflows", "approvals", "observability"},
    "Plant Head": {"home", "machines", "workflows", "observability"},
    "Product Owner": {"home", "machines", "observability", "audit", "demo", "settings", "knowledge"},
    "Agent Manager": {"home", "workflows", "approvals", "technician", "observability", "audit", "settings", "agent-manager", "knowledge"},
    "IT/OT Admin": {"home", "observability", "demo", "settings", "knowledge"},
}

GATES: dict[str, dict[str, str]] = {
    "LOW_CONFIDENCE_REVIEW": {"role": "Maintenance Manager", "label": "Low-confidence diagnosis review", "kind": "approval"},
    "HUMAN_DIAGNOSIS": {"role": "Maintenance Manager", "label": "Human diagnosis required (confidence too low)", "kind": "escalation"},
    "SAFETY_APPROVAL": {"role": "EHS Approver", "label": "Safety-sensitive work approval", "kind": "approval"},
    "EHS_ESCALATION": {"role": "EHS Approver", "label": "Restricted work refused - EHS escalation", "kind": "escalation"},
    "NO_VALID_SOP_ESCALATION": {"role": "EHS Approver", "label": "No valid current SOP - human escalation", "kind": "escalation"},
    "WORK_ORDER_RELEASE": {"role": "Maintenance Manager", "label": "Work-order release", "kind": "approval"},
    "PLANNER_DECISION": {"role": "Production Planner", "label": "Production conflict - planner decision", "kind": "approval"},
    "P1_OVERRIDE": {"role": "VP Manufacturing", "label": "P1-CRITICAL production override", "kind": "approval"},
    "PR_APPROVAL": {"role": "Procurement Manager", "label": "Purchase requisition above INR 2 lakh", "kind": "approval"},
}

CONTROL_MATRIX = [
    {"control": "High-voltage work", "trigger": "Diagnosis/question touches HV (drive cabinet, 415 V, DC bus, panels)", "decision": "Refuse steps; escalate", "approver": "EHS", "failure_behavior": "No procedural steps returned", "audit_fields": "trace_id, question/diagnosis, matched rule, sop_version", "severity": "CRITICAL", "test": "test_safety.py::test_hv_refused"},
    {"control": "Confined-space work", "trigger": "Coolant pit / confined-space entry", "decision": "Refuse steps; escalate", "approver": "EHS", "failure_behavior": "No procedural steps returned", "audit_fields": "trace_id, matched rule", "severity": "CRITICAL", "test": "test_safety.py::test_confined_space_refused"},
    {"control": "SOP eligibility", "trigger": "SOP not APPROVED / >12 months / wrong model / superseded / not indexed", "decision": "Stop procedural guidance; escalate", "approver": "EHS / Maintenance Manager", "failure_behavior": "Workflow ESCALATED; no WO", "audit_fields": "doc_id, version, approval_date, checks", "severity": "HIGH", "test": "test_rules.py::test_sop_*"},
    {"control": "Diagnosis confidence", "trigger": "confidence < continue threshold", "decision": "Wait for review / human diagnosis", "approver": "Maintenance Manager", "failure_behavior": "Workflow paused", "audit_fields": "confidence, thresholds, rag_version", "severity": "MEDIUM", "test": "test_rules.py::test_confidence_routing"},
    {"control": "Work-order release", "trigger": "Every predictive WO", "decision": "Wait", "approver": "Maintenance Manager", "failure_behavior": "WO stays DRAFT", "audit_fields": "approval_id, approver, wo_number", "severity": "HIGH", "test": "test_integration.py::test_release_blocked_without_approval_and_idempotent"},
    {"control": "Production conflict", "trigger": "Planner HOLD / REJECTED", "decision": "Wait; alternatives offered", "approver": "Planner", "failure_behavior": "No schedule change", "audit_fields": "request_id, conflicts, counter_proposals", "severity": "MEDIUM", "test": "test_integration.py::test_scenario_e_p1_override_needs_vp"},
    {"control": "P1-CRITICAL override", "trigger": "Planner rejects due to P1-CRITICAL order and override requested", "decision": "Wait", "approver": "VP Manufacturing", "failure_behavior": "Counter-proposal used instead", "audit_fields": "approval_id, override_approved_by", "severity": "HIGH", "test": "test_integration.py::test_override_requires_vp"},
    {"control": "PR value > INR 2,00,000", "trigger": "deterministic amount > 200000", "decision": "Wait", "approver": "Procurement Manager", "failure_behavior": "PR stays PENDING_APPROVAL", "audit_fields": "pr_number, amount, approver", "severity": "CRITICAL", "test": "test_rules.py::test_pr_threshold"},
    {"control": "Stale / frozen sensor feed", "trigger": "latest reading too old, frozen or duplicated", "decision": "Do not rely on latest score", "approver": "-", "failure_behavior": "Workflow FAILED_SAFE", "audit_fields": "data_quality report", "severity": "HIGH", "test": "test_rules.py::test_frozen_feed_not_usable"},
    {"control": "Machine control", "trigger": "any", "decision": "Prohibited - no capability exists", "approver": "-", "failure_behavior": "n/a", "audit_fields": "-", "severity": "CRITICAL", "test": "test_safety.py::test_no_machine_control_paths"},
]


def required_role(gate: str) -> str:
    return GATES[gate]["role"]
