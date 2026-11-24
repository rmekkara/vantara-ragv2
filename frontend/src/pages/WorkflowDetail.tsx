import { ViewLink } from "../components/ViewLink";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen, CalendarClock, ChevronDown, ClipboardCheck, FileText, FlaskConical, Gauge, LineChart, ListChecks, Package, RotateCcw,
  ScrollText, Send, ShieldAlert, ShoppingCart, Stethoscope, UserCheck, XCircle, Zap,
} from "../components/icons";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, fmtTs, inr, inrShort, useApi, useIdentity } from "../api";
import { canView } from "../roles";
import { JobCard } from "../components/JobCard";
import ApprovalCard from "../components/ApprovalCard";
import { TabBar, TabPanel, useTabs } from "../components/controls";
import { Collapse, Swap } from "../components/motion";
import { PartsJourney, ShiftTimeline } from "../components/viz";
import { useConfirm, useToast } from "../components/overlays";
import { Badge, CardHead, Empty, Json, KV, Notice, PageHead, PageSkeleton, Stub } from "../components/ui";
import { ease, spring } from "../design/motion";
import { cardPresence } from "./Approvals";

type Node = { key: string; label: string; tone: string; summary: string; events: any[]; icon: any };
// ISA-101: completed stages are graphite, only waiting / failed stages carry colour
const TONE_COLOR: Record<string, string> = { ok: "var(--label)", warn: "var(--orange)", bad: "var(--red)", "": "var(--label-3)" };

const NODE_OF = (e: any): string => {
  if (e.component === "SensorPipeline" || e.component === "EdgeP2") return "sensor";
  if (e.component === "MLAdapter" || e.event === "risk_threshold_evaluated") return "ml";
  if (e.component === "DiagnosisAgent" || e.event === "confidence_routed") return "diagnosis";
  if (e.component === "SafetyRules") return "safety";
  if (e.component === "WorkOrderAgent" || ["CMMS_CREATE_DRAFT", "CMMS_RELEASE"].includes(e.tool)) return "wo";
  if (e.component === "SchedulingAgent" || e.tool === "PLANNING_REQUEST") return "planning";
  if (e.component === "SparesAgent" || (e.tool || "").startsWith("INVENTORY")) return "spares";
  if (e.component === "ProcurementAgent" || (e.tool || "").startsWith("PROCUREMENT")) return "procurement";
  if (e.component === "ApprovalEngine") return "approval";
  if (e.component === "OfflineQueue" || e.component === "ActionLayer" || e.event === "maintenance_readiness") return "action";
  return "orchestrator";
};

function buildNodes(s: any, events: any[]): Node[] {
  const by = (k: string) => events.filter((e) => NODE_OF(e) === k);
  const anyFail = (k: string) => by(k).some((e) => e.status === "FAILED" || e.status === "BLOCKED");
  const t = (cond: boolean, bad = false, warn = false) => (bad ? "bad" : warn ? "warn" : cond ? "ok" : "");
  const dq = s.data_quality, ml = s.ml, dx = s.diagnosis, sf = s.safety, wo = s.work_order, sc = s.schedule, sp = s.spares, pc = s.procurement;
  const pend = (s.approvals || []).filter((a: any) => a.status === "PENDING");
  return [
    { key: "sensor", icon: Gauge, label: "Sensor data", tone: t(!!dq, dq && !dq.usable, dq?.degraded), summary: dq ? `${dq.rows} rows from ${dq.source}${dq.degraded ? " (degraded)" : ""} · issues: ${dq.issues.join(", ") || "none"}` : "Pending", events: by("sensor") },
    { key: "ml", icon: LineChart, label: "ML prediction", tone: t(!!ml, anyFail("ml"), ml?.risk === "HIGH"), summary: ml ? `Risk ${ml.risk.toLowerCase()} · anomaly ${ml.anomaly_score} · health ${ml.health_score} · window ${ml.predicted_failure_window ?? "–"}${ml.scored_at_edge ? " · scored at edge" : ""}` : "Pending", events: by("ml") },
    { key: "diagnosis", icon: Stethoscope, label: "Diagnosis & confidence", tone: t(!!dx?.failure_mode, anyFail("diagnosis") || (dx && !dx.failure_mode), dx && dx.confidence < 0.8), summary: dx ? `${dx.failure_mode?.replace(/_/g, " ").toLowerCase() ?? "no result"} · confidence ${dx.confidence ?? "–"}` : "Pending", events: by("diagnosis") },
    { key: "evidence", icon: FileText, label: "Evidence", tone: t(!!dx?.sop, !!dx && !dx.sop), summary: dx ? (dx.sop ? `${dx.sop.doc_id} v${dx.sop.version} (approved ${dx.sop.approval_date}) + ${dx.citations.length} citations` : "No eligible current SOP retrieved") : "Pending", events: [] },
    { key: "safety", icon: ShieldAlert, label: "Safety gate", tone: t(sf?.decision === "PASS" || (sf?.decision === "HUMAN_SAFETY_APPROVAL" && !!wo?.draft), ["NO_VALID_SOP", "REFUSE_EHS_ESCALATION"].includes(sf?.decision), sf?.decision === "HUMAN_SAFETY_APPROVAL" && !wo?.draft), summary: sf ? `${sf.decision.replace(/_/g, " ").toLowerCase()}${sf.restricted_parts?.length ? ` · HV-restricted ${sf.restricted_parts.map((p: any) => p.part_number).join(", ")}` : ""}` : "Pending", events: by("safety") },
    { key: "wo", icon: ClipboardCheck, label: "Work order", tone: t(wo?.status === "RELEASED" || wo?.status === "SCHEDULED", anyFail("wo"), !!wo?.draft && !["RELEASED", "SCHEDULED"].includes(wo?.status)), summary: wo?.draft ? `${wo.cmms_id ?? "not created"} · ${(wo.status ?? "draft").toLowerCase()} · ${wo.draft.priority} · ${wo.draft.estimated_duration_hours} h` : "Pending", events: by("wo") },
    { key: "planning", icon: CalendarClock, label: "Production-aware window", tone: t(!!sc?.selected_window, anyFail("planning"), !!sc?.conflict && !sc?.selected_window), summary: sc?.selected_window ? `Confirmed ${fmtTs(sc.selected_window.start)} for ${sc.selected_window.duration_hours} h` : sc?.conflict ? `Conflict · ${sc.conflict.status.toLowerCase()}` : "Pending", events: by("planning") },
    { key: "spares", icon: Package, label: "Spares", tone: t(sp?.plan?.length > 0 && sp.plan.every((r: any) => r.route === "PROCURE" || r.result), anyFail("spares")), summary: sp?.plan?.length ? sp.plan.map((r: any) => `${r.part_number} ${r.route.replace(/_/g, " ").toLowerCase()}`).join(" · ") : "Pending", events: by("spares") },
    { key: "procurement", icon: ShoppingCart, label: "Procurement", tone: t(pc?.status === "RELEASED" || (!!sp?.plan?.length && !pc?.items?.length && ["FINALIZE", "PROCUREMENT", "PR_APPROVAL"].includes(s.stage)), pc?.status === "REJECTED" || anyFail("procurement"), pc?.status === "PENDING_APPROVAL"), summary: pc?.items?.length ? pc.items.map((i: any) => `${i.pr_number ?? "draft"} ${inrShort(i.amount)} ${i.status.toLowerCase().replace(/_/g, " ")}`).join(" · ") : sp?.plan?.length ? "Not required" : "Pending", events: by("procurement") },
    { key: "approval", icon: UserCheck, label: "Human approvals", tone: t((s.approvals || []).length > 0 && !pend.length, (s.approvals || []).some((a: any) => a.status === "REJECTED"), pend.length > 0), summary: (s.approvals || []).map((a: any) => `${a.gate_label}: ${a.status.toLowerCase()}`).join(" · ") || "None yet", events: by("approval") },
    { key: "action", icon: Send, label: "Controlled actions", tone: t(s.status === "READY_FOR_MAINTENANCE", anyFail("action"), s.status === "QUEUED_OFFLINE"), summary: `${(s.actions || []).filter((a: any) => a.status === "CONFIRMED").length} confirmed · ${(s.actions || []).filter((a: any) => a.status === "QUEUED").length} queued · ${(s.actions || []).filter((a: any) => ["FAILED", "BLOCKED"].includes(a.status)).length} failed or blocked`, events: by("action") },
  ];
}

function Timeline({ nodes }: { nodes: Node[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="timeline">
      {nodes.map((n, i) => {
        const last = n.events[n.events.length - 1];
        const c = TONE_COLOR[n.tone];
        const done = n.tone === "ok";
        const Icon = n.icon;
        return (
          <li key={n.key} className="tl-node">
            <span className="tl-rail"><motion.span className="tl-rail-fill" style={{ ["--c" as any]: "var(--label-2)" }} initial={false}
              animate={{ scaleY: done ? 1 : 0 }} transition={{ duration: 0.4, ease: ease.inOut, delay: done ? i * 0.04 : 0 }} /></span>
            <span className="tl-disc">
              <span className="tl-disc-bg" style={{ background: n.tone ? `color-mix(in srgb, ${c} 16%, transparent)` : "var(--fill)", transition: "background-color 240ms ease" }} />
              <Icon size={15} color={c} style={{ transition: "color 240ms ease" }} />
            </span>
            <div style={{ minWidth: 0 }}>
              <div className="tl-head">
                <b>{n.label}</b>
                {last && <span className="tl-meta tnum">{fmtTs(last.ts).slice(11)}{last.latency_ms ? ` · ${last.latency_ms} ms` : ""}{last.tool ? ` · ${last.tool}` : ""}{last.retry_count ? ` · ${last.retry_count} retries` : ""}</span>}
                {n.events.length > 0 && (
                  <button className="plain" style={{ height: 22 }} onClick={() => setOpen(open === n.key ? null : n.key)} aria-expanded={open === n.key}>
                    {n.events.length} events <motion.span animate={{ rotate: open === n.key ? 180 : 0 }} transition={spring} style={{ display: "inline-flex" }}><ChevronDown size={13} /></motion.span>
                  </button>
                )}
              </div>
              <div className="tl-body"><Swap k={n.summary}>{n.summary}</Swap></div>
              <Collapse open={!!last?.error}><div className="tl-err">{last?.error}</div></Collapse>
              <Collapse open={open === n.key}>
                <div style={{ marginTop: 8, borderRadius: 10, overflow: "hidden", boxShadow: "0 0 0 0.5px var(--separator)" }}>
                  <table>
                    <thead><tr><th>Time</th><th>Component</th><th>Event</th><th>Decision</th><th>Status</th><th>Detail</th></tr></thead>
                    <tbody>{n.events.map((e) => (
                      <tr key={e.id}><td className="small tnum">{e.ts.slice(11, 19)}</td><td className="small">{e.component}</td><td className="small id">{e.event}</td><td className="small">{e.decision}</td>
                        <td><Badge s={e.status} /></td><td className="small muted" style={{ maxWidth: 420, wordBreak: "break-word" }}><span className="clamp">{e.error || e.output_summary || e.input_summary}</span></td></tr>))}</tbody>
                  </table>
                </div>
              </Collapse>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function DiagnosisTab({ s }: { s: any }) {
  const d = s.diagnosis;
  if (!d) return <Empty icon={Stethoscope}>Diagnosis has not run yet.</Empty>;
  return (
    <div className="grid g2">
      <div className="panel">
        <CardHead title="Diagnosis" icon={Stethoscope} trailing={d.is_stub ? <Stub label="Stub RAG · no LLM" /> : <Badge s={`${d.adapter ?? "R3"} · ${d.rag_version}`} t="ok" raw />} />
        <KV rows={[["Likely failure", <b>{d.failure_mode?.replace(/_/g, " ").toLowerCase() ?? "no result"}</b>],
          ["Confidence", <span className="tnum">{d.confidence}{d.status ? <span className="muted small"> · share of weighted repair history</span> : null}</span>],
          ...(d.status ? [["Adapter status", <Badge s={d.status} />] as [string, any], ["Eligible SOP sections", d.eligible_sop_count] as [string, any]] : []),
          ["Current SOP", d.sop ? `${d.sop.doc_id} v${d.sop.version}` : <span style={{ color: "var(--red)" }}>None eligible</span>], ["SOP approved", d.sop?.approval_date],
          ["Machine model", s.machine.model], ["Recommended action", d.recommended_action], ["Retrieval", <span className="id">{d.rag_version}</span>]]} />
        <div className="sep" />
        <h3>Explanation</h3>
        <div className="small">{d.explanation}</div>
        <div className="sep" />
        <h3>Alternatives considered</h3>
        <div className="row">{(d.alternatives || []).map((a: any) => <span key={a.failure_mode} className="badge b-muted">{a.failure_mode.replace(/_/g, " ").toLowerCase()} · {a.score}</span>)}</div>
        <div className="small muted" style={{ marginTop: 10 }}>{d.status
          ? "Routing follows the adapter's status: OK continues, LOW_CONFIDENCE goes to Maintenance Manager review, restricted work is refused. R4's safety gate re-checks the SOP independently."
          : "Routing: ≥ 0.80 continue · 0.60–0.79 Maintenance Manager review · < 0.60 human diagnosis (configurable)."}</div>
        {d.excluded_sops?.length > 0 && (<><div className="sep" /><h3>SOPs excluded by the retrieval filter</h3>
          <div className="small muted">{d.excluded_sops.slice(0, 8).join(" · ")}</div></>)}
      </div>
      <div className="panel">
        <CardHead title="Required parts" icon={Package} />
        <table>
          <thead><tr><th>Part</th><th>Description</th><th className="num">Unit</th><th>Basis</th></tr></thead>
          <tbody>{d.required_parts.map((p: any) => <tr key={p.part_number}><td className="id">{p.part_number}</td><td className="small">{p.description}</td><td className="num">{inrShort(p.unit_cost_inr)}</td><td className="small muted">{p.basis.join("; ")}</td></tr>)}</tbody>
        </table>
        {d.parts_validation?.some((p: any) => !p.kept) && (<>
          <h3 style={{ marginTop: 12 }}>Proposed parts dropped by R4 validation</h3>
          {d.parts_validation.filter((p: any) => !p.kept).map((p: any) => (
            <div key={p.part_number} className="check"><Badge s="Dropped" t="warn" raw /> <span className="id small">{p.part_number}</span> <span className="small muted">{p.description} — {p.reason.replace(/^dropped: /, "")}</span></div>
          ))}
        </>)}
        <div className="sep" />
        <CardHead title="Evidence" icon={BookOpen} />
        {d.citations.map((c: any, i: number) => (
          <div key={i} className="check" style={{ alignItems: "flex-start" }}>
            <Badge s={c.source_type === "SOP" ? "SOP" : c.source_type === "OEM_MANUAL" ? "Manual" : "History"} t={c.source_type === "SOP" ? "ok" : "muted"} raw />
            <div style={{ minWidth: 0 }}><span className="id small">{c.doc_id} {c.version && `v${c.version}`}</span> <span className="small muted">{c.section}</span><div className="small muted clamp">{c.snippet}</div></div>
          </div>
        ))}
        {d.sop_candidates?.length > 0 && (<>
          <div className="sep" />
          <h3>SOP versions considered</h3>
          {d.sop_candidates.map((c: any) => <div key={c.doc_id + c.version} className="check"><Badge s={c.eligible ? "Eligible" : "Not eligible"} t={c.eligible ? "ok" : "bad"} raw /> <span className="id small">{c.doc_id} v{c.version}</span> <span className="small muted">{c.status}</span></div>)}
        </>)}
      </div>
    </div>
  );
}

function SafetyTab({ s }: { s: any }) {
  const sf = s.safety;
  if (!sf) return <Empty icon={ShieldAlert}>The safety gate has not been evaluated yet.</Empty>;
  const checks = sf.checks?.length ? sf.checks : [];
  const flag = (label: string, on: boolean, toneOn: string, note?: string) => <div className="check"><Badge s={on ? "Yes" : "No"} t={on ? toneOn : "ok"} raw /> {label} {note && <span className="small muted">{note}</span>}</div>;
  return (
    <div className="grid g2">
      <div className="panel">
        <CardHead title="Deterministic safety gate" icon={ShieldAlert} trailing={<Badge s={sf.decision} />} />
        {checks.map((c: any) => <div className="check" key={c.check}><Badge s={c.pass ? "Pass" : "Fail"} t={c.pass ? "ok" : "bad"} raw /> {c.check.replace(/_/g, " ")} <span className="small muted">{c.detail}</span></div>)}
        {flag("High-voltage or confined-space work", sf.restricted_work, "bad")}
        {flag("LOTO required", sf.loto_required, "info", sf.loto_sop ? `${sf.loto_sop.doc_id} v${sf.loto_sop.version}` : "")}
        {flag("Safety-sensitive activity", sf.safety_sensitive, "warn")}
        <div className="sep" />
        {sf.reasons?.map((r: string) => <div className="small" key={r} style={{ marginBottom: 4 }}>• {r}</div>)}
        {(sf.all_version_checks || []).length > 0 && sf.decision === "NO_VALID_SOP" && (
          <div style={{ marginTop: 10 }}>
            <h3>All versions checked</h3>
            {sf.all_version_checks.map((v: any) => <div key={v.version} className="small" style={{ marginBottom: 4 }}><b>{v.doc_id} v{v.version}</b> ({v.status}) — {v.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join("; ")}</div>)}
          </div>
        )}
      </div>
      <div className="panel">
        <CardHead title="Section control" icon={ListChecks} />
        {sf.allowed_sections?.map((x: any) => <div className="check" key={x.section}><Badge s="Allowed" t="ok" raw /> {x.section}</div>)}
        {sf.blocked_sections?.map((x: any) => <div className="check" key={x.section}><Badge s="Withheld" t="bad" raw /> {x.section} <span className="small muted">{x.reason?.toLowerCase()}</span></div>)}
        <div className="small muted" style={{ marginTop: 10 }}>High-voltage and confined-space steps are never placed in a work order or shown to technicians.</div>
        {sf.restricted_parts?.length > 0 && (<><div className="sep" /><h3>Permit-holder scope</h3>
          {sf.restricted_parts.map((p: any) => <div key={p.part_number} className="notice bad" style={{ marginBottom: 6 }}><Zap size={16} /><div><span className="id">{p.part_number}</span> {p.description} — {p.reason}</div></div>)}</>)}
      </div>
    </div>
  );
}

function WorkOrderTab({ s }: { s: any }) {
  const d = s.work_order?.draft;
  if (!d) return <Empty icon={ClipboardCheck}>No work order drafted yet.</Empty>;
  return (
    <div className="panel">
      <CardHead title={d.title} icon={ClipboardCheck} trailing={<><span className="id">{s.work_order.cmms_id ?? "Not yet in CMMS"}</span><Badge s={s.work_order.status ?? "DRAFT"} /></>} />
      <div className="grid g2">
        <KV rows={[["Issue", d.failure_mode.replace(/_/g, " ").toLowerCase()], ["Priority", d.priority], ["Predicted window", s.ml?.predicted_failure_window],
          ["Estimated duration", `${d.estimated_duration_hours} h`], ["Duration basis", d.duration_basis], ["Diagnosis confidence", s.diagnosis?.confidence],
          ["SOP references", d.sop_references.map((r: any) => `${r.doc_id} v${r.version}`).join(", ")], ["Tools", d.tools.join("; ") || "–"],
          ["Parts", d.parts.map((p: any) => `${p.part_number} ×${p.qty}`).join(", ")], ["Trace", <span className="id">{s.trace_id}</span>]]} />
        <div><h3>Description</h3><div className="small">{d.description}</div></div>
      </div>
      <div className="sep" />
      <div className="grid g2">
        <div><h3>Lock-out / tag-out (eligible SOP-GEN-001)</h3><ol className="steps small">{d.loto_steps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol></div>
        <div><h3>Work steps (eligible SOP, permitted sections only)</h3><ol className="steps small">{d.steps.map((x: string, i: number) => <li key={i} style={x.startsWith("ELECTRICAL") ? { color: "var(--red)" } : {}}>{x}</li>)}</ol></div>
      </div>
    </div>
  );
}

function PlanningTab({ s }: { s: any }) {
  const sc = s.schedule;
  const { data: plan } = useApi<any>(sc?.proposal ? `/api/planning/${s.machine.machine_id}?duration_hours=8&days=7` : null);
  if (!sc?.proposal) return <Empty icon={CalendarClock}>Scheduling has not been reached.</Empty>;
  const win = sc.selected_window ? { start: sc.selected_window.start, hours: sc.selected_window.duration_hours, label: "Booked window" }
    : sc.next_start ? { start: sc.next_start, hours: sc.duration_hours, label: "Requested window" } : null;
  return (
    <>
    <div className="panel" style={{ marginBottom: 16 }}>
      <CardHead title="Production around the window" icon={CalendarClock} />
      {plan ? <ShiftTimeline schedule={plan.schedule} now={plan.sim_clock} window={win} /> : <div className="muted small">Loading schedule…</div>}
    </div>
    <div className="grid g2">
      <div className="panel">
        <CardHead title="Recommendation" icon={CalendarClock} />
        <KV rows={[["Duration", `${sc.duration_hours} h`], ["Latest safe completion", fmtTs(sc.proposal.deadline)], ["Requested start", fmtTs(sc.next_start)],
          ["Risk if deferred", sc.proposal.risk_if_deferred.toLowerCase()], ["Planner response", sc.request ? <><Badge s={sc.request.status} /> <span className="small">{sc.request.planner_message}</span></> : "–"],
          ["Selected window", sc.selected_window ? `${fmtTs(sc.selected_window.start)} · ${sc.selected_window.request_id}` : "–"],
          ["Planner decision", sc.planner_decision ? `${sc.planner_decision.choice.replace(/_/g, " ")} · ${sc.planner_decision.by ?? sc.planner_decision.approved_by ?? ""}` : "–"]]} />
        <div className="sep" />
        {sc.proposal.rationale.map((r: string) => <div key={r} className="small" style={{ marginBottom: 4 }}>• {r}</div>)}
      </div>
      <div className="panel tight">
        <CardHead title="Windows considered" icon={ListChecks} />
        <table>
          <thead><tr><th>Start</th><th>End</th><th className="num">Displaces</th><th>Worst</th><th className="num">Notice h</th><th>In time</th></tr></thead>
          <tbody>{sc.proposed_windows.map((w: any, i: number) => <tr key={i}><td className="small tnum">{fmtTs(w.start)}</td><td className="small tnum">{fmtTs(w.end)}</td><td className="num">{w.displaced_qty}</td><td><Badge s={w.worst_priority_displaced} t="muted" raw /></td><td className="num">{w.notice_hours}</td><td>{w.before_deadline ? "Yes" : "No"}</td></tr>)}</tbody>
        </table>
        {sc.conflict && <div style={{ padding: "12px 20px 16px" }}><h3>Conflict</h3><div className="small">{sc.conflict.message}</div>
          {sc.conflict.conflicts.map((c: any, i: number) => <div key={i} className="small id">{c.order_priority} · {c.customer} · qty {c.planned_qty} · {fmtTs(c.shift_start)}</div>)}</div>}
      </div>
    </div>
    </>
  );
}

function SparesTab({ s }: { s: any }) {
  const plan = s.spares?.plan ?? [];
  const items = s.procurement?.items ?? [];
  if (!plan.length) return <Empty icon={Package}>The spares check has not been reached.</Empty>;
  return (
    <>
      <div className="panel tight">
        <CardHead title="Parts routing" icon={Package} />
        <table>
          <thead><tr><th>Part</th><th>Description</th><th className="num">Qty</th><th>Available P1 / P2 / P3</th><th>Route</th><th>Rationale</th><th>Result</th></tr></thead>
          <tbody>{plan.map((r: any) => (
            <tr key={r.part_number}><td className="id">{r.part_number}</td><td className="small">{r.description}</td><td className="num">{r.qty}</td>
              <td className="tnum small">{r.stock.map((x: any) => x.available).join(" / ")}</td><td><Badge s={r.route} t={r.route === "RESERVE_LOCAL" ? "ok" : r.route === "TRANSFER" ? "teal" : "warn"} /></td>
              <td className="small muted">{r.rationale}</td><td className="small id">{r.result ? Object.values(r.result).join(" · ") : r.route === "PROCURE" ? "See procurement" : "Pending"}</td></tr>))}</tbody>
        </table>
      </div>
      <div className="panel">
        <CardHead title="Where each part comes from" icon={Package} />
        {plan.map((r: any) => (
          <div key={r.part_number} style={{ marginBottom: 12 }}>
            <div><span className="id">{r.part_number}</span> <span className="small muted">{r.description} · qty {r.qty}</span></div>
            <PartsJourney row={r} pr={items.find((i: any) => i.part_number === r.part_number)} />
          </div>
        ))}
      </div>
      {items.map((i: any) => (
        <div className="panel" key={i.part_number}>
          <CardHead title={<>Procurement · <span className="id">{i.part_number}</span></>} icon={ShoppingCart} trailing={<><span className="id">{i.pr_number ?? "Draft"}</span><Badge s={i.status} /></>} />
          <KV rows={[["Amount (deterministic)", <b className="tnum">{inr(i.amount)}</b>], ["Approval rule", i.requires_approval ? "Above ₹2,00,000 → Procurement Manager approval" : "Up to ₹2,00,000 → auto-release"],
            ["Supplier", `${i.choice.supplier_id} ${i.choice.supplier_name ?? ""}${i.choice.express ? " · express" : ""}`], ["Basis", i.choice.basis],
            ["Needed by", i.draft_pr.needed_by], ["Expected delivery", i.expected_delivery ?? "–"],
            ["Procurement notice", `${i.notice_days} d vs ${i.notice_target_days} d target${i.notice_days < i.notice_target_days ? " · short notice" : ""}`]]} />
          <Notice tone="warn" show={!!i.shortfall}>No supplier can deliver by the needed-by date; the fastest option was chosen — the window may need to move.</Notice>
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>Supplier</th><th>Type</th><th className="num">Lead d</th><th className="num">Express d</th><th className="num">Price</th><th className="num">On-time</th><th>Valid until</th><th>Meets need</th></tr></thead>
            <tbody>{i.quotes.map((q: any) => <tr key={q.supplier_id} className={q.supplier_id === i.choice.supplier_id ? "sel" : ""}><td>{q.supplier_id} <span className="muted small">{q.supplier_name}</span></td><td className="small">{q.preferred ? "Preferred" : "Alternate"}</td>
              <td className="num">{q.lead_time_days}</td><td className="num">{q.express_lead_time_days} <span className="muted">+{q.express_surcharge_pct}%</span></td><td className="num">{inr(q.price_inr)}</td><td className="num">{q.on_time_pct}%</td>
              <td className="small tnum">{q.quote_valid_until}</td><td className="small">{q.normal_meets_need ? "Standard" : q.express_meets_need ? "Express only" : "No"}</td></tr>)}</tbody>
          </table>
        </div>
      ))}
    </>
  );
}

function ActionsTab({ s }: { s: any }) {
  return (
    <>
      <div className="panel tight">
        <CardHead title="Action Layer writes (idempotent)" icon={Send} />
        <table>
          <thead><tr><th>Idempotency key</th><th>Action</th><th>Status</th><th className="num">Attempts</th><th>Approval</th><th>Response / error</th></tr></thead>
          <tbody>{(s.actions || []).map((a: any) => (
            <tr key={a.idempotency_key}><td className="id small">{a.idempotency_key}</td><td className="small id">{a.action_type}</td><td><Badge s={a.status} /></td><td className="num">{a.attempts}</td>
              <td className="id small">{a.approval_id}</td><td className="small muted" style={{ maxWidth: 420, wordBreak: "break-word" }}><span className="clamp">{a.error ? String(a.error) : JSON.stringify(a.response)}</span></td></tr>))}</tbody>
        </table>
        {!s.actions?.length && <Empty icon={Send}>No enterprise writes yet.</Empty>}
      </div>
      <div className="panel tight">
        <CardHead title="Offline and deferred queue" icon={RotateCcw} />
        <table>
          <thead><tr><th>Queue</th><th>Kind</th><th>Action</th><th>Status</th><th>Reason</th><th>Queued</th><th>Processed</th></tr></thead>
          <tbody>{(s.queue || []).map((q: any) => <tr key={q.queue_id}><td className="id small">{q.queue_id}</td><td className="small">{q.kind.replace(/_/g, " ").toLowerCase()}</td><td className="id small">{q.action_type}</td><td><Badge s={q.status} /></td><td className="small muted">{q.reason}</td><td className="small tnum">{fmtTs(q.queued_at)}</td><td className="small tnum">{fmtTs(q.processed_at)}</td></tr>)}</tbody>
        </table>
        {!s.queue?.length && <Empty icon={RotateCcw}>Nothing queued.</Empty>}
      </div>
    </>
  );
}

const TABS = ["Timeline", "Diagnosis", "Safety", "Work order", "Planning", "Spares & procurement", "Approvals", "Actions & queue", "Raw state"] as const;

export default function WorkflowDetail() {
  const { id } = useParams();
  const { data: s, error, reload } = useApi<any>(`/api/workflows/${id}`, 2500);
  const { data: ev } = useApi<any[]>(`/api/workflows/${id}/events`, 2500);
  const tabs = useTabs(TABS);
  const toast = useToast();
  const confirm = useConfirm();
  const { role } = useIdentity();

  if (!s) return <><Notice tone="bad" show={!!error}>{error}</Notice>{!error && <PageSkeleton rows={8} />}</>;
  const nodes = buildNodes(s, ev ?? []);
  const pending = (s.approvals || []).filter((a: any) => a.status === "PENDING");
  const terminal = ["READY_FOR_MAINTENANCE", "COMPLETED", "FAILED_SAFE", "SAFETY_BLOCKED", "ESCALATED", "REJECTED", "MONITORING_ONLY", "CANCELLED"].includes(s.status);
  const tone = ["FAILED_SAFE", "SAFETY_BLOCKED", "REJECTED"].includes(s.status) ? "bad" : s.status === "READY_FOR_MAINTENANCE" ? "ok" : s.status === "ESCALATED" || s.status.startsWith("WAITING") || s.status === "QUEUED_OFFLINE" || s.status === "HELD_DEPENDENCY" ? "warn" : "info";

  async function resume() {
    try { await api(`/api/workflows/${id}/resume`, { method: "POST" }); toast({ tone: "info", title: "Resuming workflow", detail: "Dependencies are re-checked before anything is written." }); reload(); }
    catch (e) { toast({ tone: "bad", title: "Could not resume", detail: (e as Error).message }); }
  }
  async function cancel() {
    const ok = await confirm({ title: "Cancel this workflow?", body: "Pending approvals are cancelled and queued actions discarded. Writes already confirmed in enterprise systems are not undone.", confirmLabel: "Cancel workflow", cancelLabel: "Keep workflow", tone: "danger", icon: <span className="icon-chip" style={{ ["--c" as any]: "var(--red)", width: 40, height: 40, borderRadius: 12 }}><XCircle size={20} /></span> });
    if (!ok) return;
    try { await api(`/api/workflows/${id}/cancel`, { method: "POST" }); toast({ tone: "warn", title: "Workflow cancelled", detail: id, cue: "success" }); reload(); }
    catch (e) { toast({ tone: "bad", title: "Could not cancel", detail: (e as Error).message }); }
  }

  return (
    <>
      <PageHead
        eyebrow={<><Link to="/workflows">Workflows</Link><span>›</span><span className="id">{s.trace_id}</span></>}
        title={<span className="row" style={{ gap: 12 }}><span className="id" style={{ fontSize: 26, fontFamily: "var(--font)", letterSpacing: "-0.02em" }}>{s.workflow_id}</span><Badge s={s.status} /></span>}
        sub={<><ViewLink to={`/machines/${s.machine.machine_id}`}>{s.machine.machine_id}</ViewLink> · {s.machine.model} · {s.trigger.source === "operator" ? `operator report “${s.trigger.symptom}”` : "historian warning"}</>}
        actions={<>
          <AnimatePresence>{["HELD_DEPENDENCY", "QUEUED_OFFLINE"].includes(s.status) && <motion.span key="r" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}><button className="primary" onClick={resume}><RotateCcw size={14} /> Retry now</button></motion.span>}</AnimatePresence>
          {!terminal && role === "Maintenance Manager" && <button className="danger" onClick={cancel}><XCircle size={14} /> Cancel</button>}
          {canView(role, "audit") && <Link to={`/audit?workflow_id=${id}`}><button><ScrollText size={14} /> Audit trail</button></Link>}
        </>} />
      <Notice tone={tone} show={!!s.waiting_reason}><b><Swap k={s.status} inline>{s.status.replace(/_/g, " ").toLowerCase().replace(/^./, (c: string) => c.toUpperCase())}</Swap></b> — <Swap k={s.waiting_reason ?? ""} inline>{s.waiting_reason}</Swap></Notice>
      <Notice tone="stub" icon={FlaskConical} show={s.stubs_in_use?.length > 0}>Running with teammate <b>stubs</b>: {s.stubs_in_use?.join(", ")}. Outputs are computed live from real data, but this is not R2's model or R3's RAG.</Notice>
      <Notice tone="warn" show={!!s.edge_mode}>Plant 2 edge mode: sensor data from the edge gateway; cloud-dependent steps are deferred to the offline queue and replayed on reconnect.</Notice>
      {s.job && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <CardHead title="Maintenance job" icon={ListChecks} />
          <JobCard w={{ workflow_id: s.workflow_id, cmms_id: s.work_order.cmms_id, machine_id: s.machine.machine_id, plant: s.machine.plant, draft: s.work_order.draft,
            scheduled: s.schedule?.selected_window?.start, job: s.job }} onChange={reload} />
        </div>
      )}
      <AnimatePresence initial={false}>
        {pending.map((a: any) => (
          <motion.div key={a.approval_id} layout {...cardPresence} style={{ marginBottom: 16, overflow: "hidden" }}>
            <ApprovalCard a={a} onDone={reload} />
          </motion.div>
        ))}
      </AnimatePresence>
      <motion.div layout transition={spring}>
        <TabBar tabs={TABS} value={tabs.tab} onChange={tabs.set} />
        <TabPanel k={tabs.tab} dir={tabs.dir}>
          {tabs.tab === "Timeline" && (
            <div className="grid g-side">
              <div className="panel"><CardHead title="From sensor warning to controlled action" icon={Gauge} /><Timeline nodes={nodes} /></div>
              <div className="panel">
                <CardHead title="Summary" icon={ListChecks} />
                <KV rows={[["Stage", <span className="id"><Swap k={s.stage} inline>{s.stage}</Swap></span>], ["Created (sim)", fmtTs(s.sim_created_at)], ["Updated", fmtTs(s.updated_at)], ["Steps executed", s.steps_executed],
                  ["Retries", s.retry_count], ["Downtime cost", `${inrShort(s.machine.downtime_cost_inr_per_hour)} / h`],
                  ["Readiness", s.readiness ? (s.readiness.parts_ready_for_window ? "Parts ready for window" : "Issues flagged") : "–"]]} />
                <div style={{ marginTop: 10 }}>{s.readiness?.issues?.map((i: string) => <Notice key={i} tone="warn">{i}</Notice>)}</div>
                {s.errors?.length > 0 && <><div className="sep" /><h3>Errors — never reported as success</h3>{s.errors.map((e: any, i: number) => <div key={i} className="small" style={{ color: "var(--red)", marginBottom: 4 }}>{e.stage ?? e.action}: {typeof e.error === "string" ? e.error : JSON.stringify(e.error)}</div>)}</>}
              </div>
            </div>
          )}
          {tabs.tab === "Diagnosis" && <DiagnosisTab s={s} />}
          {tabs.tab === "Safety" && <SafetyTab s={s} />}
          {tabs.tab === "Work order" && <WorkOrderTab s={s} />}
          {tabs.tab === "Planning" && <PlanningTab s={s} />}
          {tabs.tab === "Spares & procurement" && <SparesTab s={s} />}
          {tabs.tab === "Approvals" && ((s.approvals || []).length ? s.approvals.map((a: any) => <div key={a.approval_id} style={{ marginBottom: 16 }}><ApprovalCard a={a} onDone={reload} /></div>) : <Empty icon={UserCheck}>No approvals requested.</Empty>)}
          {tabs.tab === "Actions & queue" && <ActionsTab s={s} />}
          {tabs.tab === "Raw state" && <div className="panel"><Json v={s} /></div>}
        </TabPanel>
      </motion.div>
    </>
  );
}
