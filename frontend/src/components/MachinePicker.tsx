import { useEffect, useState } from "react";
import { useApi, useIdentity } from "../api";
import { Listbox } from "./controls";

/** Searchable machine picker (replaces the native select). */
export default function MachinePicker({ value, onChange, pilotOnly = false }: { value: string; onChange: (v: string) => void; pilotOnly?: boolean }) {
  const { data } = useApi<any>("/api/machines");
  const ms = (data?.machines ?? []).filter((m: any) => !pilotOnly || m.pilot);
  const options = ms.map((m: any) => ({ value: m.machine_id, label: m.machine_id, hint: m.model, tone: m.risk === "HIGH" ? "bad" : m.risk === "MEDIUM" ? "warn" : undefined }));
  return <Listbox label="Machine" value={value} onChange={onChange} options={options} placeholder="Select machine" width={340} />;
}

/** The selected machine for a page, always one the signed-in role may open: the requested one if it is in
    scope, else the crew's open job (technicians, managers), else the riskiest machine the user can see.
    Plant-scoped roles therefore never land on another plant's machine. */
export function useScopedMachine(requested?: string | null, preferred?: string | null) {
  const { role } = useIdentity();
  const [machine, setMachine] = useState(requested || "");
  const { data: ms } = useApi<any>("/api/machines");
  const { data: wos } = useApi<any>(role === "Technician" || role === "Maintenance Manager" || role === "Shift Supervisor" ? "/api/work-orders" : null);
  useEffect(() => {
    const list: any[] = ms?.machines ?? [];
    if (!list.length || list.some((m) => m.machine_id === machine)) return;
    const inScope = (id?: string | null) => !!id && list.some((m) => m.machine_id === id);
    const job = (wos?.work_orders ?? []).find((w: any) => w.job && !["CLOSED", "RETURNED"].includes(w.job.status));
    const rank: Record<string, number> = { HIGH: 0, MEDIUM: 1 };
    const riskiest = [...list].sort((a, b) => (rank[a.risk] ?? 2) - (rank[b.risk] ?? 2))[0].machine_id;
    setMachine(inScope(preferred) ? preferred! : inScope(job?.machine_id) ? job.machine_id : riskiest);
  }, [ms, wos, machine, preferred]);
  return [machine, setMachine] as const;
}
