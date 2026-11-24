import { ClipboardCheck, ClipboardList, Database } from "../components/icons";
import { useNavigate } from "react-router-dom";
import { fmtTs, useApi, useIdentity } from "../api";
import { canView } from "../roles";
import { Swap } from "../components/motion";
import { Badge, CardHead, Empty, Err, Notice, PageHead, PageSkeleton } from "../components/ui";

export default function WorkOrders() {
  const { data, error } = useApi<any>("/api/work-orders", 5000);
  const nav = useNavigate();
  const { role } = useIdentity();
  const open = canView(role, "workflows");
  return (
    <>
      <PageHead title="Work Orders" sub="Draft → waiting approval → released → scheduled. Release needs Maintenance Manager approval through the Action Layer." />
      <Err e={error} />
      <Notice tone="warn" show={!!data?.cmms_error}>CMMS unavailable: {data?.cmms_error}. Showing workflow drafts only — nothing is assumed.</Notice>
      <Swap k={data ? "d" : "l"}>
        {!data ? <PageSkeleton /> : (
          <div>
            <div className="panel tight">
              <CardHead title="Predictive work orders" icon={ClipboardCheck} />
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Work order</th><th>Status</th><th>Machine</th><th>Issue</th><th>Priority</th><th>Window</th><th className="num">Hours</th><th>Parts</th><th>SOPs</th><th className="num">Conf.</th><th>Scheduled</th><th>Job</th></tr></thead>
                  <tbody>
                    {data.work_orders.map((w: any) => (
                      <tr key={w.workflow_id} className={open ? "clickable" : ""} onClick={open ? () => nav(`/workflows/${w.workflow_id}`) : undefined}>
                        <td><div className="machine-cell"><span className="id">{w.cmms_id ?? "Not created"}</span><span className="id">{w.workflow_id}</span></div></td>
                        <td><Badge s={w.workflow_status === "WAITING_WORK_ORDER_APPROVAL" ? "WAITING_APPROVAL" : w.status} /></td>
                        <td className="id">{w.machine_id}</td><td className="small">{w.draft.failure_mode.replace(/_/g, " ").toLowerCase()}</td><td>{w.draft.priority}</td>
                        <td className="small">{w.predicted_failure_window}</td><td className="num">{w.draft.estimated_duration_hours}</td>
                        <td className="small id">{w.draft.parts.map((p: any) => p.part_number).join(", ")}</td>
                        <td className="small id">{w.draft.sop_references.map((r: any) => `${r.doc_id} v${r.version}`).join(", ")}</td>
                        <td className="num">{w.confidence}</td><td className="small tnum">{fmtTs(w.scheduled)}</td>
                        <td className="small">{w.job ? <><Badge s={w.job.status} /> <span className="muted">{w.job.assigned_to}</span></> : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!data.work_orders.length && <Empty icon={ClipboardList}>No predictive work orders yet.</Empty>}
              </div>
            </div>
            <div className="panel tight">
              <CardHead title="CMMS system of record" icon={Database} trailing={<span className="small muted">Created via the Action Layer</span>} />
              <table>
                <thead><tr><th>WO</th><th>Status</th><th>Machine</th><th>Title</th><th>Opened (sim)</th><th>Approved by</th><th>Scheduled start</th><th>Idempotency ref</th></tr></thead>
                <tbody>{data.cmms_predictive.map((w: any) => (
                  <tr key={w.wo_number}><td className="id">{w.wo_number}</td><td><Badge s={w.status} /></td><td className="id">{w.machine_id}</td><td className="small">{w.title}</td>
                    <td className="small tnum">{fmtTs(w.opened_at)}</td><td className="small">{w.approved_by ?? "–"}</td><td className="small tnum">{fmtTs(w.scheduled_start)}</td><td className="id small muted">{w.anomaly_ref}</td></tr>))}</tbody>
              </table>
              {!data.cmms_predictive.length && <Empty icon={Database}>Nothing in CMMS yet.</Empty>}
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
