import { Play, Workflow } from "../components/icons";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, fmtTs, useApi, useIdentity } from "../api";
import { Segmented } from "../components/controls";
import MachinePicker from "../components/MachinePicker";
import { Swap } from "../components/motion";
import { useToast } from "../components/overlays";
import { Badge, CardHead, Empty, Err, PageHead, PageSkeleton } from "../components/ui";

const TERMINAL = ["READY_FOR_MAINTENANCE", "COMPLETED", "FAILED_SAFE", "SAFETY_BLOCKED", "ESCALATED", "REJECTED", "MONITORING_ONLY", "CANCELLED"];
const DEMO_SCENARIOS = [
  { id: "vibration", title: "Unexpected vibration", symptom: "Demo scenario: operator reports increased vibration during normal production." },
  { id: "temperature", title: "Rising temperature", symptom: "Demo scenario: operator reports an unexpected rise in operating temperature." },
  { id: "noise", title: "Abnormal noise", symptom: "Demo scenario: operator reports a new unusual noise during production." },
];

function elapsed(a: string, b?: string) {
  const ms = (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime();
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} m`;
}

export default function Workflows() {
  const { role } = useIdentity();
  const toast = useToast();
  const { data, error } = useApi<any[]>("/api/workflows", 4000);
  const nav = useNavigate();
  const [show, setShow] = useState<"active" | "finished" | "all">("active");
  const [machineId, setMachineId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const rows = useMemo(() => (data ?? []).filter((w) => show === "all" || (show === "active" ? !TERMINAL.includes(w.status) : TERMINAL.includes(w.status))), [data, show]);

  async function startScenario(scenario: typeof DEMO_SCENARIOS[number]) {
    if (!machineId || busy) return;
    setBusy(scenario.id);
    try {
      const result = await api<any>("/api/workflows", {
        method: "POST",
        body: {
          machine_id: machineId,
          source: "operator",
          symptom: scenario.symptom,
          note: "Illustrative operator-reported input; no sensor data is fabricated.",
        },
      });
      toast({ tone: "ok", title: "Demo workflow started", detail: `${scenario.title} · ${result.workflow_id} · ${machineId}`, cue: "success" });
    } catch (e) {
      toast({ tone: "bad", title: "Could not start scenario", detail: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHead title="Workflows" sub="One orchestrated workflow per predictive-maintenance event."
        actions={<Segmented label="Show" value={show} onChange={setShow} options={[["active", "Active"], ["finished", "Finished"], ["all", "All"]]} />} />
      <Err e={error} />
      {role === "Maintenance Manager" && (
        <section className="panel" style={{ marginBottom: 16 }}>
          <CardHead title="Demo workflow scenarios" icon={Play} />
          <p className="small muted">Choose a machine and start an illustrative operator report. These use the normal guarded workflow endpoint; downstream safety checks and human approvals still apply.</p>
          <div className="filters" style={{ marginBottom: 12 }}>
            <MachinePicker value={machineId} onChange={setMachineId} />
          </div>
          <div className="grid g3">
            {DEMO_SCENARIOS.map((scenario) => (
              <div className="panel tight" key={scenario.id}>
                <h3>{scenario.title}</h3>
                <p className="small muted">{scenario.symptom.replace("Demo scenario: ", "")}</p>
                <button className="primary" disabled={!machineId || !!busy} onClick={() => void startScenario(scenario)}>
                  <Play size={14} /> {busy === scenario.id ? "Starting…" : "Start scenario"}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
      <Swap k={data ? `d${show}` : "l"}>
        {!data ? <PageSkeleton /> : (
          <div className="panel tight">
            <div className="table-wrap">
              <table>
                <thead><tr><th>Workflow</th><th>Machine</th><th>Trigger</th><th>Risk</th><th>Status</th><th>Waiting on</th><th className="num">Approvals</th><th>Created (sim)</th><th>Elapsed</th></tr></thead>
                <tbody>
                  {rows.map((w) => (
                    <tr key={w.workflow_id} className="clickable" onClick={() => nav(`/workflows/${w.workflow_id}`)}>
                      <td><div className="machine-cell"><span className="id">{w.workflow_id}</span><span className="id">{w.trace_id}</span></div></td>
                      <td className="id">{w.machine_id}</td>
                      <td className="small">{w.trigger_source === "operator" ? "Operator report" : "Historian"}</td>
                      <td><Badge s={w.risk} /></td>
                      <td><Badge s={w.status} /></td>
                      <td className="small muted" style={{ maxWidth: 380 }}><span className="clamp">{w.waiting_reason}</span></td>
                      <td className="num">{w.pending_approvals ? <span className="badge b-warn">{w.pending_approvals}</span> : ""}</td>
                      <td className="small tnum">{fmtTs(w.sim_created_at)}</td>
                      <td className="small tnum muted">{elapsed(w.created_at, TERMINAL.includes(w.status) ? w.updated_at : undefined)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length && (
                <Empty icon={Workflow}>
                  No {show === "all" ? "" : `${show} `}workflows.{" "}
                  {role === "Maintenance Manager"
                    ? "Start one from Overview, a machine page, or the demo scenarios above."
                    : "Ask a Maintenance Manager to start one from Overview, a machine page, or the demo scenarios."}
                </Empty>
              )}
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
