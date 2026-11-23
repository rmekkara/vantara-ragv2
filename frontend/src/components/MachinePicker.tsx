import { useApi } from "../api";
import { Listbox } from "./controls";

/** Searchable machine picker (replaces the native select). */
export default function MachinePicker({ value, onChange, pilotOnly = false }: { value: string; onChange: (v: string) => void; pilotOnly?: boolean }) {
  const { data } = useApi<any>("/api/machines");
  const ms = (data?.machines ?? []).filter((m: any) => !pilotOnly || m.pilot);
  const options = ms.map((m: any) => ({ value: m.machine_id, label: m.machine_id, hint: m.model, tone: m.risk === "HIGH" ? "bad" : m.risk === "MEDIUM" ? "warn" : undefined }));
  return <Listbox label="Machine" value={value} onChange={onChange} options={options} placeholder="Select machine" width={340} />;
}
