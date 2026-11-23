import { Link, useNavigate } from "react-router-dom";
import { api, fmtTs, inr, pct, useApi } from "../api";
import { Badge, Empty, Err, Kpi, Stub } from "../components/ui";
import { useState } from "react";

export default function Overview() {
  const { data, error, reload } = useApi<any>("/api/dashboard", 6000);
  const { data: health } = useApi<any>("/api/integrations/health", 15000);
  const nav = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function start(machine_id: string) {
    setBusy(machine_id);
    setMsg(null);
    try {
      const r = await api<any>("/api/workflows", { method: "POST", body: { machine_id } });
      nav(`/workflows/${r.workflow_id}`);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const k = data?.kpis;
  return (
    <>
      <div className="page-head">
        <h1>Operations Overview</h1>
        <span className="sub">An early warning becomes a planned, parts-ready, approved maintenance action.</span>
        <div className="actions"><button onClick={() => api("/api/fleet/scan", { method: "POST" }).then(reload)}>Rescan fleet</button></div>
      </div>
      <Err e={error} />
      <Err e={msg} />
      {k && (
        <div className="kpis">
          <Kpi label="Pilot machines monitored" value={k.pilot_machines} note={`${k.machines} machines browseable`} />
          <Kpi label="High-risk anomalies" value={k.high_risk} tone={k.high_risk ? "bad" : "ok"} note={`${k.medium_risk} medium`} />
          <Kpi label="Open predictive WOs" value={k.open_predictive_wos} />
          <Kpi label="Pending approvals" value={k.pending_approvals} tone={k.pending_approvals ? "warn" : ""} />
          <Kpi label="Downtime exposure (24 h)" value={inr(k.downtime_exposure_inr_24h)} note="HIGH-risk machines × cost/h × 24 h" />
          <Kpi label="Parts not in local stock" value={k.parts_shortages} tone={k.parts_shortages ? "warn" : ""} />
          <Kpi label="Plant 2 cloud link" value={k.plant2_link} tone={k.plant2_link === "ONLINE" ? "ok" : "warn"} />
          <Kpi label="Workflow success" value={pct(k.workflow_success_rate)} note={`${k.failed_safe} failed-safe / escalated · ${k.workflows_active} active`} />
        </div>
      )}
      <div className="grid g3" style={{ marginBottom: 12 }}>
        {data?.plants.map((p: any) => (
          <div className="panel" key={p.plant}>
            <div className="phead"><h2>{p.plant_name}</h2><Badge s={p.link.startsWith("ONLINE") ? "ONLINE" : "OFFLINE"} /></div>
            <div className="grid g4 small">
              <div><div className="muted">Machines</div><b className="mono">{p.machines}</b></div>
              <div><div className="muted">Pilot</div><b className="mono">{p.pilot_machines}</b></div>
              <div><div className="muted">High risk</div><b className="mono" style={{ color: p.high_risk ? "var(--bad)" : undefined }}>{p.high_risk}</b></div>
              <div><div className="muted">Active WF</div><b className="mono">{p.active_workflows}</b></div>
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>Planned maintenance ready: {p.planned_maintenance} · {p.link}</div>
          </div>
        ))}
      </div>
      <div className="grid g-side">
        <div className="panel tight">
          <div className="phead">
            <h2>Elevated-risk machines</h2>
            <span className="small muted">
              ML scan at sim {fmtTs(data?.scan?.sim_clock)} {data?.scan?.running && "· scanning…"} <Stub label="ML: STUB baseline" />
            </span>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Machine</th><th>Plant</th><th>Class / model</th><th className="num">Health</th><th className="num">Anomaly</th><th>Risk</th><th>Failure window</th><th>Top signals</th><th>Workflow</th><th /></tr></thead>
              <tbody>
                {data?.high_risk.map((m: any) => (
                  <tr key={m.machine_id}>
                    <td className="mono"><Link to={`/machines/${m.machine_id}`}>{m.machine_id}</Link></td>
                    <td>{m.plant}</td>
                    <td>{m.machine_class} · {m.model} {!m.pilot && <span className="badge b-muted">non-pilot</span>}</td>
                    <td className="num">{m.health_score}</td>
                    <td className="num">{m.anomaly_score?.toFixed(2)}</td>
                    <td><Badge s={m.risk} /></td>
                    <td>{m.predicted_failure_window ?? "–"}</td>
                    <td className="small">{(m.main_signals || []).join(", ")}</td>
                    <td>{m.workflow_id ? <Link className="mono" to={`/workflows/${m.workflow_id}`}>{m.workflow_status}</Link> : <span className="muted">none</span>}</td>
                    <td>{m.workflow_id ? <Link to={`/workflows/${m.workflow_id}`} style={{ whiteSpace: "nowrap" }}>Open</Link> :
                      <button className="primary" style={{ whiteSpace: "nowrap" }} disabled={busy === m.machine_id} onClick={() => start(m.machine_id)}>Start</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !data.high_risk.length && <Empty>No machine above LOW risk at the current simulation clock.</Empty>}
          </div>
        </div>
        <div>
          <div className="panel">
            <h2>Approval queue</h2>
            {data?.approvals_by_gate.length ? (
              <table>
                <thead><tr><th>Gate</th><th>Role</th><th className="num">#</th><th>Oldest</th></tr></thead>
                <tbody>
                  {data.approvals_by_gate.map((g: any) => (
                    <tr key={g.gate}><td><Link to="/approvals">{g.label}</Link></td><td>{g.role}</td><td className="num">{g.count}</td><td className="small">{fmtTs(g.oldest)}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty>No pending approvals.</Empty>}
          </div>
          <div className="panel">
            <h2>System health</h2>
            <table>
              <tbody>
                {health?.services.map((s: any) => (
                  <tr key={s.name}><td>{s.name} {s.stub && <Stub />}</td><td><Badge s={s.status} /></td><td className="num small">{s.latency_ms ? `${s.latency_ms} ms` : ""}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="small" style={{ marginTop: 6 }}><Link to="/settings">Integration details</Link></div>
          </div>
        </div>
      </div>
    </>
  );
}
