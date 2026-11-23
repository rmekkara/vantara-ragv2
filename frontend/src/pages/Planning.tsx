import { CalendarClock, CalendarRange, Clock, Send } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fmtTs, useApi } from "../api";
import { Segmented } from "../components/controls";
import MachinePicker from "../components/MachinePicker";
import { Swap } from "../components/motion";
import { Badge, CardHead, Empty, Err, PageHead, PageSkeleton } from "../components/ui";

// Accessible fills: white text >= 4.5:1 on every cell
const COLORS: Record<string, string> = { "P1-CRITICAL": "#B3261E", "P2-HIGH": "#A34A00", "P3-NORMAL": "#5E5E63", NO_LOAD: "#1E7A35" };

export default function Planning() {
  const [sp, setSp] = useSearchParams();
  const [machine, setMachine] = useState(sp.get("machine") || "P2-VMC-02");
  const [dur, setDur] = useState("8");
  const { data, error } = useApi<any>(machine ? `/api/planning/${machine}?duration_hours=${dur}&days=7` : null, 15000);
  const now = data ? new Date(data.sim_clock).getTime() : 0;
  return (
    <>
      <PageHead title="Planning" sub="Production schedule from the Planning API. The system proposes windows — it never overrides production." />
      <div className="filters">
        <MachinePicker value={machine} onChange={(v) => { setMachine(v); setSp({ machine: v }); }} />
        <span className="field">Repair duration</span>
        <Segmented label="Duration" value={dur} onChange={setDur} options={[["4", "4 h"], ["8", "8 h"], ["12", "12 h"], ["24", "24 h"]]} />
        <div className="legend">{Object.entries(COLORS).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k === "NO_LOAD" ? "No load" : k}</span>)}</div>
      </div>
      <Err e={error} />
      <Swap k={data ? `d${machine}` : "l"}>
        {!data ? <PageSkeleton rows={8} /> : (
          <div className="grid g-side">
            <div className="panel">
              <CardHead title="Shifts · next 7 days" icon={CalendarRange} trailing={<span className="small muted">No-load share {data.no_load_share === null ? "–" : `${Math.round(data.no_load_share * 100)}%`} · planners want ~48 h notice</span>} />
              <div className="sched-grid">
                {data.schedule.map((s: any, i: number) => {
                  const past = new Date(s.shift_start).getTime() < now;
                  return <div key={s.shift_start} className="sched-cell" title={`${fmtTs(s.shift_start)} · shift ${s.shift} · ${s.order_priority} · ${s.customer || "-"} · qty ${s.planned_qty}`}
                    style={past ? { background: "var(--fill-hover)", color: "var(--label-2)", animationDelay: `${Math.min(i, 30) * 12}ms` } : { background: COLORS[s.order_priority] ?? "#5E5E63", animationDelay: `${Math.min(i, 30) * 12}ms` }}>{s.shift_start.slice(8, 10)}{s.shift}</div>;
                })}
              </div>
              <div className="sep" />
              <div className="table-wrap" style={{ maxHeight: 380 }}>
                <table>
                  <thead><tr><th>Shift start</th><th>Shift</th><th>Priority</th><th>Customer</th><th>Part</th><th className="num">Qty</th></tr></thead>
                  <tbody>{data.schedule.map((s: any) => <tr key={s.shift_start}><td className="small tnum">{fmtTs(s.shift_start)}</td><td>{s.shift}</td><td><Badge s={s.order_priority} t={s.order_priority === "P1-CRITICAL" ? "bad" : s.order_priority === "NO_LOAD" ? "ok" : s.order_priority === "P2-HIGH" ? "warn" : "muted"} /></td><td className="small">{s.customer}</td><td className="small id">{s.part_number}</td><td className="num">{s.planned_qty}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            <div>
              <div className="panel">
                <CardHead title={`No-load windows · ${dur} h`} icon={Clock} color="var(--green)" />
                {data.no_load_windows.map((w: any) => (
                  <div key={w.start} className="check" style={{ justifyContent: "space-between" }}><span className="tnum">{fmtTs(w.start)} → {fmtTs(w.end).slice(11)}</span><span className="small muted tnum">{Math.round((new Date(w.start).getTime() - now) / 3600000)} h notice</span></div>
                ))}
                {!data.no_load_windows.length && <Empty icon={Clock}>No fully idle window of this length in the next 7 days.</Empty>}
              </div>
              <div className="panel">
                <CardHead title="Maintenance requests" icon={Send} />
                {data.requests.map((r: any) => (
                  <div key={r.workflow_id + r.request_id} style={{ marginBottom: 10 }}>
                    <div className="row"><Link className="id" to={`/workflows/${r.workflow_id}`}>{r.workflow_id}</Link><Badge s={r.status} /></div>
                    <div className="small muted">{r.request_id} · requested {fmtTs(r.start)} · {r.planner_message}</div>
                    {r.selected && <div className="small">Confirmed window {fmtTs(r.selected.start)}</div>}
                  </div>
                ))}
                {!data.requests.length && <Empty icon={CalendarClock}>No maintenance requests for this machine.</Empty>}
              </div>
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
