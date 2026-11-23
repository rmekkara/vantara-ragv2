import { Workflow } from "../components/icons";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fmtTs, useApi } from "../api";
import { Segmented } from "../components/controls";
import { Swap } from "../components/motion";
import { Badge, Empty, Err, PageHead, PageSkeleton } from "../components/ui";

const TERMINAL = ["READY_FOR_MAINTENANCE", "COMPLETED", "FAILED_SAFE", "SAFETY_BLOCKED", "ESCALATED", "REJECTED", "MONITORING_ONLY", "CANCELLED"];

function elapsed(a: string, b?: string) {
  const ms = (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime();
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} m`;
}

export default function Workflows() {
  const { data, error } = useApi<any[]>("/api/workflows", 4000);
  const nav = useNavigate();
  const [show, setShow] = useState<"active" | "finished" | "all">("active");
  const rows = useMemo(() => (data ?? []).filter((w) => show === "all" || (show === "active" ? !TERMINAL.includes(w.status) : TERMINAL.includes(w.status))), [data, show]);
  return (
    <>
      <PageHead title="Workflows" sub="One orchestrated workflow per predictive-maintenance event."
        actions={<Segmented label="Show" value={show} onChange={setShow} options={[["active", "Active"], ["finished", "Finished"], ["all", "All"]]} />} />
      <Err e={error} />
      <Swap k={data ? `d${show}` : "l"}>
        {!data ? <PageSkeleton /> : (
          <div className="panel tight">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Workflow</th><th>Machine</th><th>Trigger</th><th>Risk</th><th>Status</th><th>Waiting on</th><th className="num">Approvals</th><th>Created (sim)</th><th>Elapsed</th></tr></thead>
                <tbody>
                  {rows.map((w) => (
                    <tr key={w.workflow_id} className="clickable" onClick={() => nav(`/workflows/${w.workflow_id}`)}>
                      <td><div className="machine-cell"><span className="id">{w.workflow_id}</span><span className="id">{w.trace_id}</span></div></td>
                      <td className="id">{w.machine_id}</td>
                      <td className="small">{w.trigger_source === "operator" ? "Operator report" : "Historian"}</td>
                      <td><Badge s={w.risk} /></td>
                      <td><Badge s={w.status} /></td>
                      <td className="small muted" style={{ maxWidth: 380 }}><span className="clamp">{w.waiting_reason}</span></td>
                      <td className="num">{w.pending_approvals ? <span className="badge b-warn">{w.pending_approvals}</span> : ""}</td>
                      <td className="small tnum">{fmtTs(w.sim_created_at)}</td>
                      <td className="small tnum muted">{elapsed(w.created_at, TERMINAL.includes(w.status) ? w.updated_at : undefined)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && <Empty icon={Workflow}>No {show === "all" ? "" : show} workflows. Start one from Overview or a machine page.</Empty>}
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
