import { useState } from "react";
import { Link } from "react-router-dom";
import { inr, useApi } from "../api";
import MachinePicker from "../components/MachinePicker";
import { Badge, Empty, Err } from "../components/ui";

export default function Spares() {
  const [machine, setMachine] = useState("P2-IMM-02");
  const { data, error } = useApi<any>(machine ? `/api/spares/${machine}` : null, 15000);
  const plant = data?.machine?.plant;
  return (
    <>
      <div className="page-head">
        <h1>Spares & Inventory</h1>
        <span className="sub">Routing: local reserve → inter-plant transfer → supplier / PR. Stock is never assumed when Inventory is unavailable.</span>
      </div>
      <div className="filters"><label>Machine <MachinePicker value={machine} onChange={setMachine} /></label>{data && <span className="small muted">{data.machine.model} · plant {plant}</span>}</div>
      <Err e={error} />
      {data && (
        <div className="panel tight">
          <div className="phead"><h2>Compatible parts for {data.machine.model}</h2></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Part</th><th>Description</th><th>Crit.</th><th className="num">Unit cost</th><th>Failure modes</th><th className="num">P1 avail</th><th className="num">P2 avail</th><th className="num">P3 avail</th><th className="num">Reserved</th><th className="num">Reorder / max</th><th>Local status</th></tr></thead>
              <tbody>{data.parts.map((p: any) => {
                const st = Object.fromEntries(p.stock.map((s: any) => [s.plant, s]));
                const local = st[plant];
                const total = p.stock.reduce((a: number, s: any) => a + s.available, 0);
                const status = local?.available > 0 ? "IN STOCK" : total > 0 ? "TRANSFER" : "ZERO ALL PLANTS";
                return (
                  <tr key={p.part_number}>
                    <td className="mono">{p.part_number}</td><td className="small">{p.description}</td><td>{p.criticality}</td><td className="num">{inr(p.unit_cost_inr)}</td>
                    <td className="small">{p.related_failure_modes}</td>
                    {["P1", "P2", "P3"].map((pl) => <td key={pl} className="num" style={pl === plant ? { fontWeight: 600 } : {}}>{st[pl]?.available ?? "–"}</td>)}
                    <td className="num">{p.stock.reduce((a: number, s: any) => a + s.reserved, 0)}</td>
                    <td className="num">{p.reorder_point} / {p.max_stock}</td>
                    <td><Badge s={status} t={status === "IN STOCK" ? "ok" : status === "TRANSFER" ? "info" : "bad"} /></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        </div>
      )}
      {data?.workflow_plans?.map((w: any) => (
        <div className="panel" key={w.workflow_id}>
          <h2>Workflow <Link className="mono" to={`/workflows/${w.workflow_id}`}>{w.workflow_id}</Link> parts routing</h2>
          {w.plan.map((r: any) => <div key={r.part_number} className="small"><span className="mono">{r.part_number}</span> <Badge s={r.route} t="info" /> {r.rationale} {r.result && <span className="mono"> → {Object.values(r.result).join(" · ")}</span>}</div>)}
        </div>
      ))}
      {data && !data.workflow_plans.length && <Empty>No workflow has planned spares for this machine yet.</Empty>}
    </>
  );
}
