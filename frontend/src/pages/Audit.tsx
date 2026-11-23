import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fmtTs, useApi } from "../api";
import { Badge, Empty, Err } from "../components/ui";

export default function Audit() {
  const [sp] = useSearchParams();
  const [q, setQ] = useState("");
  const [wf, setWf] = useState(sp.get("workflow_id") || "");
  const [comp, setComp] = useState("");
  const [tab, setTab] = useState<"app" | "ent">("app");
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (wf) params.set("workflow_id", wf);
  if (comp) params.set("component", comp);
  const { data, error } = useApi<any[]>(`/api/audit?${params.toString()}`, 5000);
  const { data: ent } = useApi<any[]>(tab === "ent" ? "/api/audit/enterprise?limit=300" : null, 8000);
  return (
    <>
      <div className="page-head"><h1>Audit Trail</h1><span className="sub">Sensor → Prediction → Evidence → Reasoning → Decision → Approval → Action. Every high-impact decision is traceable.</span></div>
      <div className="tabs">
        <button className={tab === "app" ? "on" : ""} onClick={() => setTab("app")}>Application trace events</button>
        <button className={tab === "ent" ? "on" : ""} onClick={() => setTab("ent")}>Enterprise system audit (mock API)</button>
      </div>
      {tab === "app" ? (
        <>
          <div className="filters">
            <input placeholder="Search event, trace, decision, SOP, approval…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280 }} />
            <input placeholder="Workflow ID" value={wf} onChange={(e) => setWf(e.target.value)} style={{ width: 170 }} />
            <select value={comp} onChange={(e) => setComp(e.target.value)}>
              <option value="">All components</option>
              {["Orchestrator", "SensorPipeline", "MLAdapter", "DiagnosisAgent", "SafetyRules", "Rules", "WorkOrderAgent", "SchedulingAgent", "SparesAgent", "ProcurementAgent", "ApprovalEngine", "ActionLayer", "OfflineQueue", "EdgeP2", "TechnicianAssistant", "DemoLab", "Settings"].map((c) => <option key={c}>{c}</option>)}
            </select>
            <span className="small muted">{data?.length ?? 0} events (latest first)</span>
          </div>
          <Err e={error} />
          <div className="panel tight">
            <div className="table-wrap" style={{ maxHeight: "calc(100vh - 260px)" }}>
              <table>
                <thead><tr><th>Time (wall)</th><th>Sim time</th><th>Trace</th><th>Workflow</th><th>Machine</th><th>Component</th><th>Event</th><th>Tool / API</th><th>Decision</th><th>Approval</th><th>SOP / model / prompt</th><th>Actor</th><th>Status</th><th className="num">ms</th><th className="num">Retry</th><th>Detail</th></tr></thead>
                <tbody>{(data ?? []).map((e) => (
                  <tr key={e.id}>
                    <td className="mono small">{fmtTs(e.ts)}</td><td className="mono small">{fmtTs(e.sim_ts)}</td><td className="mono small">{e.trace_id}</td>
                    <td className="mono small">{e.workflow_id?.startsWith("MW-") ? <Link to={`/workflows/${e.workflow_id}`}>{e.workflow_id}</Link> : e.workflow_id}</td>
                    <td className="mono small">{e.machine_id}</td><td className="small">{e.component}</td><td className="mono small">{e.event}</td><td className="small mono">{e.tool}</td>
                    <td className="small">{e.decision}</td><td className="mono small">{e.approval_id}</td>
                    <td className="small mono">{[e.sop_version, e.model_version, e.prompt_version].filter(Boolean).join(" · ")}</td>
                    <td className="small">{e.actor}</td><td><Badge s={e.status} /></td><td className="num">{e.latency_ms ?? ""}</td><td className="num">{e.retry_count || ""}</td>
                    <td className="small" style={{ maxWidth: 360, wordBreak: "break-word" }}>{e.error || e.output_summary || e.input_summary}</td>
                  </tr>))}</tbody>
              </table>
              {data && !data.length && <Empty>No events match.</Empty>}
            </div>
          </div>
        </>
      ) : (
        <div className="panel tight">
          <div className="table-wrap" style={{ maxHeight: "calc(100vh - 220px)" }}>
            <table>
              <thead><tr><th>Sim time</th><th>Wall time</th><th>Path</th><th>Action</th><th>Payload</th></tr></thead>
              <tbody>{(ent ?? []).slice().reverse().map((e: any, i: number) => (
                <tr key={i}><td className="mono small">{fmtTs(e.at_sim)}</td><td className="mono small">{fmtTs(e.at_wall)}</td><td className="mono small">{e.path}</td><td>{e.action}</td>
                  <td className="small mono" style={{ maxWidth: 600, wordBreak: "break-word" }}>{JSON.stringify(e.payload).slice(0, 300)}</td></tr>))}</tbody>
            </table>
            {ent && !ent.length && <Empty>No enterprise writes recorded by the mock APIs.</Empty>}
          </div>
        </div>
      )}
    </>
  );
}
