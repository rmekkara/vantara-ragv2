import { useState } from "react";
import { Link } from "react-router-dom";
import { api, fmtTs, inr, useIdentity } from "../api";
import { Badge } from "./ui";

export default function ApprovalCard({ a, onDone, compact }: { a: any; onDone?: () => void; compact?: boolean }) {
  const id = useIdentity();
  const [comment, setComment] = useState("");
  const [choice, setChoice] = useState<string>(a.payload?.status === "PENDING_PLANNER" ? "accept_requested" : "cp-0");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = a.status === "PENDING";
  const roleOk = id.role === a.required_role;

  async function decide(decision: string) {
    setBusy(true);
    setErr(null);
    let data: any = undefined;
    if (a.gate === "PLANNER_DECISION" && decision === "APPROVED") {
      data = choice.startsWith("cp-") ? { choice: "counter_proposal", index: Number(choice.slice(3)) } : { choice };
    }
    try {
      await api(`/api/approvals/${a.approval_id}/decision`, { method: "POST", body: { decision, comment, data } });
      onDone?.();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const p = a.payload || {};
  return (
    <div className="panel" style={{ borderLeft: `3px solid ${pending ? "#e6a23c" : "var(--line)"}` }}>
      <div className="phead">
        <div className="row">
          <b>{a.gate_label}</b>
          <Badge s={a.status} />
          <span className="badge b-muted">{a.required_role}</span>
          {a.kind === "escalation" && <span className="badge b-bad">ESCALATION</span>}
        </div>
        <span className="small muted mono">{a.approval_id}</span>
      </div>
      <div className="small">
        <div><span className="muted">Workflow </span>{a.workflow_id.startsWith("MW-") ? <Link className="mono" to={`/workflows/${a.workflow_id}`}>{a.workflow_id}</Link> : <span className="mono">{a.workflow_id}</span>}
          <span className="muted"> · machine </span><span className="mono">{a.machine_id}</span>
          <span className="muted"> · requested </span>{fmtTs(a.requested_at)}<span className="muted"> · expires </span>{fmtTs(a.expires_at)}</div>
        <div style={{ marginTop: 4 }}><span className="muted">Reason: </span>{a.reason}</div>
        {a.impact && <div><span className="muted">Impact: </span>{a.impact}</div>}
      </div>
      {!compact && a.gate === "PR_APPROVAL" && p.prs && (
        <table style={{ marginTop: 6 }}>
          <thead><tr><th>PR</th><th>Part</th><th className="num">Value</th><th>Supplier</th><th>Delivery</th></tr></thead>
          <tbody>{p.prs.map((x: any) => <tr key={x.pr_number}><td className="mono">{x.pr_number}</td><td className="mono">{x.part_number}</td><td className="num">{inr(x.total_value_inr)}</td>
            <td>{x.choice?.supplier_id} {x.choice?.express && <span className="badge b-warn">EXPRESS</span>}</td><td>{x.expected_delivery}</td></tr>)}</tbody>
        </table>
      )}
      {!compact && a.gate === "PLANNER_DECISION" && pending && (
        <div style={{ marginTop: 8 }}>
          <h3>Planner options</h3>
          {p.status === "PENDING_PLANNER" && (
            <label className="check"><input type="radio" checked={choice === "accept_requested"} onChange={() => setChoice("accept_requested")} />
              Accept requested window {fmtTs(p.requested_start)} (P2-HIGH order re-sequenced)</label>
          )}
          {(p.counter_proposals || []).map((c: any, i: number) => (
            <label className="check" key={i}><input type="radio" checked={choice === `cp-${i}`} onChange={() => setChoice(`cp-${i}`)} />
              Counter-proposal {fmtTs(c.start)} → {fmtTs(c.end)} · displaces {c.displaced_qty} ({c.worst_priority_displaced})</label>
          ))}
          {p.override_available && (
            <label className="check"><input type="radio" checked={choice === "request_override"} onChange={() => setChoice("request_override")} />
              Keep requested window {fmtTs(p.requested_start)} and request P1-CRITICAL override (goes to VP Manufacturing)</label>
          )}
          {(p.conflicts || []).length > 0 && <div className="small muted" style={{ marginTop: 4 }}>Conflicts: {p.conflicts.map((c: any) => `${c.order_priority} ${c.customer} qty ${c.planned_qty} @ ${fmtTs(c.shift_start)}`).join("; ")}</div>}
        </div>
      )}
      {!compact && a.gate === "SAFETY_APPROVAL" && (p.restricted_parts?.length > 0 || p.sensitive?.length > 0) && (
        <div className="small" style={{ marginTop: 6 }}>
          {p.restricted_parts?.map((r: any) => <div key={r.part_number}>⚠ <span className="mono">{r.part_number}</span> {r.description}: {r.reason} — electrician under EWP, steps withheld</div>)}
          {p.sensitive?.map((r: string) => <div key={r}>⚠ {r}</div>)}
        </div>
      )}
      {!pending && (
        <div className="small" style={{ marginTop: 6 }}>Decided by <b>{a.decided_by}</b> ({a.decided_role}) at {fmtTs(a.decided_at)}{a.comment ? ` — "${a.comment}"` : ""}</div>
      )}
      {pending && (
        <div style={{ marginTop: 8 }}>
          <div className="row">
            <input style={{ flex: 1, minWidth: 200 }} placeholder="Comment (recorded in audit trail)" value={comment} onChange={(e) => setComment(e.target.value)} />
            {a.kind === "escalation" ? (
              <button className="primary" disabled={busy} onClick={() => decide("ACKNOWLEDGED")}>Acknowledge</button>
            ) : (
              <>
                <button className="primary" disabled={busy} onClick={() => decide("APPROVED")}>Approve</button>
                <button className="danger" disabled={busy} onClick={() => decide("REJECTED")}>Reject</button>
              </>
            )}
          </div>
          {!roleOk && <div className="small" style={{ color: "var(--warn)", marginTop: 4 }}>You are acting as "{id.role}". The backend only accepts this decision from "{a.required_role}" — switch the demo role in the top bar (or try, to see the server refuse it).</div>}
          {err && <div className="notice bad" style={{ marginTop: 6 }}>{err}</div>}
        </div>
      )}
    </div>
  );
}
