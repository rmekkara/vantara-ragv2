import { SearchX } from "../components/icons";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fmtTs, inrShort, useApi } from "../api";
import { Segmented } from "../components/controls";
import { Swap } from "../components/motion";
import { MACHINE_GLYPH } from "../components/icons";
import { Sparkline } from "../components/viz";
import { Badge, Empty, Err, PageHead, PageSkeleton, Stub } from "../components/ui";

/** One status per row: the most important thing about the machine right now. */
function statusOf(m: any) {
  if (m.scan_error) return <Badge s="No data" t="bad" raw />;
  if (m.data_quality?.issues?.some((x: string) => ["STALE_FEED", "FROZEN_SENSOR", "DUPLICATE_READINGS"].includes(x))) return <Badge s="Sensor feed suspect" t="warn" raw />;
  if (m.active_workflow) return <Badge s={m.active_workflow.status} />;
  if (m.risk === "HIGH") return <Badge s={`High risk · ${m.predicted_failure_window ?? ""}`} t="bad" raw />;
  if (m.risk === "MEDIUM") return <Badge s="Watch" t="warn" raw />;
  return <span className="small muted">Normal</span>;
}

export default function Machines() {
  const { data, error } = useApi<any>("/api/machines", 10000);
  const nav = useNavigate();
  const [scope, setScope] = useState<"pilot" | "all">("pilot");
  const [plant, setPlant] = useState("");
  const [cls, setCls] = useState("");
  const [risk, setRisk] = useState("");
  const [issue, setIssue] = useState<"all" | "issues">("all");
  const [crit, setCrit] = useState("");
  const [model, setModel] = useState("");
  const models: string[] = useMemo(() => Array.from(new Set<string>((data?.machines ?? []).map((m: any) => m.model))).sort(), [data]);
  const rows = useMemo(() => (data?.machines ?? []).filter((m: any) =>
    (scope === "all" || m.pilot) && (!plant || m.plant === plant) && (!cls || m.machine_class === cls) &&
    (!risk || m.risk === risk) && (!crit || m.criticality === crit) && (!model || m.model === model) && (issue === "all" || m.active_workflow || m.risk === "HIGH" || m.data_quality?.issues?.length)), [data, scope, plant, cls, risk, issue, crit, model]);
  return (
    <>
      <PageHead title="Machines" sub={<>Live from the Historian · health from the ML adapter at {fmtTs(data?.scan?.sim_clock)} <Stub label="baseline model (stub)" /></>} />
      <Err e={error} />
      <div className="filters">
        <Segmented label="Scope" value={scope} onChange={setScope} options={[["pilot", "Pilot · IMM + VMC"], ["all", "All machines"]]} />
        <Segmented label="Plant" value={plant} onChange={setPlant} options={[["", "All plants"], ["P1", "P1"], ["P2", "P2"], ["P3", "P3"]]} />
        <Segmented label="Class" value={cls} onChange={setCls} options={[["", "All"], ["IMM", "IMM"], ["VMC", "VMC"], ["TURN", "TURN"], ["GRIND", "GRIND"]]} />
        <Segmented label="Risk" value={risk} onChange={setRisk} options={[["", "Any risk"], ["HIGH", "High"], ["MEDIUM", "Medium"], ["LOW", "Low"]]} />
        <Segmented label="Criticality" value={crit} onChange={setCrit} options={[["", "Any criticality"], ["A", "A"], ["B", "B"], ["C", "C"]]} />
        <label className="small muted row" style={{ gap: 6 }}>Model
          <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">All models</option>
            {models.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <Segmented label="Issues" value={issue} onChange={setIssue} options={[["all", "All"], ["issues", "Active issue"]]} />
        <span className="small muted"><Swap k={rows.length} inline>{rows.length}</Swap> shown</span>
      </div>
      <Swap k={data ? "d" : "l"}>
        {!data ? <PageSkeleton rows={10} /> : (
          <div className="panel tight">
            <div className="table-wrap" style={{ maxHeight: "calc(100vh - 250px)" }}>
              <table>
                <thead><tr><th>Machine</th><th>Line</th><th>Crit.</th><th className="num">Downtime / h</th><th className="num">Health</th><th>Vibration · 48 h</th><th>Temperature · 48 h</th><th>Status</th><th>Last reading</th></tr></thead>
                <tbody>
                  {rows.map((m: any) => {
                    const G = MACHINE_GLYPH[m.machine_class];
                    const alert = m.risk === "HIGH" ? "bad" : m.risk === "MEDIUM" ? "warn" : undefined;
                    return (
                      <tr key={m.machine_id} className="clickable" onClick={() => nav(`/machines/${m.machine_id}`)}>
                        <td><div className="row" style={{ flexWrap: "nowrap", gap: 10 }}>{G && <G size={20} color="var(--label-2)" />}
                          <div className="machine-cell"><span className="id">{m.machine_id}</span><span>{m.model}</span></div></div></td>
                        <td className="small">{m.plant} · {m.line}</td><td>{m.criticality}</td>
                        <td className="num">{inrShort(m.downtime_cost_inr_per_hour)}</td>
                        <td className="num"><Swap k={m.health_score ?? "-"} inline>{m.health_score ?? "–"}</Swap></td>
                        <td><Sparkline values={m.spark?.vibration_rms} alert={alert} label={`${m.machine_id} vibration`} /></td>
                        <td><Sparkline values={m.spark?.temperature} alert={alert} label={`${m.machine_id} temperature`} /></td>
                        <td>{statusOf(m)}</td>
                        <td className="small tnum muted">{fmtTs(m.latest_ts).slice(5)}{m.data_quality?.source === "edge-gateway-P2" ? " · edge" : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!rows.length && <Empty icon={SearchX}>No machines match these filters.</Empty>}
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
