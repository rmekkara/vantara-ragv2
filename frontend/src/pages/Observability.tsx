import { useApi, pct } from "../api";
import { Badge, Empty, Err, Kpi, Stub } from "../components/ui";

export default function Observability() {
  const { data: o, error } = useApi<any>("/api/observability/summary", 6000);
  if (!o) return <Err e={error} />;
  const ev = o.ml.evaluation;
  const wf = o.workflows;
  return (
    <>
      <div className="page-head"><h1>Observability</h1><span className="sub">Workflow, dependency, sensor, ML, RAG, agent/tool, approval and cost health. Metrics are measured, never assumed.</span></div>
      <div className="kpis">
        <Kpi label="Workflows" value={wf.total} note={`${wf.finished} finished`} />
        <Kpi label="Success rate" value={pct(wf.success_rate)} note="ready / monitoring-only of finished" />
        <Kpi label="Failed-safe / escalated" value={wf.failed_safe} tone={wf.failed_safe ? "warn" : ""} />
        <Kpi label="Stuck (>30 min, not waiting on human)" value={wf.stuck.length} tone={wf.stuck.length ? "bad" : "ok"} />
        <Kpi label="Max-step terminations" value={wf.max_step_terminations} />
        <Kpi label="E2E P50 / P95 (s)" value={`${wf.e2e_p50_s ?? "–"} / ${wf.e2e_p95_s ?? "–"}`} note="wall clock incl. human waits" />
        <Kpi label="LLM cost / workflow" value={`₹${o.cost.cost_per_workflow_inr}`} note={o.cost.note} />
      </div>
      <div className="grid g2">
        <div className="panel">
          <div className="phead"><h2>ML evaluation (labelled back-test)</h2><Stub label={o.ml.adapter} /></div>
          {ev ? (
            <>
              <div className={`notice ${ev.early_24h_rate >= 0.7 ? "ok" : "bad"}`}>
                ≥24 h early detection: <b>{ev.detected_24h_early}/{ev.failures} = {pct(ev.early_24h_rate)}</b> vs target ≥ 70% — {ev.early_24h_rate >= 0.7 ? "meets target" : "TARGET NOT MET (reported honestly)"}
              </div>
              <table>
                <tbody>
                  <tr><td>Recall (any HIGH alert ≤72 h before failure)</td><td className="num">{pct(ev.recall_72h)}</td></tr>
                  <tr><td>Slow-wear failures detected ≥24 h early</td><td className="num">{ev.slow_wear_detected_24h}/{ev.slow_wear_failures}</td></tr>
                  <tr><td>False-positive rate (HIGH on random healthy machine-hours)</td><td className="num">{ev.false_positive_rate === null ? "–" : `${(ev.false_positive_rate * 100).toFixed(2)}%`} <span className="small muted">of {ev.healthy_hours.toLocaleString()} h</span></td></tr>
                  <tr><td>Precision (alert episodes followed by failure ≤72 h)</td><td className="num">{pct(ev.precision)}</td></tr>
                  <tr><td>Model version</td><td className="mono small">{ev.model_version}</td></tr>
                  <tr><td>Evaluated</td><td className="small">{ev.generated_at}</td></tr>
                </tbody>
              </table>
              <details style={{ marginTop: 6 }}><summary className="small">Per-failure results</summary>
                <table><thead><tr><th>Failure</th><th>Machine</th><th>Mode</th><th>First HIGH (h before)</th></tr></thead>
                  <tbody>{ev.per_failure.map((f: any) => <tr key={f.failure_id}><td className="mono small">{f.failure_id}</td><td className="mono small">{f.machine_id}</td><td className="small">{f.failure_mode}</td><td className="num">{f.first_high_hours_before ?? "missed"}</td></tr>)}</tbody></table>
              </details>
            </>
          ) : <Empty>No evaluation file. Run <span className="mono">python scripts/eval_ml_baseline.py</span>.</Empty>}
          <div className="small muted" style={{ marginTop: 6 }}>{o.ml.note}</div>
          <h3 style={{ marginTop: 8 }}>Fleet risk distribution (current sim clock)</h3>
          <div className="row">{Object.entries(o.ml.fleet_risk_distribution).map(([k, v]) => <span key={k}><Badge s={k} /> {String(v)}</span>)}</div>
        </div>
        <div className="panel">
          <div className="phead"><h2>RAG / diagnosis</h2><Stub label={o.rag.adapter} /></div>
          <table><tbody>
            <tr><td>Diagnoses run</td><td className="num">{o.rag.diagnoses}</td></tr>
            <tr><td>Work orders citing an eligible current SOP (target 100%)</td><td className="num">{o.rag.wo_sop_checked ? `${o.rag.wo_sop_valid}/${o.rag.wo_sop_checked}` : "–"}</td></tr>
            <tr><td>Diagnoses where an eligible current SOP existed</td><td className="num">{pct(o.rag.eligible_sop_citation_rate)}</td></tr>
            <tr><td>No-result rate</td><td className="num">{pct(o.rag.no_result_rate)}</td></tr>
            <tr><td>Low-confidence diagnoses / escalated</td><td className="num">{o.rag.low_confidence} / {o.rag.low_confidence_escalated}</td></tr>
            <tr><td>Documents indexed</td><td className="num">{o.rag.index.indexed}/{o.rag.index.documents} <span className="small muted">(scanned docs await R3 OCR)</span></td></tr>
            {Object.entries(o.rag.technician).map(([k, v]) => <tr key={k}><td>Technician: {k.replace(/_/g, " ")}</td><td className="num">{String(v)}</td></tr>)}
          </tbody></table>
          <div className="notice info" style={{ marginTop: 8 }}>Not measured yet (need R3's labelled set): {o.rag.not_measured.join(", ")}. {o.rag.note}</div>
        </div>
      </div>
      <div className="grid g2" style={{ marginTop: 12 }}>
        <div className="panel tight">
          <div className="phead"><h2>Dependency / tool calls</h2></div>
          <table>
            <thead><tr><th>Service</th><th className="num">Calls</th><th className="num">Errors</th><th className="num">Err rate</th><th className="num">Retries</th><th className="num">P50</th><th className="num">P95</th><th className="num">P99</th><th>Last</th></tr></thead>
            <tbody>{Object.entries(o.tools).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="num">{v.calls}</td><td className="num">{v.errors}</td><td className="num">{pct(v.error_rate)}</td><td className="num">{v.retries}</td><td className="num">{v.p50_ms}</td><td className="num">{v.p95_ms}</td><td className="num">{v.p99_ms}</td><td><Badge s={v.last_status} /></td></tr>)}</tbody>
          </table>
        </div>
        <div className="panel tight">
          <div className="phead"><h2>Agents / components (trace events)</h2></div>
          <table>
            <thead><tr><th>Component</th><th className="num">Events</th><th className="num">Failed</th><th className="num">Retries</th><th className="num">P50 ms</th><th className="num">P95 ms</th><th className="num">P99 ms</th></tr></thead>
            <tbody>{Object.entries(o.agents).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="num">{v.events}</td><td className="num">{v.failed}</td><td className="num">{v.retries}</td><td className="num">{v.p50_ms ?? "–"}</td><td className="num">{v.p95_ms ?? "–"}</td><td className="num">{v.p99_ms ?? "–"}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
      <div className="grid g3" style={{ marginTop: 12 }}>
        <div className="panel">
          <h2>Workflow states</h2>
          {Object.entries(wf.by_status).map(([k, v]) => <div key={k} className="row small"><Badge s={k} /> {String(v)}</div>)}
          {!Object.keys(wf.by_status).length && <Empty>No workflows.</Empty>}
        </div>
        <div className="panel">
          <h2>Approvals & actions</h2>
          {o.approvals_pending.map((a: any) => <div key={a.gate} className="small">{a.gate}: <b>{a.n}</b> pending (oldest {a.oldest?.slice(0, 16)})</div>)}
          <div className="sep" />
          {o.actions.map((a: any) => <div key={a.action_type + a.status} className="small mono">{a.action_type} <Badge s={a.status} /> ×{a.n} ({a.attempts} attempts)</div>)}
          <div className="sep" />
          {o.queue.map((q: any) => <div key={q.status} className="small">Queue {q.status}: {q.n}</div>)}
        </div>
        <div className="panel">
          <h2>Sensor / data health</h2>
          <table><tbody>
            <tr><td>Machines scanned</td><td className="num">{o.sensor.scanned}</td></tr>
            <tr><td>Stale or frozen feeds</td><td className="num">{o.sensor.stale_or_frozen}</td></tr>
            <tr><td>Duplicate readings</td><td className="num">{o.sensor.duplicates}</td></tr>
            <tr><td>Large gaps</td><td className="num">{o.sensor.gaps}</td></tr>
            <tr><td>Unit conversions (°F→°C)</td><td className="num">{o.sensor.unit_conversions}</td></tr>
            <tr><td>Read errors</td><td className="num">{o.sensor.errors}</td></tr>
          </tbody></table>
          {o.sensor.machines_with_issues.map((m: any) => <div key={m.machine_id} className="small"><span className="mono">{m.machine_id}</span>: {(m.issues || []).join(", ")} {m.error}</div>)}
        </div>
      </div>
    </>
  );
}
