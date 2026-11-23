import { useApi } from "../api";

export default function MachinePicker({ value, onChange, pilotOnly = false }: { value: string; onChange: (v: string) => void; pilotOnly?: boolean }) {
  const { data } = useApi<any>("/api/machines");
  const ms = (data?.machines ?? []).filter((m: any) => !pilotOnly || m.pilot);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {!value && <option value="">Select machine…</option>}
      {ms.map((m: any) => <option key={m.machine_id} value={m.machine_id}>{m.machine_id} · {m.model}{m.risk === "HIGH" ? " · HIGH" : ""}</option>)}
    </select>
  );
}
