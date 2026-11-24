import { ViewLink } from "../components/ViewLink";
import { Database, ScrollText, Search } from "../components/icons";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { fmtTs, useApi } from "../api";
import { Segmented, Listbox, TabPanel } from "../components/controls";
import { Swap } from "../components/motion";
import { Badge, Empty, Err, PageHead, PageSkeleton } from "../components/ui";

const COMPONENTS = ["Orchestrator", "SensorPipeline", "MLAdapter", "DiagnosisAgent", "SafetyRules", "Rules", "WorkOrderAgent", "SchedulingAgent", "SparesAgent", "ProcurementAgent",
  "ApprovalEngine", "ActionLayer", "OfflineQueue", "EdgeP2", "TechnicianAssistant", "DemoLab", "Settings"];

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
  const { data, error } = useApi<any[]>(tab === "app" ? `/api/audit?${params.toString()}` : null, 5000);
  const { data: ent } = useApi<any[]>(tab === "ent" ? "/api/audit/enterprise?limit=300" : null, 8000);
  return (
    <>
      <PageHead title="Audit Trail" sub="Sensor → prediction → evidence → reasoning → decision → approval → action. Every high-impact decision is traceable."
        actions={<Segmented label="Source" value={tab} onChange={setTab} options={[["app", "Application trace"], ["ent", "Enterprise systems"]]} />} />
      <TabPanel k={tab} dir={tab === "ent" ? 1 : -1}>
        {tab === "app" ? (
          <>
            <div className="filters">
              <div style={{ position: "relative" }}>
                <Search size={14} style={{ position: "absolute", left: 10, top: 8, color: "var(--label-3)" }} />
                <input placeholder="Search events, traces, decisions, SOPs, approvals" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 320, paddingLeft: 30 }} aria-label="Search" />
              </div>
              <input placeholder="Workflow ID" value={wf} onChange={(e) => setWf(e.target.value)} style={{ width: 190 }} aria-label="Workflow ID" />
              <Listbox label="Component" value={comp} onChange={setComp} width={260}
                options={[{ value: "", label: "All components" }, ...COMPONENTS.map((c) => ({ value: c, label: c }))]} />
              <span className="small muted"><Swap k={data?.length ?? 0} inline>{data?.length ?? 0}</Swap> events · newest first</span>
            </div>
            <Err e={error} />
            <Swap k={data ? "d" : "l"}>
              {!data ? <PageSkeleton rows={10} /> : (
                <div className="panel tight">
                  <div className="table-wrap" style={{ maxHeight: "calc(100vh - 270px)" }}>
                    <table>
                      <thead><tr><th>Time</th><th>Sim time</th><th>Workflow / trace</th><th>Machine</th><th>Component</th><th>Event</th><th>Decision</th><th>Versions</th><th>Actor</th><th>Status</th><th className="num">ms</th><th>Detail</th></tr></thead>
                      <tbody>{data.map((e) => (
                        <tr key={e.id}>
                          <td className="small tnum">{fmtTs(e.ts).slice(5)}</td><td className="small tnum muted">{fmtTs(e.sim_ts).slice(5)}</td>
                          <td><div className="machine-cell">{e.workflow_id?.startsWith("MW-") ? <ViewLink className="id" to={`/workflows/${e.workflow_id}`}>{e.workflow_id}</ViewLink> : <span className="id">{e.workflow_id}</span>}<span className="id">{e.trace_id}</span></div></td>
                          <td className="id small">{e.machine_id}</td><td className="small">{e.component}</td><td className="small id">{e.event}</td>
                          <td className="small">{e.decision}{e.approval_id && <div className="id muted">{e.approval_id}</div>}</td>
                          <td className="small id muted">{[e.sop_version, e.model_version, e.prompt_version].filter(Boolean).join(" · ")}</td>
                          <td className="small">{e.actor}</td><td><Badge s={e.status} /></td><td className="num">{e.latency_ms ?? ""}</td>
                          <td className="small muted" style={{ maxWidth: 340, wordBreak: "break-word" }}><span className="clamp">{e.error || e.output_summary || e.input_summary}</span></td>
                        </tr>))}</tbody>
                    </table>
                    {!data.length && <Empty icon={ScrollText}>No events match these filters.</Empty>}
                  </div>
                </div>
              )}
            </Swap>
          </>
        ) : (
          <Swap k={ent ? "d" : "l"}>
            {!ent ? <PageSkeleton rows={10} /> : (
              <div className="panel tight">
                <div className="table-wrap" style={{ maxHeight: "calc(100vh - 220px)" }}>
                  <table>
                    <thead><tr><th>Sim time</th><th>Wall time</th><th>Path</th><th>Action</th><th>Payload</th></tr></thead>
                    <tbody>{ent.slice().reverse().map((e: any, i: number) => (
                      <tr key={`${e.at_wall}-${i}`}><td className="small tnum">{fmtTs(e.at_sim)}</td><td className="small tnum muted">{fmtTs(e.at_wall)}</td><td className="id small">{e.path}</td><td className="small">{e.action.replace(/_/g, " ")}</td>
                        <td className="small id muted" style={{ maxWidth: 600, wordBreak: "break-word" }}><span className="clamp">{JSON.stringify(e.payload)}</span></td></tr>))}</tbody>
                  </table>
                  {!ent.length && <Empty icon={Database}>No enterprise writes recorded by the mock APIs.</Empty>}
                </div>
              </div>
            )}
          </Swap>
        )}
      </TabPanel>
    </>
  );
}
