import { AlertTriangle, Boxes, CircleGauge, ClipboardList, Factory, IndianRupee, Inbox, Play, RefreshCw, Server, ShieldCheck, TrendingUp, Wifi } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, fmtTs, inrShort, useApi } from "../api";
import { Swap } from "../components/motion";
import { useToast } from "../components/overlays";
import { Badge, CardHead, Empty, Err, Kpi, PageHead, PageSkeleton, Stub } from "../components/ui";

export default function Overview() {
  const { data, error, reload } = useApi<any>("/api/dashboard", 6000);
  const { data: health } = useApi<any>("/api/integrations/health", 15000);
  const nav = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function start(machine_id: string) {
    setBusy(machine_id);
    try {
      const r = await api<any>("/api/workflows", { method: "POST", body: { machine_id } });
      toast({ tone: "ok", title: "Workflow started", detail: `${r.workflow_id} for ${machine_id}` });
      nav(`/workflows/${r.workflow_id}`);
    } catch (e) {
      toast({ tone: "bad", title: "Could not start workflow", detail: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }
  async function rescan() {
    await api("/api/fleet/scan", { method: "POST" });
    toast({ tone: "info", title: "Fleet rescan started", detail: "Health scores refresh in a few seconds." });
    reload();
  }

  const k = data?.kpis;
  return (
    <>
      <PageHead title="Overview" sub="An early warning becomes a planned, parts-ready, approved maintenance action."
        actions={<button onClick={rescan}><RefreshCw size={14} /> Rescan fleet</button>} />
      <Err e={error} />
      <Swap k={data ? "data" : "loading"}>
        {!data ? <PageSkeleton kpis={8} /> : (
          <div>
            <div className="kpis">
              <Kpi icon={Factory} label="Pilot machines" value={k.pilot_machines} note={`${k.machines} machines browseable`} />
              <Kpi icon={AlertTriangle} label="High-risk anomalies" value={k.high_risk} tone={k.high_risk ? "bad" : "ok"} note={`${k.medium_risk} medium`} />
              <Kpi icon={ClipboardList} label="Open predictive WOs" value={k.open_predictive_wos} />
              <Kpi icon={ShieldCheck} label="Pending approvals" value={k.pending_approvals} tone={k.pending_approvals ? "warn" : ""} />
              <Kpi icon={IndianRupee} label="Downtime exposure · 24 h" value={k.downtime_exposure_inr_24h} format={inrShort} note="High-risk machines × cost/h × 24 h" />
              <Kpi icon={Boxes} label="Parts not in local stock" value={k.parts_shortages} tone={k.parts_shortages ? "warn" : ""} />
              <Kpi icon={Wifi} label="Plant 2 cloud link" value={k.plant2_link === "ONLINE" ? "Online" : "Offline"} tone={k.plant2_link === "ONLINE" ? "ok" : "warn"} />
              <Kpi icon={TrendingUp} label="Workflow success" value={k.workflow_success_rate === null ? "–" : `${Math.round(k.workflow_success_rate * 100)}%`}
                note={`${k.failed_safe} failed-safe or escalated · ${k.workflows_active} active`} />
            </div>
            <div className="grid g3" style={{ marginBottom: 16 }}>
              {data.plants.map((p: any) => (
                <div className="panel" key={p.plant}>
                  <CardHead title={p.plant_name} icon={Factory} color={p.link.startsWith("ONLINE") ? "var(--accent)" : "var(--orange)"}
                    trailing={<Badge s={p.link.startsWith("ONLINE") ? "ONLINE" : "OFFLINE"} />} />
                  <div className="grid g4" style={{ gap: 8 }}>
                    {[["Machines", p.machines], ["Pilot", p.pilot_machines], ["High risk", p.high_risk], ["Active", p.active_workflows]].map(([l, v]) => (
                      <div key={l as string}><div className="small muted">{l}</div><b style={{ fontSize: 20, fontWeight: 650, color: l === "High risk" && v ? "var(--red)" : undefined }}><Swap k={v as number} inline>{v}</Swap></b></div>
                    ))}
                  </div>
                  <div className="small muted" style={{ marginTop: 10 }}>{p.planned_maintenance} ready for maintenance</div>
                </div>
              ))}
            </div>
            <div className="grid g-side">
              <div className="panel tight">
                <CardHead title="Elevated-risk machines" icon={CircleGauge} color="var(--red)"
                  trailing={<><span className="small muted">Scored at sim {fmtTs(data.scan?.sim_clock)}{data.scan?.running ? " · scanning" : ""}</span><Stub label="ML stub" /></>} />
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Machine</th><th>Plant</th><th className="num">Health</th><th className="num">Anomaly</th><th>Risk</th><th>Window</th><th>Signals</th><th>Workflow</th><th /></tr></thead>
                    <tbody>
                      {data.high_risk.map((m: any) => (
                        <tr key={m.machine_id} className="clickable" onClick={() => nav(`/machines/${m.machine_id}`)}>
                          <td><div className="machine-cell"><span className="id">{m.machine_id}</span><span>{m.model}{!m.pilot && " · non-pilot"}</span></div></td>
                          <td>{m.plant}</td>
                          <td className="num">{m.health_score}</td>
                          <td className="num">{m.anomaly_score?.toFixed(2)}</td>
                          <td><Badge s={m.risk} /></td>
                          <td className="small">{m.predicted_failure_window ?? "–"}</td>
                          <td className="small muted">{(m.main_signals || []).map((s: string) => s.replace(/_/g, " ")).join(", ")}</td>
                          <td>{m.workflow_id ? <Badge s={m.workflow_status} /> : <span className="muted small">None</span>}</td>
                          <td onClick={(e) => e.stopPropagation()}>
                            {m.workflow_id ? <Link to={`/workflows/${m.workflow_id}`}><button className="plain">Open</button></Link>
                              : <button className="primary" disabled={busy === m.machine_id} onClick={() => start(m.machine_id)}>
                                  {busy === m.machine_id ? <RefreshCw size={13} className="spin" /> : <Play size={13} />} Start</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!data.high_risk.length && <Empty icon={CircleGauge}>No machine is above low risk at the current simulation clock.</Empty>}
                </div>
              </div>
              <div>
                <div className="panel">
                  <CardHead title="Approval queue" icon={ShieldCheck} color="var(--orange)" trailing={<Link to="/approvals" className="small">View all</Link>} />
                  {data.approvals_by_gate.length ? data.approvals_by_gate.map((g: any) => (
                    <Link to="/approvals" key={g.gate} className="check-row" style={{ color: "inherit", justifyContent: "space-between" }}>
                      <span><b style={{ fontWeight: 600 }}>{g.label}</b><div className="small muted">{g.role} · oldest {fmtTs(g.oldest)}</div></span>
                      <span className="badge b-warn">{g.count}</span>
                    </Link>
                  )) : <Empty icon={Inbox}>Nothing waiting for a decision.</Empty>}
                </div>
                <div className="panel">
                  <CardHead title="System health" icon={Server} trailing={<Link to="/settings" className="small">Details</Link>} />
                  {(health?.services ?? []).map((s: any) => (
                    <div className="check" key={s.name} style={{ justifyContent: "space-between" }}>
                      <span>{s.name} {s.stub && <Stub />}</span>
                      <span className="row"><span className="small muted tnum">{s.latency_ms ? `${s.latency_ms} ms` : ""}</span><Badge s={s.status} /></span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
