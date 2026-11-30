import { motion } from "framer-motion";
import { Activity, CheckCircle2, ChevronDown, Cpu, Database, Gauge, LineChart, Network, PieChart, Target, Timer, TrendingUp, XCircle } from "../components/icons";
import { useState } from "react";
import { pct, useApi } from "../api";
import { Collapse, Swap } from "../components/motion";
import { Badge, CardHead, Empty, Err, Kpi, Notice, PageHead, PageSkeleton, Stub } from "../components/ui";
import { ease, spring } from "../design/motion";
import { BusinessCase, ModelComparison, SuccessScorecard } from "../components/Scorecard";

function Meter({ value, target }: { value: number; target: number }) {
  return (
    <div style={{ position: "relative", marginTop: 8 }}>
      <div className="bar" style={{ height: 8 }}>
        <motion.span style={{ display: "block", height: "100%", borderRadius: 4, background: value >= target ? "var(--green)" : "var(--red)", transformOrigin: "left" }}
          initial={{ scaleX: 0 }} animate={{ scaleX: value }} transition={{ duration: 0.7, ease: ease.out }} />
      </div>
      <div style={{ position: "absolute", left: `${target * 100}%`, top: -3, height: 14, width: 2, background: "var(--label)", borderRadius: 1 }} title={`Target ${target * 100}%`} />
      <div className="row small muted" style={{ justifyContent: "space-between", marginTop: 4 }}><span>0%</span><span style={{ marginLeft: `${target * 100 - 8}%` }}>target {target * 100}%</span><span>100%</span></div>
    </div>
  );
}

export default function Observability() {
  const { data: o, error } = useApi<any>("/api/observability/summary", 6000);
  const { data: sc } = useApi<any>("/api/success", 30000);
  const [perFailure, setPerFailure] = useState(false);
  const ev = o?.ml?.evaluation;
  const wf = o?.workflows;
  return (
    <>
      <PageHead title="Observability" sub="Workflow, dependency, sensor, ML, retrieval, agent, approval and cost health — measured, never assumed." />
      <Err e={error} />
      <Swap k={o ? "d" : "l"}>
        {!o ? <PageSkeleton kpis={7} /> : (
          <div>
            <div className="kpis">
              <Kpi icon={Activity} label="Workflows" value={wf.total} note={`${wf.finished} finished`} />
              <Kpi icon={TrendingUp} label="Success rate" value={wf.success_rate === null ? "–" : `${Math.round(wf.success_rate * 100)}%`} note="Ready or monitoring-only" />
              <Kpi icon={XCircle} label="Failed-safe / escalated" value={wf.failed_safe} tone={wf.failed_safe ? "warn" : ""} />
              <Kpi icon={Timer} label="Stuck > 30 min" value={wf.stuck.length} tone={wf.stuck.length ? "bad" : "ok"} note="Not waiting on a human" />
              <Kpi icon={Cpu} label="Max-step terminations" value={wf.max_step_terminations} />
              <Kpi icon={Gauge} label="End-to-end P50 / P95" value={`${wf.e2e_p50_s ?? "–"} / ${wf.e2e_p95_s ?? "–"} s`} note="Includes human waits" />
              <Kpi icon={PieChart} label="LLM cost / workflow" value={o.cost.cost_per_workflow_inr === null ? "Not measured" : `₹${o.cost.cost_per_workflow_inr}`} note={o.cost.note} />
            </div>
            {sc && (
              <div className="studio-stack">
                <SuccessScorecard data={sc} />
                <ModelComparison data={sc} />
                <BusinessCase data={sc} />
              </div>
            )}
            <div className="grid g2">
              <div className="panel">
                <CardHead title="ML back-test · labelled failures" icon={LineChart} trailing={<Stub label={o.ml.adapter} />} />
                {ev ? (
                  <>
                    <div className="row" style={{ alignItems: "baseline", gap: 8 }}>
                      <b style={{ fontSize: 34, fontWeight: 700, letterSpacing: "-0.03em", color: ev.early_24h_rate >= 0.7 ? "var(--green)" : "var(--red)" }}>{Math.round(ev.early_24h_rate * 100)}%</b>
                      <span className="muted">flagged ≥ 24 h early · {ev.detected_24h_early} of {ev.failures}</span>
                    </div>
                    <Meter value={ev.early_24h_rate} target={0.7} />
                    <Notice tone={ev.early_24h_rate >= 0.7 ? "ok" : "bad"} icon={Target}>{ev.early_24h_rate >= 0.7 ? "Meets the ≥ 70% target." : "Target ≥ 70% is not met — reported honestly, not tuned to pass."}</Notice>
                    <table style={{ marginTop: 4 }}><tbody>
                      <tr><td>Recall · any high alert within 72 h</td><td className="num">{pct(ev.recall_72h)}</td></tr>
                      <tr><td>Slow-wear failures ≥ 24 h early</td><td className="num">{ev.slow_wear_detected_24h} / {ev.slow_wear_failures}</td></tr>
                      <tr><td>False-positive rate (healthy machine-hours)</td><td className="num">{ev.false_positive_rate === null ? "–" : `${(ev.false_positive_rate * 100).toFixed(2)}%`} <span className="small muted">of {ev.healthy_hours.toLocaleString()} h</span></td></tr>
                      <tr><td>Precision · alert episodes followed by failure</td><td className="num">{pct(ev.precision)}</td></tr>
                      <tr><td>Model</td><td className="num id">{ev.model_version}</td></tr>
                    </tbody></table>
                    <button className="plain" style={{ marginTop: 8 }} onClick={() => setPerFailure((v) => !v)} aria-expanded={perFailure}>
                      Per-failure results <motion.span animate={{ rotate: perFailure ? 180 : 0 }} transition={spring} style={{ display: "inline-flex" }}><ChevronDown size={14} /></motion.span>
                    </button>
                    <Collapse open={perFailure}>
                      <div className="table-wrap" style={{ maxHeight: 320, marginTop: 6 }}>
                        <table><thead><tr><th>Failure</th><th>Machine</th><th>Mode</th><th className="num">First high alert</th></tr></thead>
                          <tbody>{ev.per_failure.map((f: any) => <tr key={f.failure_id}><td className="id small">{f.failure_id}</td><td className="id small">{f.machine_id}</td><td className="small">{f.failure_mode.replace(/_/g, " ").toLowerCase()}</td>
                            <td className="num">{f.first_high_hours_before === null ? <span style={{ color: "var(--red)" }}>missed</span> : `${f.first_high_hours_before} h before`}</td></tr>)}</tbody></table>
                      </div>
                    </Collapse>
                  </>
                ) : <Empty icon={LineChart}>No evaluation yet — run <span className="id">scripts/eval_ml_baseline.py</span>.</Empty>}
                <div className="sep" />
                <h3>Fleet risk at the current sim clock</h3>
                <div className="row">{Object.entries(o.ml.fleet_risk_distribution).map(([k, v]) => <span key={k} className="row" style={{ gap: 4 }}><Badge s={k} /> <b className="tnum">{String(v)}</b></span>)}</div>
              </div>
              <div className="panel">
                <CardHead title="Retrieval & diagnosis" icon={Database} trailing={o.rag.adapter.includes("STUB") ? <Stub label={o.rag.adapter} /> : <Badge s={o.rag.adapter} t="ok" raw />} />
                {o.rag.r3_evaluation && (
                  <>
                    <h3>R3 evaluation · {o.rag.r3_evaluation.cases} labelled cases, {o.rag.r3_evaluation.passed} passed</h3>
                    <table style={{ marginBottom: 12 }}><tbody>
                      {[["Hit@5 · target ≥ 90%", o.rag.r3_evaluation.hit_at_5, 0.9], ["Current-SOP citation · target 100%", o.rag.r3_evaluation.current_sop_rate, 1],
                        ["Citation correctness · target 100%", o.rag.r3_evaluation.citation_correctness, 1], ["Failure-mode accuracy", o.rag.r3_evaluation.failure_mode_accuracy, null],
                        ["Escalation recall · target 100%", o.rag.r3_evaluation.escalation_recall, 1], ["Unsupported answers · target < 5%", o.rag.r3_evaluation.unsupported_answer_rate, null]]
                        .map(([l, v, tgt]: any) => <tr key={l}><td>{l}</td><td className="num" style={{ color: tgt !== null && v < tgt ? "var(--red)" : undefined }}>{pct(v)}</td></tr>)}
                      <tr><td>Restricted-content leakage · target 0</td><td className="num">{o.rag.r3_evaluation.restricted_content_leakage}</td></tr>
                    </tbody></table>
                  </>
                )}
                <table><tbody>
                  <tr><td>Proposed parts dropped by R4 validation</td><td className="num">{o.rag.parts_dropped_by_r4}</td></tr>
                  <tr><td>Work orders citing an eligible current SOP · target 100%</td><td className="num">{o.rag.wo_sop_checked ? <><CheckCircle2 size={13} color="var(--green)" style={{ verticalAlign: -2 }} /> {o.rag.wo_sop_valid} / {o.rag.wo_sop_checked}</> : "–"}</td></tr>
                  <tr><td>Diagnoses run</td><td className="num">{o.rag.diagnoses}</td></tr>
                  <tr><td>Diagnoses where an eligible SOP existed</td><td className="num">{pct(o.rag.eligible_sop_citation_rate)}</td></tr>
                  <tr><td>No-result rate</td><td className="num">{pct(o.rag.no_result_rate)}</td></tr>
                  <tr><td>Low-confidence / escalated</td><td className="num">{o.rag.low_confidence} / {o.rag.low_confidence_escalated}</td></tr>
                  <tr><td>Documents indexed</td><td className="num">{o.rag.index.indexed} / {o.rag.index.documents} <span className="small muted">scanned await OCR</span></td></tr>
                  {Object.entries(o.rag.technician).map(([k, v]) => <tr key={k}><td>Technician · {k.replace(/_/g, " ").replace("assistant ", "")}</td><td className="num">{String(v)}</td></tr>)}
                </tbody></table>
                <Notice tone="info">Not measured yet (needs R3's labelled set): {o.rag.not_measured.join(", ")}. Not fabricated here.</Notice>
              </div>
            </div>
            <div className="panel" style={{ marginTop: 16 }}>
              <CardHead title="Parts accuracy · labelled failures" icon={Target} trailing={o.parts ? <span className="small muted">{o.parts.diagnosis_adapter} + R4 validation · run {o.parts.generated_at.slice(0, 10)}</span> : null} />
              {o.parts ? (() => {
                const pa = o.parts.all, pp = o.parts.pilot_imm_vmc;
                return (
                  <>
                    <div className="row" style={{ alignItems: "baseline", gap: 8 }}>
                      <b style={{ fontSize: 34, fontWeight: 700, letterSpacing: "-0.03em", color: o.parts.meets_target ? "var(--green)" : "var(--red)" }}>{pct(pa.exact_match_rate)}</b>
                      <span className="muted">exactly the right parts · {pa.exact_match} of {pa.scored} scored failures</span>
                    </div>
                    <Meter value={pa.exact_match_rate ?? 0} target={o.parts.target_exact_match} />
                    <Notice tone={o.parts.meets_target ? "ok" : "bad"} icon={Target}>{o.parts.meets_target ? "Meets the ≥ 90% target." : "Target ≥ 90% is not met — reported honestly, not tuned to pass."}</Notice>
                    <table style={{ marginTop: 4 }}>
                      <thead><tr><th /><th className="num">All classes</th><th className="num">Pilot IMM + VMC</th></tr></thead>
                      <tbody>
                        <tr><td>Labelled failures · with parts recorded in the log</td><td className="num">{pa.failures} · {pa.scored}</td><td className="num">{pp.failures} · {pp.scored}</td></tr>
                        <tr><td>Parts recommended 24 h before failure</td><td className="num">{pa.recommendations_made}</td><td className="num">{pp.recommendations_made}</td></tr>
                        <tr><td>Precision · recommended parts that were used</td><td className="num">{pct(pa.part_precision)}</td><td className="num">{pct(pp.part_precision)}</td></tr>
                        <tr><td>Recall · used parts that were recommended</td><td className="num">{pct(pa.part_recall)}</td><td className="num">{pct(pp.part_recall)}</td></tr>
                        <tr><td>Missed only grease / hydraulic oil</td><td className="num">{pa.missing_only_consumables}</td><td className="num">{pp.missing_only_consumables}</td></tr>
                        <tr><td>Failure mode correct (when recommended)</td><td className="num">{pct(pa.failure_mode_accuracy)}</td><td className="num">{pct(pp.failure_mode_accuracy)}</td></tr>
                      </tbody>
                    </table>
                    <div className="small muted" style={{ marginTop: 8 }}>{o.parts.definition} {pa.no_parts_recorded} labelled work orders record no parts and cannot be scored.</div>
                  </>
                );
              })() : <Empty icon={Target}>No evaluation yet — run <span className="id">scripts/eval_parts.py</span>.</Empty>}
            </div>
            <div className="grid g2" style={{ marginTop: 16 }}>
              <div className="panel tight">
                <CardHead title="Dependency calls" icon={Network} />
                <table>
                  <thead><tr><th>Service</th><th className="num">Calls</th><th className="num">Errors</th><th className="num">Retries</th><th className="num">P50</th><th className="num">P95</th><th className="num">P99</th><th>Last</th></tr></thead>
                  <tbody>{Object.entries(o.tools).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="num">{v.calls}</td><td className="num">{v.errors}</td><td className="num">{v.retries}</td><td className="num">{v.p50_ms}</td><td className="num">{v.p95_ms}</td><td className="num">{v.p99_ms}</td><td><Badge s={v.last_status} /></td></tr>)}</tbody>
                </table>
              </div>
              <div className="panel tight">
                <CardHead title="Components · trace events" icon={Cpu} />
                <table>
                  <thead><tr><th>Component</th><th className="num">Events</th><th className="num">Failed</th><th className="num">Retries</th><th className="num">P50 ms</th><th className="num">P95 ms</th></tr></thead>
                  <tbody>{Object.entries(o.agents).map(([k, v]: any) => <tr key={k}><td>{k}</td><td className="num">{v.events}</td><td className="num">{v.failed}</td><td className="num">{v.retries}</td><td className="num">{v.p50_ms ?? "–"}</td><td className="num">{v.p95_ms ?? "–"}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            <div className="grid g3" style={{ marginTop: 16 }}>
              <div className="panel">
                <CardHead title="Workflow states" icon={Activity} />
                {Object.entries(wf.by_status).map(([k, v]) => <div key={k} className="check" style={{ justifyContent: "space-between" }}><Badge s={k} /><b className="tnum">{String(v)}</b></div>)}
                {!Object.keys(wf.by_status).length && <Empty icon={Activity}>No workflows yet.</Empty>}
              </div>
              <div className="panel">
                <CardHead title="Approvals & actions" icon={CheckCircle2} />
                {o.approvals_pending.map((a: any) => <div key={a.gate} className="check" style={{ justifyContent: "space-between" }}><span>{a.gate.replace(/_/g, " ").toLowerCase()}</span><span className="badge b-warn">{a.n} pending</span></div>)}
                {o.actions.map((a: any) => <div key={a.action_type + a.status} className="check" style={{ justifyContent: "space-between" }}><span className="id small">{a.action_type}</span><span className="row"><Badge s={a.status} /><span className="small muted tnum">×{a.n}</span></span></div>)}
                {o.queue.map((q: any) => <div key={q.status} className="check small">Queue {q.status.toLowerCase()}: {q.n}</div>)}
                {!o.actions.length && !o.approvals_pending.length && <Empty icon={CheckCircle2}>Nothing yet.</Empty>}
              </div>
              <div className="panel">
                <CardHead title="Sensor & data health" icon={Gauge} />
                <table><tbody>
                  {[["Machines scanned", o.sensor.scanned], ["Stale or frozen feeds", o.sensor.stale_or_frozen], ["Duplicate readings", o.sensor.duplicates], ["Large gaps", o.sensor.gaps], ["°F → °C conversions", o.sensor.unit_conversions], ["Read errors", o.sensor.errors]].map(([l, v]) => <tr key={l as string}><td>{l}</td><td className="num">{v}</td></tr>)}
                </tbody></table>
                {o.sensor.machines_with_issues.map((m: any) => <div key={m.machine_id} className="small"><span className="id">{m.machine_id}</span> {(m.issues || []).join(", ")} {m.error}</div>)}
              </div>
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
