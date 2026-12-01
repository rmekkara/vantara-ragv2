import { FileText, Lock, Network, RefreshCw, Shield, SlidersHorizontal } from "../components/icons";
import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { api, inr, useApi, useIdentity } from "../api";
import { PLANT_SCOPED, ROLES, ROLE_INFO } from "../roles";
import { Swap } from "../components/motion";
import { useToast } from "../components/overlays";
import { Badge, CardHead, Err, PageHead, PageSkeleton, Stub } from "../components/ui";

export default function Settings() {
  const id = useIdentity();
  const toast = useToast();
  const { data: h, error: hErr, reload: reloadH } = useApi<any>("/api/integrations/health", 10000);
  const { data: s, reload } = useApi<any>("/api/settings");
  const [vals, setVals] = useState<any>({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (s) setVals(s.settings); }, [s]);
  const dirty = s && JSON.stringify(vals) !== JSON.stringify(s.settings);
  const canEdit = id.role === "Product Owner";
  const editable = Object.entries(vals).filter(([k]) => k !== "sop_withdrawn");

  async function save() {
    setSaving(true);
    const changed = Object.fromEntries(Object.entries(vals).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(s.settings[k])));
    try { await api("/api/settings", { method: "PUT", body: changed }); toast({ tone: "ok", title: "Settings saved", detail: "The change is recorded in the audit trail." }); reload(); }
    catch (e) { toast({ tone: "bad", title: "Could not save settings", detail: (e as Error).message }); }
    finally { setSaving(false); }
  }
  return (
    <>
      <PageHead title="Settings" sub="Integration health, runtime assumptions, guardrails and the document register."
        actions={<><Link to="/knowledge"><button>Knowledge & RAG</button></Link><button onClick={() => { reloadH(); toast({ tone: "info", title: "Re-checking integrations" }); }}><RefreshCw size={14} /> Re-check</button></>} />
      <Err e={hErr} />
      <Swap k={h && s ? "d" : "l"}>
        {!(h && s) ? <PageSkeleton rows={8} /> : (
          <div>
            <div className="grid g2">
              <div className="panel tight">
                <CardHead title="Integrations" icon={Network} />
                <div className="small muted" style={{ padding: "0 20px 10px" }}>
                  <span className="id">{h.mock_api_base_url}</span> · auth <Badge s={h.auth_configured ? "Configured" : "Missing"} t={h.auth_configured ? "ok" : "bad"} raw /> · sim clock <span className="tnum">{h.mock_api.sim_clock?.slice(0, 16).replace("T", " ")}</span>
                </div>
                <table>
                  <thead><tr><th>Component</th><th>Status</th><th className="num">Latency</th><th>Detail</th></tr></thead>
                  <tbody>{h.services.map((x: any) => <tr key={x.name}><td>{x.name} {x.stub && <Stub />}</td><td><Badge s={x.status} /></td><td className="num">{x.latency_ms ? `${x.latency_ms} ms` : ""}</td><td className="small muted">{x.error || x.detail}</td></tr>)}</tbody>
                </table>
              </div>
              <div className="panel">
                <CardHead title="Runtime assumptions" icon={SlidersHorizontal} trailing={<span className="small muted">Product Owner · every change audited</span>} />
                {editable.map(([k, v]: any) => (
                  <div key={k} className="row" style={{ justifyContent: "space-between", padding: "7px 0", borderBottom: "0.5px solid var(--separator)", flexWrap: "nowrap" }}>
                    <label style={{ minWidth: 0 }} htmlFor={`set-${k}`}><div style={{ fontWeight: 500 }}>{k.replace(/_/g, " ")}</div><div className="small muted">{s.descriptions[k]}</div></label>
                    {typeof v === "boolean" ? <input id={`set-${k}`} type="checkbox" checked={v} disabled={!canEdit} onChange={(e) => setVals({ ...vals, [k]: e.target.checked })} />
                      : Array.isArray(v) ? <input id={`set-${k}`} style={{ width: 150 }} disabled={!canEdit} value={v.join(",")} onChange={(e) => setVals({ ...vals, [k]: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} />
                      : <input id={`set-${k}`} type="number" step="any" style={{ width: 100, textAlign: "right" }} disabled={!canEdit} value={v} onChange={(e) => setVals({ ...vals, [k]: e.target.value === "" ? "" : Number(e.target.value) })} />}
                  </div>
                ))}
                <div className="row" style={{ marginTop: 12 }}>
                  <button className="primary" disabled={!canEdit || !dirty || saving} onClick={save}>{saving ? <RefreshCw size={14} className="spin" /> : null} Save changes</button>
                  {!canEdit && <span className="small muted row"><Lock size={13} /> Thresholds are tuned by the Product Owner</span>}
                </div>
                <div className="sep" />
                <h3>Policy constants — enforced in code, not editable</h3>
                <div className="small">PR approval limit <b>{inr(s.policy_constants.pr_approval_limit_inr)}</b> · SOP validity <b>{s.policy_constants.sop_validity_months} months</b> from approval date, against the simulation clock</div>
              </div>
            </div>
            <div className="panel tight" style={{ marginTop: 16 }}>
              <CardHead title="Guardrail control matrix" icon={Shield} trailing={<span className="small muted">R5 to finalise</span>} />
              <table>
                <thead><tr><th>Control</th><th>Trigger</th><th>Decision</th><th>Approver</th><th>On failure</th><th>Severity</th><th>Test</th></tr></thead>
                <tbody>{s.control_matrix.map((c: any) => <tr key={c.control}><td><b style={{ fontWeight: 600 }}>{c.control}</b></td><td className="small">{c.trigger}</td><td className="small">{c.decision}</td><td className="small">{c.approver}</td><td className="small muted">{c.failure_behavior}</td><td><Badge s={c.severity} t={c.severity === "CRITICAL" ? "bad" : c.severity === "HIGH" ? "warn" : "muted"} /></td><td className="small id muted">{c.test}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="panel tight" style={{ marginTop: 16 }}>
              <CardHead title="Roles and access" icon={Lock} trailing={<span className="small muted">Demo sign-in · production users come from the plant identity provider</span>} />
              <table>
                <thead><tr><th>Role</th><th>Scope</th><th>Pages</th><th>Can't</th></tr></thead>
                <tbody>{ROLES.map((r) => <tr key={r}><td><b style={{ fontWeight: 600 }}>{r}</b></td><td className="small">{PLANT_SCOPED.includes(r) ? "Own plant" : "All plants"}</td>
                  <td className="small">{(s.views?.[r] ?? []).join(", ")}</td><td className="small muted">{ROLE_INFO[r].cant}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="panel tight" style={{ marginTop: 16 }}>
              <CardHead title="Document register" icon={FileText} trailing={<Stub label="Stub index · OCR pending (R3)" />} />
              <table>
                <thead><tr><th>Document</th><th>Version</th><th>Status</th><th>Approved</th><th>Models</th><th>Type</th><th>Indexed</th><th className="num">Chunks</th></tr></thead>
                <tbody>{s.documents.map((d: any) => <tr key={d.doc_id + d.version + d.file}><td className="id small">{d.doc_id}</td><td className="id small">{d.version}</td><td><Badge s={d.status} t={d.status === "APPROVED" ? "ok" : d.status.startsWith("DRAFT") ? "bad" : "muted"} /></td><td className="small tnum">{d.approval_date}</td><td className="small">{d.applicable_models}</td><td className="small">{d.doc_type.replace(/_/g, " ").toLowerCase()}</td><td>{d.indexed ? <Badge s="Indexed" t="ok" raw /> : <Badge s="Scanned · not indexed" t="warn" raw />}</td><td className="num">{d.chunks}</td></tr>)}</tbody>
              </table>
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
