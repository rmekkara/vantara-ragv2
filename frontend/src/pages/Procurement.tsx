import { useState } from "react";
import { Link } from "react-router-dom";
import { fmtTs, inr, useApi } from "../api";
import { Badge, Empty, Err } from "../components/ui";

export default function Procurement() {
  const { data, error } = useApi<any>("/api/procurement", 5000);
  const [part, setPart] = useState("SP-MOL-HYD-PMP");
  const { data: quotes, error: qErr } = useApi<any[]>(part ? `/api/procurement/quotes/${part}` : null);
  return (
    <>
      <div className="page-head">
        <h1>Procurement</h1>
        <span className="sub">PR value &gt; {inr(data?.approval_limit_inr ?? 200000)} → PENDING_APPROVAL; only the Procurement Manager can approve (code-enforced, amount computed deterministically).</span>
      </div>
      <Err e={error} />
      <div className="panel tight">
        <div className="phead"><h2>Purchase requisitions (Procurement system of record)</h2></div>
        <table>
          <thead><tr><th>PR</th><th>Status</th><th>Part</th><th className="num">Qty</th><th className="num">Value</th><th>Supplier</th><th>Express</th><th>Needed by</th><th>Expected delivery</th><th>Approver</th><th>WO</th></tr></thead>
          <tbody>{data?.requisitions.map((r: any) => (
            <tr key={r.pr_number}><td className="mono">{r.pr_number}</td><td><Badge s={r.status} /></td><td className="mono">{r.part_number}</td><td className="num">{r.qty}</td><td className="num">{inr(r.total_value_inr)}</td>
              <td>{r.supplier_id}</td><td>{r.express ? "yes" : "no"}</td><td>{r.needed_by}</td><td>{r.expected_delivery}</td>
              <td className="small">{r.decision ? `${r.decision.approver_name} (${r.decision.approver_role})` : r.approver_role ?? "auto"}</td><td className="mono small">{r.wo_number}</td></tr>))}</tbody>
        </table>
        {data && !data.requisitions.length && <Empty>No PRs raised.</Empty>}
      </div>
      <div className="panel tight">
        <div className="phead"><h2>Workflow PR drafts</h2></div>
        <table>
          <thead><tr><th>Workflow</th><th>Part</th><th className="num">Amount</th><th>Rule</th><th>Supplier choice</th><th>Notice</th><th>Status</th></tr></thead>
          <tbody>{data?.workflow_items.map((i: any) => (
            <tr key={i.workflow_id + i.part_number}><td className="mono small"><Link to={`/workflows/${i.workflow_id}`}>{i.workflow_id}</Link></td><td className="mono">{i.part_number}</td>
              <td className="num">{inr(i.amount)}</td><td>{i.requires_approval ? <Badge s="> 2 LAKH: APPROVAL" t="warn" /> : <Badge s="AUTO-RELEASE" t="ok" />}</td>
              <td className="small">{i.choice.supplier_id} · {i.choice.basis}</td><td className="small">{i.notice_days} d (target {i.notice_target_days} d)</td><td><Badge s={i.status} /></td></tr>))}</tbody>
        </table>
        {data && !data.workflow_items.length && <Empty>No workflow has needed procurement yet.</Empty>}
      </div>
      <div className="panel tight">
        <div className="phead"><h2>Supplier comparison</h2><label className="small">Part <input value={part} onChange={(e) => setPart(e.target.value.trim())} style={{ width: 170 }} /></label></div>
        <Err e={qErr} />
        <table>
          <thead><tr><th>Supplier</th><th>City</th><th className="num">Lead d</th><th className="num">Express d</th><th className="num">Surcharge</th><th className="num">Price</th><th className="num">On-time</th><th>Quote valid until</th></tr></thead>
          <tbody>{(quotes ?? []).map((q: any) => <tr key={q.supplier_id}><td>{q.supplier_id} · {q.supplier_name}</td><td>{q.city}</td><td className="num">{q.lead_time_days}</td><td className="num">{q.express_lead_time_days}</td><td className="num">{q.express_surcharge_pct}%</td><td className="num">{inr(q.quoted_price_inr)}</td><td className="num">{q.on_time_delivery_pct}%</td><td>{q.quote_valid_until}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="panel">
        <h2>Suppliers</h2>
        <div className="small">{data?.suppliers.map((s: any) => `${s.supplier_id} ${s.supplier_name} (${s.city})`).join(" · ")}</div>
        <div className="small muted" style={{ marginTop: 4 }}>Synthetic interviews: give Procurement ~1 week notice when the prediction horizon allows. Last refresh {fmtTs(new Date().toISOString())}</div>
      </div>
    </>
  );
}
