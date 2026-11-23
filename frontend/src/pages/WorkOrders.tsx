import { Link } from "react-router-dom";
import { fmtTs, useApi } from "../api";
import { Badge, Empty, Err } from "../components/ui";

export default function WorkOrders() {
  const { data, error } = useApi<any>("/api/work-orders", 5000);
  return (
    <>
      <div className="page-head">
        <h1>Work Orders</h1>
        <span className="sub">Lifecycle DRAFT → WAITING_APPROVAL → RELEASED → SCHEDULED. Release requires Maintenance Manager approval via the Action Layer.</span>
      </div>
      <Err e={error} />
      {data?.cmms_error && <div className="notice warn">CMMS unavailable: {data.cmms_error}. Showing workflow drafts only — nothing assumed.</div>}
      <div className="panel tight">
        <div className="phead"><h2>Predictive work orders (from workflows)</h2></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>CMMS WO</th><th>Status</th><th>Machine</th><th>Issue</th><th>Priority</th><th>Window</th><th className="num">Duration h</th><th>Parts</th><th>SOP refs</th><th className="num">Conf.</th><th>Scheduled</th><th>Workflow</th></tr></thead>
            <tbody>
              {data?.work_orders.map((w: any) => (
                <tr key={w.workflow_id}>
                  <td className="mono">{w.cmms_id ?? <span className="muted">not created</span>}</td>
                  <td><Badge s={w.workflow_status === "WAITING_WORK_ORDER_APPROVAL" ? "WAITING_APPROVAL" : w.status} /></td>
                  <td className="mono">{w.machine_id}</td><td className="small">{w.draft.failure_mode}</td><td>{w.draft.priority}</td>
                  <td className="small">{w.predicted_failure_window}</td><td className="num">{w.draft.estimated_duration_hours}</td>
                  <td className="small mono">{w.draft.parts.map((p: any) => p.part_number).join(", ")}</td>
                  <td className="small mono">{w.draft.sop_references.map((r: any) => `${r.doc_id} v${r.version}`).join(", ")}</td>
                  <td className="num">{w.confidence}</td><td className="small">{fmtTs(w.scheduled)}</td>
                  <td className="mono small"><Link to={`/workflows/${w.workflow_id}`}>{w.workflow_id}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && !data.work_orders.length && <Empty>No predictive work orders yet.</Empty>}
        </div>
      </div>
      <div className="panel tight">
        <div className="phead"><h2>CMMS system of record (created via Action Layer)</h2></div>
        <table>
          <thead><tr><th>WO</th><th>Status</th><th>Machine</th><th>Title</th><th>Opened (sim)</th><th>Approved by</th><th>Scheduled start</th><th>Idempotency ref</th></tr></thead>
          <tbody>{data?.cmms_predictive.map((w: any) => (
            <tr key={w.wo_number}><td className="mono">{w.wo_number}</td><td><Badge s={w.status} /></td><td className="mono">{w.machine_id}</td><td className="small">{w.title}</td>
              <td className="small">{fmtTs(w.opened_at)}</td><td className="small">{w.approved_by ?? "–"}</td><td className="small">{fmtTs(w.scheduled_start)}</td><td className="mono small">{w.anomaly_ref}</td></tr>))}</tbody>
        </table>
        {data && !data.cmms_predictive.length && <Empty>None in CMMS.</Empty>}
      </div>
    </>
  );
}
