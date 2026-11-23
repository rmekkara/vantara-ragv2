import { useState } from "react";
import { useApi, useIdentity } from "../api";
import ApprovalCard from "../components/ApprovalCard";
import { Empty, Err } from "../components/ui";

export default function Approvals() {
  const id = useIdentity();
  const [status, setStatus] = useState("PENDING");
  const [mine, setMine] = useState(false);
  const { data, error, reload } = useApi<any[]>(`/api/approvals${status ? `?status=${status}` : ""}`, 4000);
  const rows = (data ?? []).filter((a) => !mine || a.required_role === id.role);
  return (
    <>
      <div className="page-head">
        <h1>Approvals</h1>
        <span className="sub">Central inbox. The backend enforces the approver role on every decision.</span>
      </div>
      <div className="filters">
        {["PENDING", "APPROVED", "REJECTED", "ACKNOWLEDGED", ""].map((s) => <button key={s || "all"} className={status === s ? "primary" : ""} onClick={() => setStatus(s)}>{s || "ALL"}</button>)}
        <label><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only gates for my role ({id.role})</label>
      </div>
      <Err e={error} />
      {rows.map((a) => <ApprovalCard key={a.approval_id} a={a} onDone={reload} />)}
      {!rows.length && <Empty>No approvals in this view.</Empty>}
    </>
  );
}
