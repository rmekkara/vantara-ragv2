import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { fmtTs, inr, useApi } from "../api";
import { Badge, Err, Stub } from "../components/ui";

export default function Machines() {
  const { data, error } = useApi<any>("/api/machines", 10000);
  const [scope, setScope] = useState("pilot");
  const [plant, setPlant] = useState("");
  const [cls, setCls] = useState("");
  const [crit, setCrit] = useState("");
  const [risk, setRisk] = useState("");
  const [issue, setIssue] = useState(false);
  const rows = useMemo(() => (data?.machines ?? []).filter((m: any) =>
    (scope === "all" || m.pilot) && (!plant || m.plant === plant) && (!cls || m.machine_class === cls) && (!crit || m.criticality === crit) &&
    (!risk || m.risk === risk) && (!issue || m.active_workflow || m.risk === "HIGH" || m.data_quality?.issues?.length)), [data, scope, plant, cls, crit, risk, issue]);
  return (
    <>
      <div className="page-head">
        <h1>Machines</h1>
        <span className="sub">Live from Historian. Health/risk from the ML adapter at sim {fmtTs(data?.scan?.sim_clock)}</span>
        <Stub label="ML: STUB baseline" />
      </div>
      <Err e={error} />
      <div className="filters">
        <label>Scope <select value={scope} onChange={(e) => setScope(e.target.value)}><option value="pilot">Pilot (IMM + VMC)</option><option value="all">All machines</option></select></label>
        <label>Plant <select value={plant} onChange={(e) => setPlant(e.target.value)}><option value="">All</option><option>P1</option><option>P2</option><option>P3</option></select></label>
        <label>Class <select value={cls} onChange={(e) => setCls(e.target.value)}><option value="">All</option><option>IMM</option><option>VMC</option><option>TURN</option><option>GRIND</option></select></label>
        <label>Criticality <select value={crit} onChange={(e) => setCrit(e.target.value)}><option value="">All</option><option>A</option><option>B</option><option>C</option></select></label>
        <label>Risk <select value={risk} onChange={(e) => setRisk(e.target.value)}><option value="">All</option><option>HIGH</option><option>MEDIUM</option><option>LOW</option></select></label>
        <label><input type="checkbox" checked={issue} onChange={(e) => setIssue(e.target.checked)} /> Active issue only</label>
        <span className="muted small">{rows.length} shown</span>
      </div>
      <div className="panel tight">
        <div className="table-wrap" style={{ maxHeight: "calc(100vh - 230px)" }}>
          <table>
            <thead><tr><th>Machine</th><th>Plant</th><th>Class</th><th>OEM / model</th><th>Line</th><th>Crit.</th><th className="num">Downtime ₹/h</th><th className="num">Health</th><th>Risk</th><th>Latest reading</th><th>Data quality</th><th>Workflow</th><th>WO</th></tr></thead>
            <tbody>
              {rows.map((m: any) => (
                <tr key={m.machine_id}>
                  <td className="mono"><Link to={`/machines/${m.machine_id}`}>{m.machine_id}</Link></td>
                  <td>{m.plant}</td><td>{m.machine_class}</td><td>{m.model}</td><td>{m.line}</td><td>{m.criticality}</td>
                  <td className="num">{inr(m.downtime_cost_inr_per_hour)}</td>
                  <td className="num">{m.health_score ?? "–"}</td>
                  <td><Badge s={m.risk} /></td>
                  <td className="small mono">{fmtTs(m.latest_ts)}</td>
                  <td className="small">{m.scan_error ? <span style={{ color: "var(--bad)" }}>{m.scan_error}</span> : m.data_quality?.issues?.length ? m.data_quality.issues.join(", ") : <span className="muted">ok{m.data_quality?.source === "edge-gateway-P2" ? " (edge)" : ""}</span>}</td>
                  <td>{m.active_workflow ? <Link className="mono small" to={`/workflows/${m.active_workflow.workflow_id}`}>{m.active_workflow.status}</Link> : ""}</td>
                  <td className="mono small">{m.active_work_order ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
