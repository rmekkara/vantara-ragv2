import { Boxes, Package, Route } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { inrShort, useApi } from "../api";
import MachinePicker from "../components/MachinePicker";
import { Swap } from "../components/motion";
import { Badge, CardHead, Empty, Err, PageHead, PageSkeleton } from "../components/ui";

export default function Spares() {
  const [machine, setMachine] = useState("P2-IMM-02");
  const { data, error } = useApi<any>(machine ? `/api/spares/${machine}` : null, 15000);
  const plant = data?.machine?.plant;
  return (
    <>
      <PageHead title="Spares & Inventory" sub="Local reserve → inter-plant transfer → supplier and purchase requisition. Stock is never assumed when Inventory is down." />
      <div className="filters"><MachinePicker value={machine} onChange={setMachine} />{data && <span className="small muted">{data.machine.model} · home plant {plant}</span>}</div>
      <Err e={error} />
      <Swap k={data ? `d${machine}` : "l"}>
        {!data ? <PageSkeleton rows={8} /> : (
          <div>
            <div className="panel tight">
              <CardHead title={`Compatible parts · ${data.machine.model}`} icon={Boxes} />
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Part</th><th>Description</th><th>Crit.</th><th className="num">Unit cost</th><th>Failure modes</th><th className="num">P1</th><th className="num">P2</th><th className="num">P3</th><th className="num">Reserved</th><th className="num">Reorder / max</th><th>At {plant}</th></tr></thead>
                  <tbody>{data.parts.map((p: any) => {
                    const st = Object.fromEntries(p.stock.map((s: any) => [s.plant, s]));
                    const local = st[plant];
                    const total = p.stock.reduce((a: number, s: any) => a + s.available, 0);
                    const status = local?.available > 0 ? "In stock" : total > 0 ? "Transfer" : "Zero in all plants";
                    return (
                      <tr key={p.part_number}>
                        <td className="id">{p.part_number}</td><td className="small">{p.description}</td><td>{p.criticality}</td><td className="num">{inrShort(p.unit_cost_inr)}</td>
                        <td className="small muted">{String(p.related_failure_modes).replace(/_/g, " ").toLowerCase()}</td>
                        {["P1", "P2", "P3"].map((pl) => <td key={pl} className="num" style={pl === plant ? { fontWeight: 700 } : { color: "var(--label-2)" }}><Swap k={st[pl]?.available ?? "-"} inline>{st[pl]?.available ?? "–"}</Swap></td>)}
                        <td className="num">{p.stock.reduce((a: number, s: any) => a + s.reserved, 0)}</td>
                        <td className="num muted">{p.reorder_point} / {p.max_stock}</td>
                        <td><Badge s={status} t={status === "In stock" ? "ok" : status === "Transfer" ? "teal" : "bad"} raw /></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            </div>
            {data.workflow_plans.map((w: any) => (
              <div className="panel" key={w.workflow_id}>
                <CardHead title={<>Routing · <Link className="id" to={`/workflows/${w.workflow_id}`}>{w.workflow_id}</Link></>} icon={Route} />
                {w.plan.map((r: any) => <div key={r.part_number} className="check"><span className="id">{r.part_number}</span> <Badge s={r.route} t={r.route === "RESERVE_LOCAL" ? "ok" : r.route === "TRANSFER" ? "teal" : "warn"} /> <span className="small muted">{r.rationale}</span> {r.result && <span className="id small">→ {Object.values(r.result).join(" · ")}</span>}</div>)}
              </div>
            ))}
            {!data.workflow_plans.length && <Empty icon={Package}>No workflow has planned spares for this machine yet.</Empty>}
          </div>
        )}
      </Swap>
    </>
  );
}
