import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, fmtTs, useApi, useIdentity } from "../api";
import { Badge, Err } from "../components/ui";

export default function DemoLab() {
  const id = useIdentity();
  const { data: st, reload } = useApi<any>("/api/demo/state", 4000);
  const { data: q, reload: reloadQ } = useApi<any>("/api/queue", 4000);
  const [clock, setClock] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [chaos, setChaos] = useState<any>({ timeout_rate: 0, error_rate: 0, latency_ms: 0, target_prefixes: "", stale_feed_machines: "" });
  useEffect(() => {
    if (st?.chaos) setChaos({ ...st.chaos, target_prefixes: (st.chaos.target_prefixes || []).join(","), stale_feed_machines: (st.chaos.stale_feed_machines || []).join(",") });
    if (st?.sim_clock && !clock) setClock(st.sim_clock.slice(0, 16));
  }, [st]);
  const isAdmin = id.role === "Admin";

  async function call(path: string, body?: unknown, label?: string) {
    setErr(null); setMsg(null);
    try { const r = await api<any>(path, { method: "POST", body }); setMsg(label ?? "Done"); reload(); reloadQ(); return r; }
    catch (e) { setErr((e as Error).message); }
  }
  const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  return (
    <>
      <div className="page-head"><h1>Demo / Failure Lab</h1><span className="sub">Admin only. Active conditions are always shown in the red banner so a failure is never mistaken for normal behaviour.</span></div>
      {!isAdmin && <div className="notice warn">Switch the demo role to <b>Admin</b> to use these controls (the backend rejects other roles).</div>}
      <Err e={err} />
      {msg && <div className="notice ok">{msg}</div>}
      <div className="grid g2">
        <div className="panel">
          <h2>Replay scenarios</h2>
          <div className="small muted" style={{ marginBottom: 6 }}>Presets only move the simulation clock / chaos switches. You still start the workflow; every result is computed live from the mock APIs.</div>
          <table>
            <thead><tr><th>Key</th><th>Scenario</th><th>Machine</th><th>Clock</th><th /></tr></thead>
            <tbody>{Object.entries(st?.scenarios ?? {}).map(([k, s]: any) => (
              <tr key={k}><td className="mono">{k}</td><td><b>{s.title}</b><div className="small muted">{s.notes}</div>{s.requested_start && <div className="small">Requested start to enter on the machine page: <span className="mono">{fmtTs(s.requested_start)}</span></div>}</td><td className="mono"><Link to={`/machines/${s.machine_id}`}>{s.machine_id}</Link></td><td className="small">{fmtTs(s.sim_clock)}</td>
                <td><button className="primary" disabled={!isAdmin} onClick={() => call(`/api/demo/scenario/${k}`, undefined, `Scenario ${k} loaded - open ${s.machine_id} and start the workflow`)}>Load</button></td></tr>))}</tbody>
          </table>
          <div className="small muted" style={{ marginTop: 6 }}>Inputs stay changeable: pick another machine, clock or requested start and the outcome is recomputed live.</div>
        </div>
        <div className="panel">
          <h2>Simulation clock</h2>
          <div className="row">
            <input type="datetime-local" value={clock} onChange={(e) => setClock(e.target.value)} />
            <button className="primary" disabled={!isAdmin} onClick={() => call("/api/demo/clock", { sim_clock: `${clock}:00+05:30` }, "Clock moved; fleet rescan started")}>Set (IST)</button>
            <button disabled={!isAdmin} onClick={() => { setClock("2026-11-14T08:00"); call("/api/demo/clock", { sim_clock: "2026-11-14T08:00:00+05:30" }, "Clock reset to default now"); }}>Default now</button>
          </div>
          <div className="small muted" style={{ marginTop: 4 }}>Current: {fmtTs(st?.sim_clock)}. The clock drives Historian visibility, SOP 12-month validity, weekend Plant 2 link and schedule context.</div>
          <div className="sep" />
          <h2>Plant 2 cloud link</h2>
          <div className="row">
            {["online", "offline", "weekend"].map((m) => <button key={m} className={st?.chaos?.plant2_cloud === m ? "primary" : ""} disabled={!isAdmin} onClick={() => call("/api/demo/chaos", { plant2_cloud: m }, `Plant 2 link: ${m}`)}>{m}</button>)}
          </div>
          <div className="sep" />
          <h2>App-level faults</h2>
          <div className="row">
            <button className={st?.app_faults?.ml_down ? "danger" : ""} disabled={!isAdmin} onClick={() => call("/api/demo/chaos", { ml_down: !st?.app_faults?.ml_down })}>ML adapter {st?.app_faults?.ml_down ? "DOWN (click to restore)" : "up"}</button>
            <button className={st?.app_faults?.rag_down ? "danger" : ""} disabled={!isAdmin} onClick={() => call("/api/demo/chaos", { rag_down: !st?.app_faults?.rag_down })}>RAG adapter {st?.app_faults?.rag_down ? "DOWN (click to restore)" : "up"}</button>
          </div>
          <div className="sep" />
          <div className="row">
            <button className="danger" disabled={!isAdmin} onClick={() => { if (confirm("Reset mock APIs (clock, chaos, CMMS/inventory/PR state) and clear all app workflows, approvals and trace?")) call("/api/demo/reset", undefined, "Full reset done"); }}>Reset everything</button>
          </div>
        </div>
      </div>
      <div className="grid g2" style={{ marginTop: 12 }}>
        <div className="panel">
          <h2>Mock API chaos</h2>
          <div className="grid g2">
            <label className="small">Timeout rate (0–1; hangs 8 s then 504)<input type="number" step="0.05" min={0} max={1} value={chaos.timeout_rate} onChange={(e) => setChaos({ ...chaos, timeout_rate: Number(e.target.value) })} /></label>
            <label className="small">Error rate (0–1; HTTP 500)<input type="number" step="0.05" min={0} max={1} value={chaos.error_rate} onChange={(e) => setChaos({ ...chaos, error_rate: Number(e.target.value) })} /></label>
            <label className="small">Artificial latency (ms)<input type="number" step="100" min={0} max={10000} value={chaos.latency_ms} onChange={(e) => setChaos({ ...chaos, latency_ms: Number(e.target.value) })} /></label>
            <label className="small">Target services (prefixes, comma)<input placeholder="/suppliers,/cmms" value={chaos.target_prefixes} onChange={(e) => setChaos({ ...chaos, target_prefixes: e.target.value })} /></label>
            <label className="small">Stale / frozen feed machines (comma)<input placeholder="P1-VMC-04" value={chaos.stale_feed_machines} onChange={(e) => setChaos({ ...chaos, stale_feed_machines: e.target.value })} /></label>
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="primary" disabled={!isAdmin} onClick={() => call("/api/demo/chaos", { timeout_rate: chaos.timeout_rate, error_rate: chaos.error_rate, latency_ms: chaos.latency_ms, target_prefixes: list(chaos.target_prefixes), stale_feed_machines: list(chaos.stale_feed_machines) }, "Chaos applied")}>Apply chaos</button>
            <button disabled={!isAdmin} onClick={() => call("/api/demo/chaos", { timeout_rate: 0, error_rate: 0, latency_ms: 0, target_prefixes: [], stale_feed_machines: [] }, "Chaos cleared")}>Clear chaos</button>
            <button disabled={!isAdmin} onClick={() => call("/api/demo/chaos", { error_rate: 1, target_prefixes: ["/suppliers"] }, "Supplier API down")}>Supplier API down</button>
            <button disabled={!isAdmin} onClick={() => call("/api/demo/chaos", { error_rate: 1, target_prefixes: ["/cmms"] }, "CMMS down")}>CMMS down</button>
          </div>
          <div className="sep" />
          <h3>Active conditions</h3>
          {st?.active_conditions?.length ? st.active_conditions.map((c: string) => <div key={c}><Badge s={c} t="bad" /></div>) : <span className="small muted">none — normal operation</span>}
        </div>
        <div className="panel">
          <div className="phead"><h2>Offline / deferred queue</h2><button onClick={() => call("/api/queue/process", undefined, "Queue processed")}>Process now</button></div>
          <div className="small muted">Poller: mock API {q?.runtime?.mock_api} · Plant 2 offline {String(q?.runtime?.plant2_offline)} · last poll {fmtTs(q?.runtime?.last_poll)}</div>
          <table style={{ marginTop: 6 }}>
            <thead><tr><th>Queue</th><th>Workflow</th><th>Kind / action</th><th>Status</th><th>Reason</th></tr></thead>
            <tbody>{(q?.items ?? []).slice().reverse().slice(0, 30).map((i: any) => (
              <tr key={i.queue_id}><td className="mono small">{i.queue_id}</td><td className="mono small"><Link to={`/workflows/${i.workflow_id}`}>{i.workflow_id}</Link></td><td className="small">{i.kind} · {i.action_type}</td><td><Badge s={i.status} /></td><td className="small">{i.reason}</td></tr>))}</tbody>
          </table>
        </div>
      </div>
    </>
  );
}
