import { useEffect, useState } from "react";
import { api, inr, useApi, useIdentity } from "../api";
import { Badge, Err, Stub } from "../components/ui";

export default function Settings() {
  const id = useIdentity();
  const { data: h, error: hErr, reload: reloadH } = useApi<any>("/api/integrations/health", 10000);
  const { data: s, reload } = useApi<any>("/api/settings");
  const [vals, setVals] = useState<any>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (s) setVals(s.settings); }, [s]);

  async function save() {
    setErr(null); setMsg(null);
    try { await api("/api/settings", { method: "PUT", body: vals }); setMsg("Settings saved (audited)"); reload(); } catch (e) { setErr((e as Error).message); }
  }
  return (
    <>
      <div className="page-head"><h1>Settings / Integration Health</h1><div className="actions"><button onClick={reloadH}>Re-check</button></div></div>
      <Err e={hErr} />
      <div className="grid g2">
        <div className="panel">
          <h2>Integrations</h2>
          {h && (
            <>
              <div className="small" style={{ marginBottom: 6 }}>Mock API base URL <span className="mono">{h.mock_api_base_url}</span> · auth configured <Badge s={h.auth_configured ? "YES" : "NO"} t={h.auth_configured ? "ok" : "bad"} /> · mock API <Badge s={h.mock_api.status} /> · sim clock <span className="mono">{h.mock_api.sim_clock}</span></div>
              <table>
                <thead><tr><th>Component</th><th>Status</th><th className="num">Latency</th><th>Detail</th></tr></thead>
                <tbody>{h.services.map((x: any) => <tr key={x.name}><td>{x.name} {x.stub && <Stub />}</td><td><Badge s={x.status} /></td><td className="num">{x.latency_ms ? `${x.latency_ms} ms` : ""}</td><td className="small">{x.error || x.detail}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </div>
        <div className="panel">
          <h2>Runtime-configurable assumptions</h2>
          <div className="small muted" style={{ marginBottom: 6 }}>Design assumptions (docs/10) — Admin can change them; every change is audited.</div>
          {s && Object.entries(vals).map(([k, v]: any) => (
            <div key={k} className="row" style={{ marginBottom: 4 }}>
              <label className="small" style={{ width: 210 }} title={s.descriptions[k]}><span className="mono">{k}</span><div className="muted" style={{ fontSize: 10.5 }}>{s.descriptions[k]}</div></label>
              {typeof v === "boolean" ? <input type="checkbox" checked={v} onChange={(e) => setVals({ ...vals, [k]: e.target.checked })} />
                : Array.isArray(v) ? <input value={v.join(",")} onChange={(e) => setVals({ ...vals, [k]: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} />
                : <input type="number" step="any" value={v} onChange={(e) => setVals({ ...vals, [k]: Number(e.target.value) })} style={{ width: 100 }} />}
            </div>
          ))}
          <div className="row" style={{ marginTop: 6 }}><button className="primary" disabled={id.role !== "Admin"} onClick={save}>Save</button>{id.role !== "Admin" && <span className="small muted">Admin role required</span>}</div>
          {msg && <div className="notice ok" style={{ marginTop: 6 }}>{msg}</div>}
          <Err e={err} />
          <div className="sep" />
          <h3>Policy constants (code-enforced, not editable)</h3>
          <div className="small">PR approval limit: <b>{inr(s?.policy_constants.pr_approval_limit_inr)}</b> · SOP validity: <b>{s?.policy_constants.sop_validity_months} months</b> from approval date (vs sim clock)</div>
        </div>
      </div>
      <div className="panel tight" style={{ marginTop: 12 }}>
        <div className="phead"><h2>Guardrail control matrix (R5 to finalise)</h2></div>
        <table>
          <thead><tr><th>Control</th><th>Trigger</th><th>Decision</th><th>Approver</th><th>Failure behaviour</th><th>Audit fields</th><th>Severity</th><th>Test</th></tr></thead>
          <tbody>{s?.control_matrix.map((c: any) => <tr key={c.control}><td><b>{c.control}</b></td><td className="small">{c.trigger}</td><td className="small">{c.decision}</td><td className="small">{c.approver}</td><td className="small">{c.failure_behavior}</td><td className="small mono">{c.audit_fields}</td><td><Badge s={c.severity} t={c.severity === "CRITICAL" ? "bad" : c.severity === "HIGH" ? "warn" : "muted"} /></td><td className="small mono">{c.test}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="panel tight" style={{ marginTop: 12 }}>
        <div className="phead"><h2>Document register (as indexed)</h2><Stub label="STUB index — OCR pending (R3)" /></div>
        <table>
          <thead><tr><th>Doc</th><th>Version</th><th>Status</th><th>Approved</th><th>Models</th><th>Type</th><th>Indexed</th><th className="num">Chunks</th></tr></thead>
          <tbody>{s?.documents.map((d: any) => <tr key={d.doc_id + d.version + d.file}><td className="mono small">{d.doc_id}</td><td className="mono small">{d.version}</td><td><Badge s={d.status} t={d.status === "APPROVED" ? "ok" : d.status.startsWith("DRAFT") ? "bad" : "muted"} /></td><td className="small">{d.approval_date}</td><td className="small">{d.applicable_models}</td><td className="small">{d.doc_type}</td><td>{d.indexed ? "yes" : <span style={{ color: "var(--warn)" }}>scanned — not indexed</span>}</td><td className="num">{d.chunks}</td></tr>)}</tbody>
        </table>
      </div>
    </>
  );
}
