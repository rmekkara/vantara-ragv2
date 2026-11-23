import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { fmtTs, useApi } from "../api";
import { Badge, Empty, Err } from "../components/ui";

const TERMINAL = ["READY_FOR_MAINTENANCE", "COMPLETED", "FAILED_SAFE", "SAFETY_BLOCKED", "ESCALATED", "REJECTED", "MONITORING_ONLY", "CANCELLED"];

function elapsed(a: string, b?: string) {
  const ms = (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime();
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} m`;
}

export default function Workflows() {
  const { data, error } = useApi<any[]>("/api/workflows", 4000);
  const [show, setShow] = useState("active");
  const rows = useMemo(() => (data ?? []).filter((w) => show === "all" || (show === "active" ? !TERMINAL.includes(w.status) : TERMINAL.includes(w.status))), [data, show]);
  return (
    <>
      <div className="page-head">
        <h1>Active Workflows</h1>
        <span className="sub">One orchestrated workflow per predictive-maintenance event</span>
        <div className="actions">
          {["active", "finished", "all"].map((s) => <button key={s} className={show === s ? "primary" : ""} onClick={() => setShow(s)}>{s}</button>)}
        </div>
      </div>
      <Err e={error} />
      <div className="panel tight">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Workflow</th><th>Trace</th><th>Machine</th><th>Trigger</th><th>Risk</th><th>Stage</th><th>Status</th><th>Waiting / reason</th><th className="num">Approvals</th><th>Created (sim)</th><th>Elapsed</th></tr></thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.workflow_id}>
                  <td className="mono"><Link to={`/workflows/${w.workflow_id}`}>{w.workflow_id}</Link></td>
                  <td className="mono small">{w.trace_id}</td>
                  <td className="mono"><Link to={`/machines/${w.machine_id}`}>{w.machine_id}</Link></td>
                  <td>{w.trigger_source}</td>
                  <td><Badge s={w.risk} /></td>
                  <td className="mono small">{w.stage}</td>
                  <td><Badge s={w.status} /></td>
                  <td className="small" style={{ maxWidth: 360 }}>{w.waiting_reason}</td>
                  <td className="num">{w.pending_approvals || ""}</td>
                  <td className="small">{fmtTs(w.sim_created_at)}</td>
                  <td className="small">{elapsed(w.created_at, TERMINAL.includes(w.status) ? w.updated_at : undefined)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty>No {show} workflows. Start one from Operations Overview or a machine page.</Empty>}
        </div>
      </div>
    </>
  );
}
