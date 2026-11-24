import { ViewLink } from "../components/ViewLink";
import { FileSpreadsheet, Receipt, Scale, Truck } from "../components/icons";
import { useState } from "react";
import { Link } from "react-router-dom";
import { inr, useApi } from "../api";
import { Swap } from "../components/motion";
import { Badge, CardHead, Empty, Err, PageHead, PageSkeleton, Skeleton } from "../components/ui";

export default function Procurement() {
  const { data, error } = useApi<any>("/api/procurement", 5000);
  const [part, setPart] = useState("SP-MOL-HYD-PMP");
  const { data: quotes, error: qErr } = useApi<any[]>(part ? `/api/procurement/quotes/${part}` : null);
  return (
    <>
      <PageHead title="Procurement" sub={<>PRs above {inr(data?.approval_limit_inr ?? 200000)} wait for the Procurement Manager. The amount is computed deterministically and the limit is enforced in code.</>} />
      <Err e={error} />
      <Swap k={data ? "d" : "l"}>
        {!data ? <PageSkeleton /> : (
          <div>
            <div className="panel tight">
              <CardHead title="Purchase requisitions" icon={Receipt} trailing={<span className="small muted">Procurement system of record</span>} />
              <table>
                <thead><tr><th>PR</th><th>Status</th><th>Part</th><th className="num">Qty</th><th className="num">Value</th><th>Supplier</th><th>Needed by</th><th>Delivery</th><th>Approver</th><th>WO</th></tr></thead>
                <tbody>{data.requisitions.map((r: any) => (
                  <tr key={r.pr_number}><td className="id">{r.pr_number}</td><td><Badge s={r.status} /></td><td className="id">{r.part_number}</td><td className="num">{r.qty}</td><td className="num"><b>{inr(r.total_value_inr)}</b></td>
                    <td>{r.supplier_id}{r.express && <span className="badge b-warn" style={{ marginLeft: 6 }}>Express</span>}</td><td className="tnum small">{r.needed_by}</td><td className="tnum small">{r.expected_delivery}</td>
                    <td className="small">{r.decision ? `${r.decision.approver_name} · ${r.decision.approver_role}` : r.approver_role ?? "Auto-release"}</td><td className="id small">{r.wo_number}</td></tr>))}</tbody>
              </table>
              {!data.requisitions.length && <Empty icon={Receipt}>No purchase requisitions raised.</Empty>}
            </div>
            <div className="panel tight">
              <CardHead title="Workflow PR drafts" icon={FileSpreadsheet} />
              <table>
                <thead><tr><th>Workflow</th><th>Part</th><th className="num">Amount</th><th>Rule</th><th>Supplier choice</th><th>Notice</th><th>Status</th></tr></thead>
                <tbody>{data.workflow_items.map((i: any) => (
                  <tr key={i.workflow_id + i.part_number}><td className="id small"><ViewLink to={`/workflows/${i.workflow_id}`}>{i.workflow_id}</ViewLink></td><td className="id">{i.part_number}</td>
                    <td className="num"><b>{inr(i.amount)}</b></td><td>{i.requires_approval ? <Badge s="Above 2 lakh · approval" t="warn" raw /> : <Badge s="Auto-release" t="ok" raw />}</td>
                    <td className="small">{i.choice.supplier_id} <span className="muted">· {i.choice.basis}</span></td><td className="small tnum">{i.notice_days} d of {i.notice_target_days} d</td><td><Badge s={i.status} /></td></tr>))}</tbody>
              </table>
              {!data.workflow_items.length && <Empty icon={FileSpreadsheet}>No workflow has needed procurement yet.</Empty>}
            </div>
            <div className="panel tight">
              <CardHead title="Supplier comparison" icon={Scale} trailing={<input value={part} onChange={(e) => setPart(e.target.value.trim())} style={{ width: 190 }} aria-label="Part number" placeholder="Part number" />} />
              <Err e={qErr} />
              <Swap k={quotes ? `q${part}` : "l"}>
                {!quotes ? <div style={{ padding: 20, display: "grid", gap: 10 }}><Skeleton /><Skeleton w="80%" /></div> : (
                  <table>
                    <thead><tr><th>Supplier</th><th>City</th><th className="num">Lead d</th><th className="num">Express d</th><th className="num">Surcharge</th><th className="num">Price</th><th className="num">On-time</th><th>Valid until</th></tr></thead>
                    <tbody>{quotes.map((q: any) => <tr key={q.supplier_id}><td>{q.supplier_id} <span className="muted small">{q.supplier_name}</span></td><td className="small">{q.city}</td><td className="num">{q.lead_time_days}</td><td className="num">{q.express_lead_time_days}</td><td className="num">{q.express_surcharge_pct}%</td><td className="num">{inr(q.quoted_price_inr)}</td><td className="num">{q.on_time_delivery_pct}%</td><td className="tnum small">{q.quote_valid_until}</td></tr>)}</tbody>
                  </table>
                )}
              </Swap>
            </div>
            <div className="panel">
              <CardHead title="Suppliers" icon={Truck} />
              <div className="row">{data.suppliers.map((s: any) => <span key={s.supplier_id} className="badge b-muted" title={s.city}>{s.supplier_id} · {s.supplier_name}</span>)}</div>
              <div className="small muted" style={{ marginTop: 10 }}>Synthetic interviews: give Procurement about a week's notice when the prediction horizon allows.</div>
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
