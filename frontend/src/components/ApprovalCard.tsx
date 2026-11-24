import { ViewLink } from "./ViewLink";
import { motion } from "framer-motion";
import { Check, ShieldAlert, ShieldCheck, X, Zap } from "./icons";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, fmtTs, inr, useIdentity } from "../api";
import { useToast } from "./overlays";
import { Badge, Notice } from "./ui";

export default function ApprovalCard({ a, onDone }: { a: any; onDone?: () => void }) {
  const id = useIdentity();
  const toast = useToast();
  const [comment, setComment] = useState("");
  const [choice, setChoice] = useState<string>(a.payload?.status === "PENDING_PLANNER" ? "accept_requested" : "cp-0");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const pending = a.status === "PENDING";
  const roleOk = id.role === a.required_role;
  const p = a.payload || {};
  const accent = pending ? "var(--orange)" : a.status === "REJECTED" ? "var(--red)" : "var(--green)";

  async function decide(decision: string) {
    setBusy(decision); setErr(null);
    let data: any = undefined;
    if (a.gate === "PLANNER_DECISION" && decision === "APPROVED") data = choice.startsWith("cp-") ? { choice: "counter_proposal", index: Number(choice.slice(3)) } : { choice };
    try {
      await api(`/api/approvals/${a.approval_id}/decision`, { method: "POST", body: { decision, comment, data } });
      toast({ tone: decision === "REJECTED" ? "warn" : "ok", title: `${decision === "APPROVED" ? "Approved" : decision === "REJECTED" ? "Rejected" : "Acknowledged"} — ${a.gate_label}`, detail: `${a.workflow_id} · recorded in the audit trail`, cue: "success" });
      onDone?.();
    } catch (e) {
      setErr((e as Error).message);
      toast({ tone: "bad", title: "Decision refused by the server", detail: (e as Error).message });
    } finally { setBusy(null); }
  }

  const options: [string, string][] = [];
  if (a.gate === "PLANNER_DECISION" && pending) {
    if (p.status === "PENDING_PLANNER") options.push(["accept_requested", `Accept requested window ${fmtTs(p.requested_start)} — P2-HIGH order re-sequenced`]);
    (p.counter_proposals || []).forEach((c: any, i: number) => options.push([`cp-${i}`, `Counter-proposal ${fmtTs(c.start)} → ${fmtTs(c.end).slice(11)} · displaces ${c.displaced_qty} (${c.worst_priority_displaced.toLowerCase()})`]));
    if (p.override_available) options.push(["request_override", `Keep ${fmtTs(p.requested_start)} and request a P1-CRITICAL override (goes to VP Manufacturing)`]);
  }

  return (
    <div className="panel" style={{ boxShadow: `inset 3px 0 0 ${accent}, var(--shadow-card)` }}>
      <div className="phead">
        <h2><span className="icon-chip" style={{ ["--c" as any]: accent }}>{a.kind === "escalation" ? <ShieldAlert size={15} /> : <ShieldCheck size={15} />}</span>{a.gate_label}</h2>
        <div className="row"><Badge s={a.status} /><span className="badge b-muted">{a.required_role}</span><span className="id small muted">{a.approval_id}</span></div>
      </div>
      <div className="small muted" style={{ marginBottom: 8 }}>
        {a.workflow_id.startsWith("MW-") ? <ViewLink className="id" to={`/workflows/${a.workflow_id}`}>{a.workflow_id}</ViewLink> : <span className="id">{a.workflow_id}</span>}
        {" · "}<span className="id">{a.machine_id}</span>{" · requested "}{fmtTs(a.requested_at)}{" · expires "}{fmtTs(a.expires_at)}
      </div>
      <div style={{ fontSize: 13.5 }}>{a.reason}</div>
      {a.impact && <div className="small muted" style={{ marginTop: 4 }}>Impact: {a.impact}</div>}

      {a.gate === "PR_APPROVAL" && p.prs && (
        <table style={{ marginTop: 10 }}>
          <thead><tr><th>PR</th><th>Part</th><th className="num">Value</th><th>Supplier</th><th>Delivery</th></tr></thead>
          <tbody>{p.prs.map((x: any) => <tr key={x.pr_number}><td className="id">{x.pr_number}</td><td className="id">{x.part_number}</td><td className="num"><b>{inr(x.total_value_inr)}</b></td>
            <td>{x.choice?.supplier_id} {x.choice?.express && <span className="badge b-warn">Express</span>}</td><td className="tnum">{x.expected_delivery}</td></tr>)}</tbody>
        </table>
      )}
      {a.gate === "SAFETY_APPROVAL" && (p.restricted_parts?.length > 0 || p.sensitive?.length > 0) && (
        <div style={{ marginTop: 10, display: "grid", gap: 6 }}>
          {p.restricted_parts?.map((r: any) => <div key={r.part_number} className="notice bad"><Zap size={16} /><div><span className="id">{r.part_number}</span> {r.description} — {r.reason}. Licensed electrician under EWP; steps withheld.</div></div>)}
          {p.sensitive?.map((r: string) => <div key={r} className="notice warn"><ShieldAlert size={16} /><div>{r}</div></div>)}
        </div>
      )}
      {options.length > 0 && (
        <div style={{ marginTop: 12 }} role="radiogroup" aria-label="Planner options">
          <h3>Planner options</h3>
          {options.map(([v, l]) => (
            <label key={v} className="check-row" style={{ background: choice === v ? "color-mix(in srgb, var(--accent) 9%, transparent)" : undefined }}>
              <input type="radio" checked={choice === v} onChange={() => setChoice(v)} /> {l}
            </label>
          ))}
          {(p.conflicts || []).length > 0 && <div className="small muted" style={{ marginTop: 6 }}>Conflicts: {p.conflicts.map((c: any) => `${c.order_priority} ${c.customer} qty ${c.planned_qty} @ ${fmtTs(c.shift_start)}`).join("; ")}</div>}
        </div>
      )}

      {!pending && <div className="small" style={{ marginTop: 10 }}>Decided by <b>{a.decided_by}</b> ({a.decided_role}) at {fmtTs(a.decided_at)}{a.comment ? ` — “${a.comment}”` : ""}</div>}
      {pending && (
        <div style={{ marginTop: 14 }}>
          <div className="row">
            <input style={{ flex: 1, minWidth: 220 }} placeholder="Comment (recorded in the audit trail)" value={comment} onChange={(e) => setComment(e.target.value)} />
            {a.kind === "escalation" ? (
              <button className="primary" disabled={!!busy || !roleOk} onClick={() => decide("ACKNOWLEDGED")}><Check size={14} /> Acknowledge</button>
            ) : (
              <>
                <button className="danger" disabled={!!busy || !roleOk} onClick={() => decide("REJECTED")}><X size={14} /> Reject</button>
                <motion.button layout className="primary" disabled={!!busy || !roleOk} onClick={() => decide("APPROVED")}><Check size={14} /> Approve</motion.button>
              </>
            )}
          </div>
          <Notice tone="info" show={!roleOk}>View only. This decision belongs to <b>{a.required_role}</b>; you are signed in as <b>{id.role}</b>. The server refuses it from any other role.</Notice>
          <Notice tone="bad" show={!!err}>{err}</Notice>
        </div>
      )}
    </div>
  );
}
