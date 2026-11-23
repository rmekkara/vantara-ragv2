import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, fmtTs, inr, useApi } from "../api";
import { Badge, Empty, Err, KV, Stub } from "../components/ui";

const RANGES: [string, number][] = [["24 h", 24], ["72 h", 72], ["7 d", 168], ["14 d", 336]];

function SensorChart({ rows, k, label, unit, color }: { rows: any[]; k: string; label: string; unit: string; color: string }) {
  return (
    <div>
      <h3>{label} <span className="muted" style={{ textTransform: "none" }}>({unit})</span></h3>
      <ResponsiveContainer width="100%" height={150}>
        <LineChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: -12 }}>
          <CartesianGrid stroke="#eceef0" vertical={false} />
          <XAxis dataKey="t" tick={{ fontSize: 10 }} minTickGap={40} />
          <YAxis tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
          <Tooltip contentStyle={{ fontSize: 11 }} />
          <Line type="monotone" dataKey={k} stroke={color} dot={false} strokeWidth={1.5} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function MachineDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [hours, setHours] = useState(72);
  const { data, error } = useApi<any>(`/api/machines/${id}`, 15000);
  const { data: sens, error: sErr } = useApi<any>(`/api/machines/${id}/sensors?hours=${hours}`, 30000);
  const [symptom, setSymptom] = useState("");
  const [reqStart, setReqStart] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const m = data?.machine;
  const ml = data?.ml;
  const rows = (sens?.readings ?? []).map((r: any) => ({ ...r, t: r.timestamp.slice(5, 16).replace("T", " "), running: r.machine_state === "RUNNING" ? 1 : 0 }));
  const active = (data?.workflows ?? []).find((w: any) => !["READY_FOR_MAINTENANCE", "FAILED_SAFE", "ESCALATED", "SAFETY_BLOCKED", "REJECTED", "MONITORING_ONLY", "CANCELLED", "COMPLETED"].includes(w.status));

  async function start(operator: boolean) {
    setMsg(null);
    try {
      const r = await api<any>("/api/workflows", { method: "POST", body: { machine_id: id, source: operator ? "operator" : "historian", symptom: operator ? symptom : null,
        requested_start: reqStart ? `${reqStart}:00+05:30` : null } });
      nav(`/workflows/${r.workflow_id}`);
    } catch (e) { setMsg((e as Error).message); }
  }

  return (
    <>
      <div className="page-head">
        <h1 className="mono">{id}</h1>
        <span className="sub">{m?.class_name} · {m?.model} · {m?.plant_name}</span>
        <div className="actions">
          {active ? <Link to={`/workflows/${active.workflow_id}`}><button className="primary">View active workflow</button></Link>
            : <button className="primary" onClick={() => start(false)}>Start predictive workflow</button>}
          <Link to={`/technician?machine=${id}`}><button>Technician Assistant</button></Link>
        </div>
      </div>
      <Err e={error} /><Err e={msg} />
      <div className="grid g3" style={{ marginBottom: 12 }}>
        <div className="panel">
          <h2>Identity</h2>
          {m && <KV rows={[["Machine", <span className="mono">{m.machine_id}</span>], ["Plant", m.plant_name], ["Line", m.line], ["OEM / model", `${m.oem} · ${m.model}`],
            ["Installed", m.install_year], ["Criticality", m.criticality], ["Downtime cost", `${inr(m.downtime_cost_inr_per_hour)} / h`], ["Sensors", m.sensors],
            ["Pilot scope", m.pilot ? "Yes (IMM/VMC)" : "No - browse only"]]} />}
        </div>
        <div className="panel">
          <div className="phead"><h2>ML health</h2><Stub show={ml?.is_stub} label="STUB baseline (R2 model pending)" /></div>
          {ml ? <KV rows={[["Health score", <b className="mono">{ml.health_score}</b>], ["Anomaly score", <span className="mono">{ml.anomaly_score}</span>], ["Risk", <Badge s={ml.risk} />],
            ["Failure window", ml.predicted_failure_window ?? "–"], ["Contributing signals", (ml.main_signals || []).join(", ") || "none"],
            ["Model version", <span className="mono small">{ml.model_version}</span>], ["Evaluated at (sim)", fmtTs(ml.evaluated_at)]]} />
            : <Empty>{data?.ml_error ?? "Not scored yet"}</Empty>}
          <div className="small muted" style={{ marginTop: 6 }}>Computed by the ML adapter. The LLM never computes these fields.</div>
        </div>
        <div className="panel">
          <h2>Start options</h2>
          <label className="small muted">Requested maintenance start (optional, IST) — otherwise the Scheduling Agent proposes one; the Planner decides any conflict
            <input type="datetime-local" value={reqStart} onChange={(e) => setReqStart(e.target.value)} style={{ display: "block", marginTop: 3 }} /></label>
          <div className="sep" />
          <div className="small muted" style={{ marginBottom: 6 }}>Operator-reported issue (ML still scores; the symptom only informs diagnosis).</div>
          <textarea rows={2} value={symptom} onChange={(e) => setSymptom(e.target.value)} placeholder="e.g. hydraulic pump noise, AL-410 alarm repeating" />
          <div className="row" style={{ marginTop: 6 }}><button disabled={!symptom || !!active} onClick={() => start(true)}>Start operator-reported workflow</button></div>
        </div>
      </div>
      <div className="panel">
        <div className="phead">
          <h2>Sensors</h2>
          <div className="row">
            {sens && <span className="small muted">source: {sens.source}{sens.degraded && " (edge gateway - degraded)"} · {sens.readings.length} rows · unit conversions: {sens.normalization?.unit_conversions ?? 0}</span>}
            {sens?.data_quality?.issues?.length ? <Badge s={sens.data_quality.issues.join(", ")} t="bad" /> : sens && <Badge s="DATA OK" t="ok" />}
            {RANGES.map(([l, h]) => <button key={l} className={hours === h ? "primary" : ""} onClick={() => setHours(h)}>{l}</button>)}
          </div>
        </div>
        <Err e={sErr} />
        {sens?.data_quality?.age_hours > 3 && <div className="notice warn">Stale feed: latest reading is {sens.data_quality.age_hours} h older than the simulation clock.</div>}
        {rows.length ? (
          <div className="grid g2">
            <SensorChart rows={rows} k="vibration_rms" label="Vibration RMS" unit="mm/s" color="#1f5fa8" />
            <SensorChart rows={rows} k="temperature" label="Temperature" unit="°C, normalised" color="#b42318" />
            <SensorChart rows={rows} k="spindle_load_pct" label="Spindle / drive load" unit="%" color="#4a5159" />
            <SensorChart rows={rows} k="running" label="Machine state" unit="1 = RUNNING" color="#1f7a46" />
          </div>
        ) : <Empty>No readings in range.</Empty>}
      </div>
      <div className="grid g2" style={{ marginTop: 12 }}>
        <div className="panel tight">
          <div className="phead"><h2>Maintenance history (CMMS)</h2><span className="small muted">MTTR (breakdowns): {data?.mttr_hours ?? "–"} h · technician names hidden</span></div>
          <div className="table-wrap" style={{ maxHeight: 320 }}>
            <table>
              <thead><tr><th>WO</th><th>Type</th><th>Opened</th><th className="num">Down h</th><th>Failure</th><th>Parts</th></tr></thead>
              <tbody>
                {(data?.history ?? []).filter((h: any) => h.wo_type !== "PREVENTIVE").slice(0, 60).map((h: any) => (
                  <tr key={h.wo_number} title={h.work_notes}><td className="mono small">{h.wo_number}</td><td><Badge s={h.wo_type} t={h.wo_type === "BREAKDOWN" ? "bad" : "muted"} /></td>
                    <td className="small">{fmtTs(h.opened_at)}</td><td className="num">{h.downtime_hours}</td><td className="small">{h.failure_code || h.problem_reported}</td><td className="small mono">{h.parts_used}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="panel tight">
          <div className="phead"><h2>Workflows for this machine</h2></div>
          <table>
            <thead><tr><th>Workflow</th><th>Status</th><th>Risk</th><th>Created</th></tr></thead>
            <tbody>
              {(data?.workflows ?? []).map((w: any) => (
                <tr key={w.workflow_id}><td className="mono"><Link to={`/workflows/${w.workflow_id}`}>{w.workflow_id}</Link></td><td><Badge s={w.status} /></td><td><Badge s={w.risk} /></td><td className="small">{fmtTs(w.created_at)}</td></tr>
              ))}
            </tbody>
          </table>
          {!data?.workflows?.length && <Empty>No workflows yet.</Empty>}
          <div className="sep" />
          <div style={{ padding: "0 12px 12px" }}>
            <h3>Parts used historically</h3>
            <div className="small mono">{Object.entries(data?.parts_used ?? {}).map(([p, n]) => `${p} ×${n}`).join(" · ") || "–"}</div>
          </div>
        </div>
      </div>
    </>
  );
}
