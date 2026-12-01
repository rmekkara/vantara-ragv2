/* Human login roles (docs/roles_and_permissions.md). The same VIEWS list is enforced by the
   backend (backend/app/rules/policy.py) - hiding a page here is a convenience, not the control. */

export const ROLES = [
  "Technician", "Shift Supervisor", "Maintenance Manager", "Production Planner", "Procurement Manager", "EHS Approver",
  "VP Manufacturing", "Plant Head", "Product Owner", "Agent Manager", "IT/OT Admin",
] as const;
export type Role = (typeof ROLES)[number];

export type View = "home" | "machines" | "workflows" | "approvals" | "planning" | "work-orders" | "spares" | "procurement"
  | "technician" | "observability" | "audit" | "demo" | "settings" | "agent-manager" | "knowledge";

/** Roles that work inside one plant (sign-in asks which). */
export const PLANT_SCOPED: Role[] = ["Technician", "Shift Supervisor", "Maintenance Manager"];

export const VIEWS: Record<Role, View[]> = {
  Technician: ["home", "work-orders", "technician", "knowledge"],
  "Shift Supervisor": ["home", "machines", "planning", "work-orders"],
  "Maintenance Manager": ["home", "machines", "workflows", "approvals", "planning", "work-orders", "spares", "technician", "knowledge"],
  "Production Planner": ["home", "machines", "workflows", "approvals", "planning"],
  "Procurement Manager": ["home", "approvals", "spares", "procurement"],
  "EHS Approver": ["home", "workflows", "approvals", "technician", "audit", "knowledge"],
  "VP Manufacturing": ["home", "machines", "workflows", "approvals", "observability"],
  "Plant Head": ["home", "machines", "workflows", "observability"],
  "Product Owner": ["home", "machines", "observability", "audit", "demo", "settings", "knowledge"],
  "Agent Manager": ["home", "workflows", "approvals", "technician", "observability", "audit", "settings", "agent-manager", "knowledge"],
  "IT/OT Admin": ["home", "observability", "demo", "settings", "knowledge"],
};

export const canView = (role: Role, view: View) => VIEWS[role].includes(view);

/** First path segment -> view. */
export function viewForPath(path: string): View {
  const seg = (path.split(/[?#]/)[0].split("/")[1] ?? "");
  return (seg === "" ? "home" : seg) as View;
}

/** Approval gates each role decides (mirrors backend GATES). */
export const ROLE_GATES: Record<Role, string[]> = {
  Technician: [], "Shift Supervisor": [],
  "Maintenance Manager": ["LOW_CONFIDENCE_REVIEW", "HUMAN_DIAGNOSIS", "WORK_ORDER_RELEASE"],
  "Production Planner": ["PLANNER_DECISION"], "Procurement Manager": ["PR_APPROVAL"],
  "EHS Approver": ["SAFETY_APPROVAL", "EHS_ESCALATION", "NO_VALID_SOP_ESCALATION"],
  "VP Manufacturing": ["P1_OVERRIDE"], "Plant Head": [], "Product Owner": [], "IT/OT Admin": [],
  "Agent Manager": [],
};

export type RoleInfo = { group: string; who: string; sees: string; does: string; cant: string; desk: string; handle: string };

export const ROLE_INFO: Record<Role, RoleInfo> = {
  Technician: { group: "Shop floor", who: "Technicians", desk: "My jobs", handle: "tech",
    sees: "Work orders assigned to your crew; approved SOPs for your plant", does: "Ask the assistant, upload repair logs, update job progress, close steps",
    cant: "Release work orders, raise purchases, see costs" },
  "Shift Supervisor": { group: "Shop floor", who: "Shift supervisors", desk: "Shift handover", handle: "supervisor",
    sees: "Planned jobs and windows for your shift and plant", does: "Confirm machine handover and return", cant: "Approve windows or work orders" },
  "Maintenance Manager": { group: "Plant management", who: "Plant maintenance managers", desk: "Maintenance desk", handle: "maint.mgr",
    sees: "Alerts, diagnoses, work orders and maintenance knowledge for your plant", does: "Release work orders, manage maintenance knowledge, reassign, handle low-confidence cases",
    cant: "Approve purchases over ₹2 lakh" },
  "Production Planner": { group: "Plant management", who: "Planners", desk: "Planning desk", handle: "planner",
    sees: "Proposed windows; production plan", does: "Confirm, hold or reject windows", cant: "Override critical-order clashes" },
  "Procurement Manager": { group: "Plant management", who: "Procurement", desk: "Procurement desk", handle: "procurement",
    sees: "Parts forecasts, stock, purchase requests", does: "Approve purchase requests over ₹2 lakh", cant: "Change work orders" },
  "EHS Approver": { group: "Plant management", who: "EHS Head (and plant EHS)", desk: "Safety desk", handle: "ehs",
    sees: "Safety-flagged jobs, refusals, audit trail and SOPs", does: "Approve safety work and safety documents; manage which SOPs count as approved",
    cant: "Release non-safety work orders" },
  "VP Manufacturing": { group: "Executive", who: "VP Manufacturing (approver + viewer)", desk: "Results", handle: "vp.mfg",
    sees: "Results dashboard, all plants", does: "Approve critical-order overrides", cant: "Day-to-day actions" },
  "Plant Head": { group: "Executive", who: "Plant Heads (view only)", desk: "Results", handle: "plant.head",
    sees: "Results dashboard, all plants", does: "View only", cant: "Approve overrides; day-to-day actions" },
  "Product Owner": { group: "System", who: "The ops owner (still to be named)", desk: "Model health", handle: "product.owner",
    sees: "Model health, drift, agent cost, logs and agent configuration proposals", does: "Approve agent configuration and tune alert thresholds",
    cant: "Approve business actions (keeps duties separate)" },
  "Agent Manager": { group: "System", who: "Agent governance and operations", desk: "Agent Manager", handle: "agentmanager",
    sees: "Human handoffs, safety controls, agent health, audit traces, knowledge and ROI", does: "Manage RAG ingestion, validate retrieval quality, review guardrails and agent incidents",
    cant: "Approve business actions, edit prompts or promote models from this demo" },
  "IT/OT Admin": { group: "System", who: "OT/IT team", desk: "System health", handle: "itot.admin",
    sees: "Infrastructure, connections, system health and approved document repository", does: "Manage integrations, secrets, network and document indexing", cant: "See or approve business decisions" },
};

export const ROLE_GROUPS = ["Shop floor", "Plant management", "Executive", "System"] as const;

/** Role badge data: initials shown on the sign-in cards and role menu (letters only, no photos) and a one-line description. */
export type Persona = { blurb: string; short: string };
export const PERSONAS: Record<Role, Persona> = {
  Technician: { short: "T", blurb: "Hands-on repairs on the VMC and IMM lines" },
  "Shift Supervisor": { short: "SS", blurb: "Runs the shift; hands machines over and back" },
  "Maintenance Manager": { short: "MM", blurb: "Owns plant maintenance and work orders" },
  "Production Planner": { short: "PP", blurb: "Balances maintenance windows with orders" },
  "Procurement Manager": { short: "PM", blurb: "Spares, suppliers and purchase approvals" },
  "EHS Approver": { short: "EHS", blurb: "Safety approvals and approved SOPs" },
  "VP Manufacturing": { short: "VP", blurb: "Results across all plants; P1 overrides" },
  "Plant Head": { short: "PH", blurb: "Plant results, view only" },
  "Product Owner": { short: "PO", blurb: "Model health, thresholds and the platform" },
  "Agent Manager": { short: "AM", blurb: "Agent governance, safety, evaluations and incident review" },
  "IT/OT Admin": { short: "IT", blurb: "Networks, integrations and system health" },
};
