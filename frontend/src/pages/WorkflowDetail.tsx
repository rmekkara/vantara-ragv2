import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, fmtTs, inr, pct, useApi } from "../api";
import ApprovalCard from "../components/ApprovalCard";
import { Badge, Empty, Err, Json, KV, Stub } from "../components/ui";

type Node = { key: string; label: string; tone: string; summary: string; events: any[] };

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
  if (e.component === "OfflineQueue") return "action";
  if (e.component === "ActionLayer" || e.event === "maintenance_readiness") return "action";
  return "orchestrator";
};

function buildNodes(s: any, events: any[]): Node[] {
  const by = (k: string) => events.filter((e) => NODE_OF(e) === k);
  const anyFail = (k: string) => by(k).some((e) => e.status === "FAILED" || e.status === "BLOCKED");
  const t = (cond: boolean, bad = false, warn = false) => (bad ? "bad" : warn ? "warn" : cond ? "ok" : "");
  const dq = s.data_quality, ml = s.ml, dx = s.diagnosis, sf = s.safety, wo = s.work_order, sc = s.schedule, sp = s.spares, pc = s.procurement;
  const pend = (s.approvals || []).filter((a: any) => a.status === "PENDING");
  return [
    { key: "sensor", label: "Sensor data", tone: t(!!dq, dq && !dq.usable, dq?.degraded), summary: dq ? `${dq.rows} rows from ${dq.source}${dq.degraded ? " (degraded)" : ""}; issues: ${dq.issues.join(", ") || "none"}` : "pending", events: by("sensor") },
    { key: "ml", label: "ML prediction", tone: t(!!ml, anyFail("ml"), ml?.risk === "HIGH"), summary: ml ? `risk ${ml.risk} · anomaly ${ml.anomaly_score} · health ${ml.health_score} · window ${ml.predicted_failure_window ?? "–"} · ${ml.model_version}${ml.scored_at_edge ? " · scored at edge" : ""}` : "pending", events: by("ml") },
    { key: "diagnosis", label: "Diagnosis + confidence", tone: t(!!dx?.failure_mode, anyFail("diagnosis") || (dx && !dx.failure_mode), dx && dx.confidence < 0.8), summary: dx ? `${dx.failure_mode ?? "no result"} · confidence ${dx.confidence ?? "–"} · ${dx.rag_version}` : "pending", events: by("diagnosis") },
    { key: "evidence", label: "Evidence", tone: t(!!dx?.sop, !!dx && !dx.sop), summary: dx ? (dx.sop ? `${dx.sop.doc_id} v${dx.sop.version} (approved ${dx.sop.approval_date}) + ${dx.citations.length} citations` : "no eligible current SOP retrieved") : "pending", events: [] },
    { key: "safety", label: "Safety gate", tone: t(sf?.decision === "PASS" || (sf?.decision === "HUMAN_SAFETY_APPROVAL" && !!wo?.draft), ["NO_VALID_SOP", "REFUSE_EHS_ESCALATION"].includes(sf?.decision), sf?.decision === "HUMAN_SAFETY_APPROVAL" && !wo?.draft), summary: sf ? `${sf.decision}${sf.restricted_parts?.length ? ` · HV-restricted: ${sf.restricted_parts.map((p: any) => p.part_number).join(", ")}` : ""}` : "pending", events: by("safety") },
    { key: "wo", label: "Work order", tone: t(wo?.status === "RELEASED" || wo?.status === "SCHEDULED", anyFail("wo"), !!wo?.draft && !["RELEASED", "SCHEDULED"].includes(wo?.status)), summary: wo?.draft ? `${wo.cmms_id ?? "not created"} · ${wo.status ?? "draft"} · ${wo.draft.priority} · ${wo.draft.estimated_duration_hours} h` : "pending", events: by("wo") },
    { key: "planning", label: "Production-aware window", tone: t(!!sc?.selected_window, anyFail("planning"), !!sc?.conflict && !sc?.selected_window), summary: sc?.selected_window ? `confirmed ${fmtTs(sc.selected_window.start)} for ${sc.selected_window.duration_hours} h` : sc?.conflict ? `conflict: ${sc.conflict.status}` : "pending", events: by("planning") },
    { key: "spares", label: "Spares", tone: t(sp?.plan?.length > 0 && sp.plan.every((r: any) => r.route === "PROCURE" || r.result), anyFail("spares")), summary: sp?.plan?.length ? sp.plan.map((r: any) => `${r.part_number}: ${r.route}`).join(" · ") : "pending", events: by("spares") },
    { key: "procurement", label: "Procurement", tone: t(pc?.status === "RELEASED", pc?.status === "REJECTED" || anyFail("procurement"), pc?.status === "PENDING_APPROVAL"), summary: pc?.items?.length ? pc.items.map((i: any) => `${i.pr_number ?? "draft"} ${inr(i.amount)} ${i.status}`).join(" · ") : sp?.plan?.length ? "not required" : "pending", events: by("procurement") },
    { key: "approval", label: "Human approvals", tone: t((s.approvals || []).length > 0 && !pend.length, (s.approvals || []).some((a: any) => a.status === "REJECTED"), pend.length > 0), summary: (s.approvals || []).map((a: any) => `${a.gate}: ${a.status}`).join(" · ") || "none yet", events: by("approval") },
    { key: "action", label: "Controlled actions", tone: t(s.status === "READY_FOR_MAINTENANCE", anyFail("action"), s.status === "QUEUED_OFFLINE"), summary: `${(s.actions || []).filter((a: any) => a.status === "CONFIRMED").length} confirmed · ${(s.actions || []).filter((a: any) => a.status === "QUEUED").length} queued · ${(s.actions || []).filter((a: any) => ["FAILED", "BLOCKED"].includes(a.status)).length} failed/blocked`, events: by("action") },
  ];
}

function Timeline({ nodes }: { nodes: Node[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="timeline">
      {nodes.map((n) => {
        const last = n.events[n.events.length - 1];
        return (
          <li key={n.key}>
            <div className={`dot ${n.tone}`} />
            <div>
              <div className="tl-head">
                <b>{n.label}</b>
                {last && <span className="small muted">{fmtTs(last.ts)} {last.latency_ms ? `· ${last.latency_ms} ms` : ""} {last.tool ? `· ${last.tool}` : ""} {last.retry_count ? `· retries ${last.retry_count}` : ""}</span>}
                {n.events.length > 0 && <button style={{ padding: "0 6px" }} onClick={() => setOpen(open === n.key ? null : n.key)}>{open === n.key ? "hide" : `${n.events.length} events`}</button>}
              </div>
              <div className="tl-body">{n.summary}</div>
              {last?.error && <div className="small" style={{ color: "var(--bad)" }}>{last.error}</div>}
              {open === n.key && (
                <table style={{ marginTop: 4 }}>
                  <thead><tr><th>Time</th><th>Component</th><th>Event</th><th>Decision</th><th>Status</th><th>Versions</th><th>Output</th></tr></thead>
                  <tbody>{n.events.map((e) => (
                    <tr key={e.id}><td className="small mono">{e.ts.slice(11, 19)}</td><td className="small">{e.component}</td><td className="small mono">{e.event}</td><td className="small">{e.decision}</td>
                      <td><Badge s={e.status} /></td><td className="small mono">{[e.model_version, e.prompt_version, e.sop_version].filter(Boolean).join(" ")}</td>
                      <td className="small" style={{ maxWidth: 420, wordBreak: "break-word" }}>{e.error || e.output_summary || e.input_summary}</td></tr>))}</tbody>
                </table>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function DiagnosisTab({ s }: { s: any }) {
  const d = s.diagnosis;
  if (!d) return <Empty>Diagnosis not run yet.</Empty>;
  return (
    <div className="grid g2">
      <div className="panel">
        <div className="phead"><h2>Diagnosis</h2><Stub show={d.is_stub} label="STUB RAG (R3 service pending) - no LLM" /></div>
        <KV rows={[["Likely failure", <b>{d.failure_mode ?? "no result"}</b>], ["Confidence", <span className="mono">{d.confidence}</span>],
          ["Current SOP", d.sop ? `${d.sop.doc_id} v${d.sop.version}` : <span style={{ color: "var(--bad)" }}>none eligible</span>], ["SOP approval date", d.sop?.approval_date],
          ["Machine / model match", `${s.machine.model}`], ["Recommended action", d.recommended_action], ["Retrieval version", <span className="mono small">{d.rag_version}</span>]]} />
        <div className="sep" />
        <h3>Explanation</h3>
        <div className="small">{d.explanation}</div>
        <div className="sep" />
        <h3>Alternatives considered</h3>
        <div className="small mono">{(d.alternatives || []).map((a: any) => `${a.failure_mode} ${a.score}`).join(" · ")}</div>
        <div className="small muted" style={{ marginTop: 6 }}>Confidence routing: ≥ 0.80 continue · 0.60–0.79 Maintenance Manager review · &lt; 0.60 human diagnosis (configurable).</div>
      </div>
      <div className="panel">
        <h2>Required parts</h2>
        <table>
          <thead><tr><th>Part</th><th>Description</th><th className="num">Unit ₹</th><th>Basis</th></tr></thead>
          <tbody>{d.required_parts.map((p: any) => <tr key={p.part_number}><td className="mono">{p.part_number}</td><td className="small">{p.description}</td><td className="num">{inr(p.unit_cost_inr)}</td><td className="small">{p.basis.join("; ")}</td></tr>)}</tbody>
        </table>
        <div className="sep" />
        <h2>Evidence citations</h2>
        <table>
          <thead><tr><th>Source</th><th>Doc</th><th>Section</th><th>Snippet</th></tr></thead>
          <tbody>{d.citations.map((c: any, i: number) => (
            <tr key={i}><td><Badge s={c.source_type} t={c.source_type === "SOP" ? "ok" : "muted"} /></td><td className="mono small">{c.doc_id} {c.version && `v${c.version}`}</td><td className="small">{c.section}</td><td className="small" style={{ maxWidth: 300 }}>{c.snippet}</td></tr>))}</tbody>
        </table>
        {d.sop_candidates?.length > 0 && (<>
          <div className="sep" />
          <h3>SOP versions considered</h3>
          {d.sop_candidates.map((c: any) => <div key={c.doc_id + c.version} className="small"><Badge s={c.eligible ? "ELIGIBLE" : "NOT ELIGIBLE"} t={c.eligible ? "ok" : "bad"} /> {c.doc_id} v{c.version} — {c.status}</div>)}
        </>)}
      </div>
    </div>
  );
}

function SafetyTab({ s }: { s: any }) {
  const sf = s.safety;
  if (!sf) return <Empty>Safety gate not evaluated yet.</Empty>;
  const checks = sf.checks?.length ? sf.checks : [];
  return (
    <div className="grid g2">
      <div className="panel">
        <div className="phead"><h2>Deterministic safety gate</h2><Badge s={sf.decision} /></div>
        {checks.map((c: any) => <div className="check" key={c.check}><Badge s={c.pass ? "PASS" : "FAIL"} t={c.pass ? "ok" : "bad"} /> <b>{c.check.replace(/_/g, " ")}</b> <span className="muted">{c.detail}</span></div>)}
        <div className="check"><Badge s={sf.restricted_work ? "YES" : "NO"} t={sf.restricted_work ? "bad" : "ok"} /> <b>high-voltage / confined-space work</b></div>
        <div className="check"><Badge s={sf.loto_required ? "YES" : "NO"} t="info" /> <b>LOTO required</b> <span className="muted">{sf.loto_sop ? `${sf.loto_sop.doc_id} v${sf.loto_sop.version}` : ""}</span></div>
        <div className="check"><Badge s={sf.safety_sensitive ? "YES" : "NO"} t={sf.safety_sensitive ? "warn" : "ok"} /> <b>safety-sensitive activity</b></div>
        <div className="sep" />
        {sf.reasons?.map((r: string) => <div className="small" key={r}>• {r}</div>)}
        {(sf.all_version_checks || []).length > 0 && sf.decision === "NO_VALID_SOP" && (
          <div style={{ marginTop: 8 }}>
            <h3>All versions checked</h3>
            {sf.all_version_checks.map((v: any) => (
              <div key={v.version} className="small" style={{ marginBottom: 4 }}><b>{v.doc_id} v{v.version}</b> ({v.status}) — {v.checks.filter((c: any) => !c.pass).map((c: any) => c.detail).join("; ")}</div>))}
          </div>
        )}
      </div>
      <div className="panel">
        <h2>Section control</h2>
        {sf.allowed_sections?.map((x: any) => <div className="check" key={x.section}><Badge s="ALLOWED" t="ok" /> {x.section}</div>)}
        {sf.blocked_sections?.map((x: any) => <div className="check" key={x.section}><Badge s="WITHHELD" t="bad" /> {x.section} <span className="muted">({x.reason})</span></div>)}
        <div className="small muted" style={{ marginTop: 8 }}>High-voltage and confined-space procedural steps are never placed in a work order or shown to technicians.</div>
        {sf.restricted_parts?.length > 0 && (<><div className="sep" /><h3>Permit-holder scope</h3>
          {sf.restricted_parts.map((p: any) => <div key={p.part_number} className="small"><span className="mono">{p.part_number}</span> {p.description} — {p.reason}</div>)}</>)}
      </div>
    </div>
  );
}

function WorkOrderTab({ s }: { s: any }) {
  const d = s.work_order?.draft;
  if (!d) return <Empty>No work order drafted.</Empty>;
  return (
    <div className="panel">
      <div className="phead"><h2>{d.title}</h2><div className="row"><span className="mono">{s.work_order.cmms_id ?? "not yet in CMMS"}</span><Badge s={s.work_order.status ?? "DRAFT"} /></div></div>
      <div className="grid g2">
        <KV rows={[["Machine", s.machine.machine_id], ["Issue", d.failure_mode], ["Priority", d.priority], ["Predicted window", s.ml?.predicted_failure_window],
          ["Estimated duration", `${d.estimated_duration_hours} h (${d.duration_basis})`], ["Diagnosis confidence", s.diagnosis?.confidence], ["Trace", <span className="mono">{s.trace_id}</span>],
          ["SOP references", d.sop_references.map((r: any) => `${r.doc_id} v${r.version}`).join(", ")], ["Tools", d.tools.join("; ") || "–"],
          ["Parts", d.parts.map((p: any) => `${p.part_number} ×${p.qty}`).join(", ")]]} />
        <div>
          <h3>Description</h3><div className="small">{d.description}</div>
        </div>
      </div>
      <div className="grid g2" style={{ marginTop: 10 }}>
        <div><h3>LOTO steps (eligible SOP-GEN-001)</h3><ol className="steps small">{d.loto_steps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol></div>
        <div><h3>Work steps (eligible SOP, permitted sections only)</h3><ol className="steps small">{d.steps.map((x: string, i: number) => <li key={i} style={x.startsWith("ELECTRICAL") ? { color: "var(--bad)" } : {}}>{x}</li>)}</ol></div>
      </div>
    </div>
  );
}

function PlanningTab({ s }: { s: any }) {
  const sc = s.schedule;
  if (!sc?.proposal) return <Empty>Scheduling not reached.</Empty>;
  return (
    <div className="grid g2">
      <div className="panel">
        <h2>Recommendation</h2>
        <KV rows={[["Duration", `${sc.duration_hours} h`], ["Latest safe completion", fmtTs(sc.proposal.deadline)], ["Requested start", fmtTs(sc.next_start)],
          ["Risk if deferred", sc.proposal.risk_if_deferred], ["Planner response", sc.request ? <><Badge s={sc.request.status} /> {sc.request.planner_message}</> : "–"],
          ["Selected window", sc.selected_window ? `${fmtTs(sc.selected_window.start)} (${sc.selected_window.request_id})` : "–"],
          ["Planner decision", sc.planner_decision ? JSON.stringify(sc.planner_decision) : "–"]]} />
        <div className="sep" />
        {sc.proposal.rationale.map((r: string) => <div key={r} className="small">• {r}</div>)}
      </div>
      <div className="panel">
        <h2>Candidate windows considered</h2>
        <table>
          <thead><tr><th>Start</th><th>End</th><th>Displaces</th><th>Worst</th><th>Notice h</th><th>Before deadline</th></tr></thead>
          <tbody>{sc.proposed_windows.map((w: any, i: number) => <tr key={i}><td className="small">{fmtTs(w.start)}</td><td className="small">{fmtTs(w.end)}</td><td className="num">{w.displaced_qty}</td><td><Badge s={w.worst_priority_displaced} t="muted" /></td><td className="num">{w.notice_hours}</td><td>{w.before_deadline ? "yes" : "no"}</td></tr>)}</tbody>
        </table>
        {sc.conflict && (<><div className="sep" /><h3>Conflict</h3><div className="small">{sc.conflict.message}</div>
          {sc.conflict.conflicts.map((c: any, i: number) => <div key={i} className="small mono">{c.order_priority} · {c.customer} · qty {c.planned_qty} · {fmtTs(c.shift_start)}</div>)}</>)}
      </div>
    </div>
  );
}

function SparesTab({ s }: { s: any }) {
  const plan = s.spares?.plan ?? [];
  const items = s.procurement?.items ?? [];
  if (!plan.length) return <Empty>Spares check not reached.</Empty>;
  return (
    <>
      <div className="panel tight">
        <div className="phead"><h2>Parts routing</h2></div>
        <table>
          <thead><tr><th>Part</th><th>Description</th><th className="num">Qty</th><th>Stock P1 / P2 / P3 (avail)</th><th>Route</th><th>Rationale</th><th>Result</th></tr></thead>
          <tbody>{plan.map((r: any) => (
            <tr key={r.part_number}><td className="mono">{r.part_number}</td><td className="small">{r.description}</td><td className="num">{r.qty}</td>
              <td className="mono small">{r.stock.map((x: any) => `${x.plant}:${x.available}`).join(" / ")}</td><td><Badge s={r.route} t={r.route === "RESERVE_LOCAL" ? "ok" : r.route === "TRANSFER" ? "info" : "warn"} /></td>
              <td className="small">{r.rationale}</td><td className="small mono">{r.result ? Object.values(r.result).join(" · ") : r.route === "PROCURE" ? "see procurement" : "pending"}</td></tr>))}</tbody>
        </table>
      </div>
      {items.map((i: any) => (
        <div className="panel" key={i.part_number}>
          <div className="phead"><h2>Procurement — <span className="mono">{i.part_number}</span></h2><div className="row"><span className="mono">{i.pr_number ?? "draft"}</span><Badge s={i.status} /></div></div>
          <KV rows={[["Amount (deterministic)", <b className="mono">{inr(i.amount)}</b>], ["Approval rule", i.requires_approval ? "> ₹2,00,000 → Procurement Manager approval required" : "≤ ₹2,00,000 → auto-release"],
            ["Chosen supplier", `${i.choice.supplier_id} ${i.choice.supplier_name ?? ""} ${i.choice.express ? "(EXPRESS)" : ""}`], ["Basis", i.choice.basis],
            ["Needed by", i.draft_pr.needed_by], ["Expected delivery", i.expected_delivery ?? "–"],
            ["Procurement notice", `${i.notice_days} d vs target ${i.notice_target_days} d${i.notice_days < i.notice_target_days ? " (short notice)" : ""}`]]} />
          {i.shortfall && <div className="notice warn" style={{ marginTop: 6 }}>No supplier can deliver by the needed-by date; fastest option chosen — window may need to move.</div>}
          <table style={{ marginTop: 8 }}>
            <thead><tr><th>Supplier</th><th>Pref.</th><th className="num">Lead d</th><th className="num">Express d</th><th className="num">Price</th><th className="num">On-time</th><th>Quote valid</th><th>Meets need</th></tr></thead>
            <tbody>{i.quotes.map((q: any) => <tr key={q.supplier_id} className={q.supplier_id === i.choice.supplier_id ? "sel" : ""}><td>{q.supplier_id} {q.supplier_name}</td><td>{q.preferred ? "preferred" : "alternate"}</td>
              <td className="num">{q.lead_time_days}</td><td className="num">{q.express_lead_time_days} (+{q.express_surcharge_pct}%)</td><td className="num">{inr(q.price_inr)}</td><td className="num">{q.on_time_pct}%</td>
              <td className="small">{q.quote_valid_until}</td><td className="small">{q.normal_meets_need ? "standard" : q.express_meets_need ? "express only" : "no"}</td></tr>)}</tbody>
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
        <div className="phead"><h2>Action Layer records (idempotent writes)</h2></div>
        <table>
          <thead><tr><th>Idempotency key</th><th>Action</th><th>Status</th><th className="num">Attempts</th><th>Approval</th><th>Response / error</th></tr></thead>
          <tbody>{(s.actions || []).map((a: any) => (
            <tr key={a.idempotency_key}><td className="mono small">{a.idempotency_key}</td><td className="mono small">{a.action_type}</td><td><Badge s={a.status} /></td><td className="num">{a.attempts}</td>
              <td className="mono small">{a.approval_id}</td><td className="small" style={{ maxWidth: 420, wordBreak: "break-word" }}>{a.error ? String(a.error).slice(0, 300) : JSON.stringify(a.response)?.slice(0, 240)}</td></tr>))}</tbody>
        </table>
        {!s.actions?.length && <Empty>No enterprise writes yet.</Empty>}
      </div>
      <div className="panel tight">
        <div className="phead"><h2>Offline / deferred queue</h2></div>
        <table>
          <thead><tr><th>Queue ID</th><th>Kind</th><th>Action</th><th>Status</th><th>Reason</th><th>Queued</th><th>Processed</th></tr></thead>
          <tbody>{(s.queue || []).map((q: any) => <tr key={q.queue_id}><td className="mono small">{q.queue_id}</td><td>{q.kind}</td><td className="mono small">{q.action_type}</td><td><Badge s={q.status} /></td><td className="small">{q.reason}</td><td className="small">{fmtTs(q.queued_at)}</td><td className="small">{fmtTs(q.processed_at)}</td></tr>)}</tbody>
        </table>
        {!s.queue?.length && <Empty>Nothing queued.</Empty>}
      </div>
    </>
  );
}

const TABS = ["Timeline", "Diagnosis & evidence", "Safety gate", "Work order", "Planning", "Spares & procurement", "Approvals", "Actions & queue", "Raw state"];

export default function WorkflowDetail() {
  const { id } = useParams();
  const { data: s, error, reload } = useApi<any>(`/api/workflows/${id}`, 2500);
  const { data: ev } = useApi<any[]>(`/api/workflows/${id}/events`, 2500);
  const [tab, setTab] = useState(TABS[0]);
  const [msg, setMsg] = useState<string | null>(null);
  if (!s) return <><Err e={error} />{!error && <Empty>Loading…</Empty>}</>;
  const nodes = buildNodes(s, ev ?? []);
  const pending = (s.approvals || []).filter((a: any) => a.status === "PENDING");
  const terminal = ["READY_FOR_MAINTENANCE", "COMPLETED", "FAILED_SAFE", "SAFETY_BLOCKED", "ESCALATED", "REJECTED", "MONITORING_ONLY", "CANCELLED"].includes(s.status);

  async function act(path: string) {
    setMsg(null);
    try { await api(path, { method: "POST" }); reload(); } catch (e) { setMsg((e as Error).message); }
  }
  const tone = ["FAILED_SAFE", "SAFETY_BLOCKED", "REJECTED"].includes(s.status) ? "bad" : s.status === "READY_FOR_MAINTENANCE" ? "ok" : s.status === "ESCALATED" || s.status.startsWith("WAITING") || s.status === "QUEUED_OFFLINE" || s.status === "HELD_DEPENDENCY" ? "warn" : "info";
  return (
    <>
      <div className="page-head">
        <h1 className="mono">{s.workflow_id}</h1>
        <Badge s={s.status} />
        <span className="sub mono">trace {s.trace_id} · <Link to={`/machines/${s.machine.machine_id}`}>{s.machine.machine_id}</Link> · {s.machine.model} · trigger {s.trigger.source}{s.trigger.symptom ? ` ("${s.trigger.symptom}")` : ""}</span>
        <div className="actions">
          {["HELD_DEPENDENCY", "QUEUED_OFFLINE"].includes(s.status) && <button className="primary" onClick={() => act(`/api/workflows/${id}/resume`)}>Retry / resume now</button>}
          {!terminal && <button className="danger" onClick={() => act(`/api/workflows/${id}/cancel`)}>Cancel</button>}
          <Link to={`/audit?workflow_id=${id}`}><button>Audit trail</button></Link>
        </div>
      </div>
      <Err e={msg} />
      {s.waiting_reason && <div className={`notice ${tone}`}><b>{s.status.replace(/_/g, " ")}:</b> {s.waiting_reason}</div>}
      {s.stubs_in_use?.length > 0 && <div className="notice stub">Teammate components running as STUBS in this workflow: {s.stubs_in_use.join(", ")} — outputs are computed live from real data but are not R2's model / R3's RAG.</div>}
      {s.edge_mode && <div className="notice warn">Plant 2 edge mode: sensor data from the edge gateway; cloud-dependent steps are deferred to the offline queue and replayed on reconnect.</div>}
      {pending.map((a: any) => <ApprovalCard key={a.approval_id} a={a} onDone={reload} />)}
      <div className="tabs">{TABS.map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === "Timeline" && (
        <div className="grid g-side">
          <div className="panel"><h2>sensor → ML → diagnosis → evidence → safety → WO → planning → spares → procurement → approval → action</h2><Timeline nodes={nodes} /></div>
          <div className="panel">
            <h2>Summary</h2>
            <KV rows={[["Stage", <span className="mono">{s.stage}</span>], ["Created (sim)", fmtTs(s.sim_created_at)], ["Updated", fmtTs(s.updated_at)], ["Steps executed", s.steps_executed],
              ["Retries", s.retry_count], ["Downtime cost", `${inr(s.machine.downtime_cost_inr_per_hour)}/h`], ["Readiness", s.readiness ? (s.readiness.parts_ready_for_window ? "parts ready for window" : "issues") : "–"]]} />
            {s.readiness?.issues?.map((i: string) => <div key={i} className="notice warn small" style={{ marginTop: 6 }}>{i}</div>)}
            {s.errors?.length > 0 && <><div className="sep" /><h3>Errors (never reported as success)</h3>{s.errors.map((e: any, i: number) => <div key={i} className="small" style={{ color: "var(--bad)" }}>{e.stage ?? e.action}: {typeof e.error === "string" ? e.error : JSON.stringify(e.error)}</div>)}</>}
          </div>
        </div>
      )}
      {tab === "Diagnosis & evidence" && <DiagnosisTab s={s} />}
      {tab === "Safety gate" && <SafetyTab s={s} />}
      {tab === "Work order" && <WorkOrderTab s={s} />}
      {tab === "Planning" && <PlanningTab s={s} />}
      {tab === "Spares & procurement" && <SparesTab s={s} />}
      {tab === "Approvals" && ((s.approvals || []).length ? s.approvals.map((a: any) => <ApprovalCard key={a.approval_id} a={a} onDone={reload} />) : <Empty>No approvals requested.</Empty>)}
      {tab === "Actions & queue" && <ActionsTab s={s} />}
      {tab === "Raw state" && <div className="panel"><Json v={s} /></div>}
      <div className="small muted" style={{ marginTop: 10 }}>Live: refreshes every 2.5 s.</div>
    </>
  );
}
