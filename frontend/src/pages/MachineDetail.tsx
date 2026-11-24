import { Activity, ArrowUpRight, CalendarClock, ClipboardList, CircleGauge, Gauge, History, IdCard, Play, Thermometer, Wrench, Zap } from "../components/icons";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, fmtTs, inrShort, useApi, useIdentity } from "../api";
import { canView } from "../roles";
import { Segmented } from "../components/controls";
import { Swap } from "../components/motion";
import { useToast } from "../components/overlays";
import { Badge, CardHead, Empty, Err, KV, Notice, PageHead, PageSkeleton, Skeleton, Stub } from "../components/ui";

const RANGES: [string, string][] = [["24", "24 h"], ["72", "72 h"], ["168", "7 d"], ["336", "14 d"]];

function SensorChart({ rows, k, label, unit, color, icon: Icon, step }: { rows: any[]; k: string; label: string; unit: string; color: string; icon: any; step?: boolean }) {
  const [anim, setAnim] = useState(true);
  useEffect(() => { const t = setTimeout(() => setAnim(false), 900); return () => clearTimeout(t); }, []);
  const last = rows.length ? rows[rows.length - 1][k] : null;
  return (
    <div style={{ minWidth: 0 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
        <span className="row small" style={{ color: "var(--label-2)", fontWeight: 500 }}><Icon size={14} color={color} /> {label}</span>
        <span className="small tnum"><b style={{ fontWeight: 600 }}>{last === null || last === undefined ? "–" : Number(last).toFixed(k === "running" ? 0 : 2)}</b> <span className="muted">{unit}</span></span>
      </div>
      <ResponsiveContainer width="100%" height={140}>
        <AreaChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
          <CartesianGrid stroke="rgba(128,128,128,0.14)" vertical={false} />
          <XAxis dataKey="t" tick={{ fontSize: 11, fill: "#76767C" }} tickLine={false} axisLine={false} minTickGap={48} />
          <YAxis tick={{ fontSize: 11, fill: "#76767C" }} tickLine={false} axisLine={false} domain={["auto", "auto"]} width={44} />
          <Tooltip contentStyle={{ fontSize: 12, borderRadius: 10, border: "none", boxShadow: "0 8px 24px rgba(0,0,0,.15)", background: "var(--surface)", color: "var(--label)" }} />
          <Area type={step ? "stepAfter" : "monotone"} dataKey={k} stroke={color} strokeWidth={1.75} fill={color} fillOpacity={0.08} dot={false}
            isAnimationActive={anim} animationDuration={600} animationEasing="ease-out" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function MachineDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { role } = useIdentity();
  const [hours, setHours] = useState("72");
  const { data, error } = useApi<any>(`/api/machines/${id}`, 15000);
  const { data: sens, error: sErr } = useApi<any>(`/api/machines/${id}/sensors?hours=${hours}`, 30000);
  const [symptom, setSymptom] = useState("");
  const [reqStart, setReqStart] = useState("");
  const [busy, setBusy] = useState(false);
  const m = data?.machine;
  const ml = data?.ml;
  const rows = (sens?.readings ?? []).map((r: any) => ({ ...r, t: r.timestamp.slice(5, 16).replace("T", " "), running: r.machine_state === "RUNNING" ? 1 : 0 }));
  const active = (data?.workflows ?? []).find((w: any) => !["FAILED_SAFE", "ESCALATED", "SAFETY_BLOCKED", "REJECTED", "MONITORING_ONLY", "CANCELLED", "COMPLETED"].includes(w.status));

  async function start(operator: boolean) {
    setBusy(true);
    try {
      const r = await api<any>("/api/workflows", { method: "POST", body: { machine_id: id, source: operator ? "operator" : "historian", symptom: operator ? symptom : null,
        requested_start: reqStart ? `${reqStart}:00+05:30` : null } });
      toast({ tone: "ok", title: "Workflow started", detail: r.workflow_id, cue: "success" });
      nav(`/workflows/${r.workflow_id}`);
    } catch (e) { toast({ tone: "bad", title: "Could not start workflow", detail: (e as Error).message }); }
    finally { setBusy(false); }
  }

  return (
    <>
      <PageHead
        eyebrow={<><Link to="/machines">Machines</Link><span>›</span><span>{m?.plant_name ?? "…"}</span></>}
        title={<span className="row" style={{ gap: 12 }}>{id}{ml && <Badge s={ml.risk} />}</span>}
        sub={m ? `${m.class_name} · ${m.oem} ${m.model} · line ${m.line}` : <Skeleton w={280} />}
        actions={<>
          {canView(role, "technician") && <Link to={`/technician?machine=${id}`}><button><Wrench size={14} /> Technician Assistant</button></Link>}
          {active ? (canView(role, "workflows") && <Link to={`/workflows/${active.workflow_id}`}><button className="primary"><ArrowUpRight size={14} /> View active workflow</button></Link>)
            : role === "Maintenance Manager" ? <button className="primary" disabled={busy} onClick={() => start(false)}><Play size={14} /> Start predictive workflow</button>
            : <span className="small muted">Workflows are started by the maintenance manager</span>}
        </>} />
      <Err e={error} />
      <Swap k={data ? "d" : "l"}>
        {!data ? <PageSkeleton rows={4} /> : (
          <div>
            <div className="grid g3" style={{ marginBottom: 16 }}>
              <div className="panel">
                <CardHead title="Identity" icon={IdCard} />
                <KV rows={[["Plant", m.plant_name], ["Line", m.line], ["Model", `${m.oem} · ${m.model}`], ["Installed", m.install_year], ["Criticality", m.criticality],
                  ["Downtime cost", `${inrShort(m.downtime_cost_inr_per_hour)} / h`], ["Pilot scope", m.pilot ? "Yes · IMM / VMC" : "No · browse only"]]} />
              </div>
              <div className="panel">
                <CardHead title="ML health" icon={CircleGauge} color={ml?.risk === "HIGH" ? "var(--red)" : "var(--green)"} trailing={<Stub show={ml?.is_stub} label="Stub · R2 model pending" />} />
                {ml ? (
                  <>
                    <div className="row" style={{ alignItems: "baseline", gap: 6, marginBottom: 10 }}>
                      <b style={{ fontSize: 34, fontWeight: 700, letterSpacing: "-0.03em", color: ml.risk === "HIGH" ? "var(--red)" : ml.risk === "MEDIUM" ? "var(--orange)" : "var(--green)" }}><Swap k={ml.health_score} inline>{ml.health_score}</Swap></b>
                      <span className="muted small">health / 100 · anomaly {ml.anomaly_score}</span>
                    </div>
                    <KV rows={[["Failure window", ml.predicted_failure_window ?? "–"], ["Signals", (ml.main_signals || []).map((s: string) => s.replace(/_/g, " ")).join(", ") || "none"],
                      ["Model", <span className="id">{ml.model_version}</span>], ["Evaluated (sim)", fmtTs(ml.evaluated_at)]]} />
                  </>
                ) : <Empty icon={CircleGauge}>{data.ml_error ?? "Not scored yet"}</Empty>}
                <div className="small muted" style={{ marginTop: 10 }}>Computed by the ML adapter. The LLM never computes these fields.</div>
              </div>
              <div className="panel">
                <CardHead title="Start options" icon={CalendarClock} />
                <label className="small muted" style={{ display: "block" }}>Requested maintenance start (optional, IST)
                  <input type="datetime-local" value={reqStart} onChange={(e) => setReqStart(e.target.value)} style={{ display: "block", marginTop: 6, width: "100%" }} /></label>
                <div className="small muted" style={{ margin: "12px 0 6px" }}>Operator-reported symptom (informs diagnosis only)</div>
                <textarea rows={2} value={symptom} onChange={(e) => setSymptom(e.target.value)} placeholder="e.g. hydraulic pump noise, AL-410 alarm repeating" />
                <button style={{ marginTop: 10 }} disabled={!symptom || !!active || busy} onClick={() => start(true)}><ClipboardList size={14} /> Start operator-reported workflow</button>
              </div>
            </div>
            <div className="panel">
              <CardHead title="Sensors" icon={Activity}
                trailing={<>
                  {sens && <span className="small muted">{sens.source}{sens.degraded && " · degraded"} · {sens.readings.length} rows · {sens.normalization?.unit_conversions ?? 0} unit conversions</span>}
                  {sens && (sens.data_quality?.issues?.length ? <Badge s={sens.data_quality.issues.join(", ")} t="bad" raw /> : <Badge s="Data OK" t="ok" raw />)}
                  <Segmented label="Range" value={hours} onChange={setHours} options={RANGES} />
                </>} />
              <Err e={sErr} />
              <Notice tone="warn" show={sens?.data_quality?.age_hours > 3}>Stale feed: the latest reading is {sens?.data_quality?.age_hours} h older than the simulation clock.</Notice>
              <Swap k={sens ? `s${hours}` : "l"}>
                {!sens ? <div className="grid g2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} h={150} r={10} />)}</div> : rows.length ? (
                  <div className="grid g2">
                    <SensorChart rows={rows} k="vibration_rms" label="Vibration RMS" unit="mm/s" color="#0A84FF" icon={Activity} />
                    <SensorChart rows={rows} k="temperature" label="Temperature" unit="°C" color="#FF453A" icon={Thermometer} />
                    <SensorChart rows={rows} k="spindle_load_pct" label="Spindle / drive load" unit="%" color="#8E8E93" icon={Gauge} />
                    <SensorChart rows={rows} k="running" label="Machine running" unit="1 = running" color="#30D158" icon={Zap} step />
                  </div>
                ) : <Empty icon={Activity}>No readings in this range.</Empty>}
              </Swap>
            </div>
            <div className="grid g2" style={{ marginTop: 16 }}>
              <div className="panel tight">
                <CardHead title="Maintenance history" icon={History} trailing={<span className="small muted">MTTR {data.mttr_hours ?? "–"} h · technician names hidden</span>} />
                <div className="table-wrap" style={{ maxHeight: 340 }}>
                  <table>
                    <thead><tr><th>WO</th><th>Type</th><th>Opened</th><th className="num">Down h</th><th>Failure</th><th>Parts</th></tr></thead>
                    <tbody>
                      {data.history.filter((h: any) => h.wo_type !== "PREVENTIVE").slice(0, 60).map((h: any) => (
                        <tr key={h.wo_number} title={h.work_notes}><td className="id small">{h.wo_number}</td><td><Badge s={h.wo_type} t={h.wo_type === "BREAKDOWN" ? "bad" : "muted"} /></td>
                          <td className="small tnum">{fmtTs(h.opened_at).slice(0, 10)}</td><td className="num">{h.downtime_hours}</td><td className="small">{h.failure_code ? h.failure_code.replace(/_/g, " ").toLowerCase() : h.problem_reported}</td><td className="small id">{h.parts_used}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="panel tight">
                <CardHead title="Workflows for this machine" icon={ClipboardList} />
                <table>
                  <thead><tr><th>Workflow</th><th>Status</th><th>Risk</th><th>Created</th></tr></thead>
                  <tbody>
                    {data.workflows.map((w: any) => (
                      <tr key={w.workflow_id} className="clickable" onClick={() => nav(`/workflows/${w.workflow_id}`)}><td className="id">{w.workflow_id}</td><td><Badge s={w.status} /></td><td><Badge s={w.risk} /></td><td className="small tnum">{fmtTs(w.created_at)}</td></tr>
                    ))}
                  </tbody>
                </table>
                {!data.workflows.length && <Empty icon={ClipboardList}>No workflows yet for this machine.</Empty>}
                <div style={{ padding: "8px 20px 16px" }}>
                  <h3>Parts used historically</h3>
                  <div className="row">{Object.entries(data.parts_used).map(([p, n]) => <span key={p} className="badge b-muted" style={{ fontFamily: "var(--mono)" }}>{p} ×{String(n)}</span>)}</div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
