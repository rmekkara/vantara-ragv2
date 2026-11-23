import { SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fmtTs, inrShort, useApi } from "../api";
import { Segmented } from "../components/controls";
import { Swap } from "../components/motion";
import { Badge, Empty, Err, PageHead, PageSkeleton, Stub } from "../components/ui";

export default function Machines() {
  const { data, error } = useApi<any>("/api/machines", 10000);
  const nav = useNavigate();
  const [scope, setScope] = useState<"pilot" | "all">("pilot");
  const [plant, setPlant] = useState("");
  const [cls, setCls] = useState("");
  const [risk, setRisk] = useState("");
  const [issue, setIssue] = useState<"all" | "issues">("all");
  const rows = useMemo(() => (data?.machines ?? []).filter((m: any) =>
    (scope === "all" || m.pilot) && (!plant || m.plant === plant) && (!cls || m.machine_class === cls) &&
    (!risk || m.risk === risk) && (issue === "all" || m.active_workflow || m.risk === "HIGH" || m.data_quality?.issues?.length)), [data, scope, plant, cls, risk, issue]);
  return (
    <>
      <PageHead title="Machines" sub={<>Live from the Historian. Health and risk from the ML adapter at sim {fmtTs(data?.scan?.sim_clock)}. <Stub label="ML stub" /></>} />
      <Err e={error} />
      <div className="filters">
        <Segmented label="Scope" value={scope} onChange={setScope} options={[["pilot", "Pilot · IMM + VMC"], ["all", "All machines"]]} />
        <Segmented label="Plant" value={plant} onChange={setPlant} options={[["", "All plants"], ["P1", "P1"], ["P2", "P2"], ["P3", "P3"]]} />
        <Segmented label="Class" value={cls} onChange={setCls} options={[["", "All"], ["IMM", "IMM"], ["VMC", "VMC"], ["TURN", "TURN"], ["GRIND", "GRIND"]]} />
        <Segmented label="Risk" value={risk} onChange={setRisk} options={[["", "Any risk"], ["HIGH", "High"], ["MEDIUM", "Medium"], ["LOW", "Low"]]} />
        <Segmented label="Issues" value={issue} onChange={setIssue} options={[["all", "All"], ["issues", "Active issue"]]} />
        <span className="small muted"><Swap k={rows.length} inline>{rows.length}</Swap> shown</span>
      </div>
      <Swap k={data ? "d" : "l"}>
        {!data ? <PageSkeleton rows={10} /> : (
          <div className="panel tight">
            <div className="table-wrap" style={{ maxHeight: "calc(100vh - 250px)" }}>
              <table>
                <thead><tr><th>Machine</th><th>Plant</th><th>Class</th><th>Line</th><th>Crit.</th><th className="num">Downtime / h</th><th className="num">Health</th><th>Risk</th><th>Latest reading</th><th>Data quality</th><th>Workflow</th><th>WO</th></tr></thead>
                <tbody>
                  {rows.map((m: any) => (
                    <tr key={m.machine_id} className="clickable" onClick={() => nav(`/machines/${m.machine_id}`)}>
                      <td><div className="machine-cell"><span className="id">{m.machine_id}</span><span>{m.oem.split(" ")[0]} · {m.model}</span></div></td>
                      <td>{m.plant}</td><td>{m.machine_class}</td><td>{m.line}</td><td>{m.criticality}</td>
                      <td className="num">{inrShort(m.downtime_cost_inr_per_hour)}</td>
                      <td className="num"><Swap k={m.health_score ?? "-"} inline>{m.health_score ?? "–"}</Swap></td>
                      <td><Badge s={m.risk} /></td>
                      <td className="small tnum muted">{fmtTs(m.latest_ts)}</td>
                      <td className="small">{m.scan_error ? <span style={{ color: "var(--red)" }}>{m.scan_error}</span>
                        : m.data_quality?.issues?.length ? <Badge s={m.data_quality.issues.join(", ")} t="warn" raw />
                        : <span className="muted">OK{m.data_quality?.source === "edge-gateway-P2" ? " · edge" : ""}</span>}</td>
                      <td>{m.active_workflow ? <Badge s={m.active_workflow.status} /> : ""}</td>
                      <td className="id small">{m.active_work_order ?? ""}</td>
                    </tr>
                  ))}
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
