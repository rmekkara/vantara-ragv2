import { useState } from "react";
import { Link } from "react-router-dom";
import { api, fmtTs, useIdentity } from "../api";
import { Segmented } from "./controls";
import { Check, Lock, RefreshCw, Wrench } from "./icons";
import { Swap } from "./motion";
import { useToast } from "./overlays";
import { Badge } from "./ui";

const TRACK = [["PLANNED", "Planned"], ["HANDED_OVER", "Handed over"], ["CLOSED", "Job closed"], ["RETURNED", "Back in production"]] as const;
const ORDER: Record<string, number> = { PLANNED: 0, HANDED_OVER: 1, IN_PROGRESS: 1, CLOSED: 2, RETURNED: 3 };

/** One planned maintenance job. What you can press depends on your role; the server enforces the same rules. */
export function JobCard({ w, onChange }: { w: any; onChange: () => void }) {
  const id = useIdentity();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const job = w.job;
  if (!job) return null;
  const at = ORDER[job.status] ?? 0;
  const mineCrew = id.role === "Technician" && job.assigned_to === `${id.plant} crew ${id.crew ?? "A"}`;
  const working = ["HANDED_OVER", "IN_PROGRESS"].includes(job.status);
  const open = job.steps.filter((s: any) => !s.done).length;

  async function post(key: string, path: string, body: unknown, ok: string, decision = false) {
    setBusy(key);
    try { await api(path, { method: "POST", body }); toast({ tone: "ok", title: ok, ...(decision ? { cue: "success" as const } : {}) }); onChange(); }
    catch (e) { toast({ tone: "bad", title: "Not done", detail: (e as Error).message }); }
    finally { setBusy(null); }
  }

  return (
    <div className="job">
      <div className="job-head">
        <h3><span className="id">{w.cmms_id ?? w.workflow_id}</span> · <span className="id">{w.machine_id}</span></h3>
        <span className="small muted">{w.draft.failure_mode.replace(/_/g, " ").toLowerCase()} · {w.draft.estimated_duration_hours} h · window {fmtTs(w.scheduled)}</span>
        <span style={{ marginLeft: "auto" }}><Badge s={job.assigned_to} t="muted" raw /></span>
      </div>
      <div className="job-track" aria-label={`Job status: ${job.status.replace(/_/g, " ").toLowerCase()}`}>
        {TRACK.map(([k, l], i) => <span key={k} className={i === at ? "on" : i < at ? "past" : ""}>{i < at ? "✓ " : ""}{k === "HANDED_OVER" && job.status === "IN_PROGRESS" ? "In progress" : l}</span>)}
      </div>

      {job.loto_steps?.length > 0 && (
        <details>
          <summary className="small"><Lock size={12} /> Isolation (LOTO) — {job.loto_steps.length} steps, done by the supervisor at handover</summary>
          <ol className="small" style={{ margin: "6px 0 0 18px" }}>{job.loto_steps.map((s: string) => <li key={s}>{s}</li>)}</ol>
        </details>
      )}

      <ul className="job-steps" aria-label="Job steps">
        {job.steps.map((s: any, i: number) => (
          <li key={i} className={`job-step ${s.done ? "done" : ""}`}>
            <input type="checkbox" aria-label={`Step ${i + 1}`} checked={s.done} disabled={!(mineCrew && working) || busy !== null}
              onChange={(e) => post(`s${i}`, `/api/jobs/${w.workflow_id}/steps/${i}`, { done: e.target.checked }, e.target.checked ? `Step ${i + 1} done` : `Step ${i + 1} reopened`)} />
            <span><span className="t">{s.text}</span>{s.done && s.by && <span className="small muted"> — {s.by.split(" (")[0]}</span>}</span>
          </li>
        ))}
      </ul>

      <div className="row" style={{ gap: 8 }}>
        {id.role === "Technician" && (
          <>
            <Link to={`/technician?machine=${w.machine_id}`}><button><Wrench size={14} /> Ask the assistant</button></Link>
            <button className="primary" disabled={!mineCrew || !working || open > 0 || !!busy}
              onClick={() => post("close", `/api/jobs/${w.workflow_id}/close`, { note: "" }, "Job closed — CMMS updated", true)}>
              {busy === "close" ? <RefreshCw size={14} className="spin" /> : <Check size={14} />} Close job
            </button>
            <span className="small muted"><Swap k={`${job.status}${open}`} inline>
              {job.status === "PLANNED" ? "Waiting for the shift supervisor to hand the machine over" : working ? (open ? `${open} step${open === 1 ? "" : "s"} left` : "All steps done") : job.status === "CLOSED" ? "Waiting for machine return" : "Done"}
            </Swap></span>
          </>
        )}
        {id.role === "Shift Supervisor" && (
          <>
            <button className={job.status === "PLANNED" ? "primary" : ""} disabled={job.status !== "PLANNED" || !!busy}
              onClick={() => post("ho", `/api/jobs/${w.workflow_id}/handover`, { note: "Machine stopped and isolated per LOTO" }, "Machine handed over to maintenance", true)}>
              Hand machine over
            </button>
            <button className={job.status === "CLOSED" ? "primary" : ""} disabled={job.status !== "CLOSED" || !!busy}
              onClick={() => post("ret", `/api/jobs/${w.workflow_id}/return`, { note: "" }, "Machine back in production", true)}>
              Return to production
            </button>
          </>
        )}
        {id.role === "Maintenance Manager" && !["CLOSED", "RETURNED"].includes(job.status) && (
          <>
            <span className="small muted">Assigned crew</span>
            <Segmented label="Assign crew" value={job.assigned_to.slice(-1)} options={[["A", "Crew A"], ["B", "Crew B"]]}
              onChange={(c: string) => post("re", `/api/jobs/${w.workflow_id}/reassign`, { crew: c }, `Reassigned to ${w.plant} crew ${c}`)} />
          </>
        )}
        {job.cmms_sync && <span className="small muted" style={{ marginLeft: "auto" }}>{job.cmms_sync}</span>}
      </div>
    </div>
  );
}
