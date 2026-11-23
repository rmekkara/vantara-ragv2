import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fmtTs, pct, useApi } from "../api";
import MachinePicker from "../components/MachinePicker";
import { Badge, Empty, Err } from "../components/ui";

const COLORS: Record<string, string> = { "P1-CRITICAL": "#b42318", "P2-HIGH": "#d9822b", "P3-NORMAL": "#5b7a99", NO_LOAD: "#1f7a46" };

export default function Planning() {
  const [sp, setSp] = useSearchParams();
  const [machine, setMachine] = useState(sp.get("machine") || "P2-VMC-02");
  const [dur, setDur] = useState(8);
  const { data, error } = useApi<any>(machine ? `/api/planning/${machine}?duration_hours=${dur}&days=7` : null, 15000);
  const now = data ? new Date(data.sim_clock).getTime() : 0;
  return (
    <>
      <div className="page-head">
        <h1>Maintenance Planning</h1>
        <span className="sub">Production schedule from the Planning API. The system proposes windows; it never overrides production.</span>
      </div>
      <div className="filters">
        <label>Machine <MachinePicker value={machine} onChange={(v) => { setMachine(v); setSp({ machine: v }); }} /></label>
        <label>Duration (h) <input type="number" min={1} max={72} value={dur} onChange={(e) => setDur(Number(e.target.value) || 1)} style={{ width: 60 }} /></label>
        <div className="legend">{Object.entries(COLORS).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}</div>
      </div>
      <Err e={error} />
      {data && (
        <div className="grid g-side">
          <div className="panel">
            <div className="phead"><h2>Shifts — next 7 days</h2><span className="small muted">No-load share: {pct(data.no_load_share)} · desired planner notice ~48 h</span></div>
            <div className="sched-grid">
              {data.schedule.map((s: any) => {
                const past = new Date(s.shift_start).getTime() < now;
                return <div key={s.shift_start} className="sched-cell" title={`${fmtTs(s.shift_start)} shift ${s.shift} · ${s.order_priority} · ${s.customer || "-"} · qty ${s.planned_qty}`}
                  style={{ background: COLORS[s.order_priority] ?? "#999", opacity: past ? 0.35 : 1 }}>{s.shift_start.slice(8, 10)}{s.shift}</div>;
              })}
            </div>
            <div className="sep" />
            <div className="table-wrap" style={{ maxHeight: 360 }}>
              <table>
                <thead><tr><th>Shift start</th><th>Shift</th><th>Priority</th><th>Customer</th><th>Part</th><th className="num">Qty</th></tr></thead>
                <tbody>{data.schedule.map((s: any) => <tr key={s.shift_start}><td className="small">{fmtTs(s.shift_start)}</td><td>{s.shift}</td><td><Badge s={s.order_priority} t={s.order_priority === "P1-CRITICAL" ? "bad" : s.order_priority === "NO_LOAD" ? "ok" : "muted"} /></td><td className="small">{s.customer}</td><td className="small mono">{s.part_number}</td><td className="num">{s.planned_qty}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
          <div>
            <div className="panel">
              <h2>No-load windows for {dur} h</h2>
              <table>
                <thead><tr><th>Start</th><th>End</th><th className="num">Notice h</th></tr></thead>
                <tbody>{data.no_load_windows.map((w: any) => <tr key={w.start}><td className="small">{fmtTs(w.start)}</td><td className="small">{fmtTs(w.end)}</td><td className="num">{Math.round((new Date(w.start).getTime() - now) / 3600000)}</td></tr>)}</tbody>
              </table>
              {!data.no_load_windows.length && <Empty>No fully no-load window of this length in 7 days.</Empty>}
            </div>
            <div className="panel">
              <h2>Maintenance requests from workflows</h2>
              {data.requests.map((r: any) => (
                <div key={r.workflow_id + r.request_id} className="small" style={{ marginBottom: 6 }}>
                  <Link className="mono" to={`/workflows/${r.workflow_id}`}>{r.workflow_id}</Link> <Badge s={r.status} /> {r.request_id} · requested {fmtTs(r.start)}
                  <div className="muted">{r.planner_message}</div>
                  {r.selected && <div>Confirmed window: {fmtTs(r.selected.start)}</div>}
                </div>
              ))}
              {!data.requests.length && <Empty>No maintenance requests for this machine.</Empty>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
