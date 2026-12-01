import { Activity, AlertTriangle, BookOpen, Database, FileWarning, Gauge, ShieldCheck, Timer, TrendingUp } from "../components/icons";
import { Link } from "react-router-dom";
import { useApi } from "../api";
import { BusinessCase } from "../components/Scorecard";
import { Badge, CardHead, Err, PageHead, PageSkeleton, Notice } from "../components/ui";

export default function AgentManager() {
  const { data: observability, error: observabilityError } = useApi<any>("/api/observability/summary", 10000);
  const { data: success, error: successError } = useApi<any>("/api/success", 30000);
  const { data: settings, error: settingsError } = useApi<any>("/api/settings");
  const { data: ragStatus, error: ragError } = useApi<any>("/api/rag/status");
  const { data: audit, error: auditError } = useApi<any[]>("/api/audit?limit=8");

  const error = [observabilityError, successError, settingsError, ragError, auditError].filter(Boolean).join(" · ");
  const rag = ragStatus?.r3;
  const llm = rag?.llm_technician;
  const evaluation = observability?.rag?.r3_evaluation;
  const technicianEvents = observability?.rag?.technician ?? {};
  const gates = Object.entries(settings?.gates ?? {}) as [string, { label: string; role: string; kind: string }][];
  const controls = settings?.control_matrix ?? [];
  const tools = Object.values(observability?.tools ?? {}) as { calls: number; errors: number; p95_ms?: number | null }[];
  const toolCalls = tools.reduce((total, tool) => total + tool.calls, 0);
  const toolErrors = tools.reduce((total, tool) => total + tool.errors, 0);
  const toolSuccess = toolCalls ? Math.round((toolCalls - toolErrors) / toolCalls * 100) : null;
  const dependencyP95s = tools.map((tool) => tool.p95_ms).filter((value): value is number => typeof value === "number");
  const dependencyP95 = dependencyP95s.length ? Math.max(...dependencyP95s) : null;
  const refusals = (technicianEvents.assistant_no_valid_sop ?? 0) + (technicianEvents.assistant_no_supported_answer ?? 0);
  const answerOutcomes = refusals + (technicianEvents.assistant_answered ?? 0);
  const refusalRate = answerOutcomes ? Math.round(refusals / answerOutcomes * 100) : null;
  const queryCost = observability?.cost;
  const recentQueries = queryCost?.recent_queries ?? [];
  const formatEstimatedInr = (value: number | null | undefined) =>
    typeof value === "number" ? `₹${value.toFixed(6)}` : "–";

  return (
    <>
      <PageHead title="Agent Manager" sub="Human handoffs, safety governance, model health, incident review and value tracking. Business approvals stay with their designated human approvers."
        actions={<Link to="/observability"><button>Full observability</button></Link>} />
      <Err e={error} />
      {!observability && !settings ? <PageSkeleton rows={12} /> : (
        <>
          <div className="grid g2">
            <section className="panel tight">
              <CardHead title="Human-agent handoffs" icon={Activity} />
              <p className="small muted">LangGraph can proceed only through the defined gates. Agent Manager can inspect these requirements but cannot approve business actions.</p>
              <table>
                <thead><tr><th>Gate</th><th>Human owner</th><th>Type</th></tr></thead>
                <tbody>{gates.map(([name, gate]) => <tr key={name}><td><b>{gate.label}</b><div className="small id muted">{name}</div></td><td>{gate.role}</td><td><Badge s={gate.kind} /></td></tr>)}</tbody>
              </table>
              <Link to="/approvals" className="small">Review pending human approvals</Link>
            </section>

            <section className="panel tight">
              <CardHead title="Guardrails & safety controls" icon={ShieldCheck} trailing={<Link to="/settings" className="small">Policy details</Link>} />
              <table>
                <thead><tr><th>Control</th><th>Decision</th><th>Approver</th><th>Severity</th></tr></thead>
                <tbody>{controls.map((control: any) => <tr key={control.control}><td>{control.control}</td><td className="small">{control.decision}</td><td className="small">{control.approver}</td><td><Badge s={control.severity} /></td></tr>)}</tbody>
              </table>
              <Notice tone="info">Safety and approval rules are enforced in the backend. This role has read-only policy access.</Notice>
            </section>

            <section className="panel tight">
              <CardHead title="Performance & drift monitoring" icon={Gauge} />
              <div className="kpis">
                <div className="kpi"><div className="kpi-top"><label>Dependency-call success</label></div><b>{toolSuccess === null ? "–" : `${toolSuccess}%`}</b><div className="note">{toolCalls} calls · {toolErrors} errors</div></div>
                <div className="kpi"><div className="kpi-top"><label>Dependency P95</label></div><b>{dependencyP95 === null ? "–" : `${Math.round(dependencyP95)} ms`}</b><div className="note">Highest measured service P95</div></div>
                <div className="kpi"><div className="kpi-top"><label>Assistant refusal / no-answer</label></div><b>{refusalRate === null ? "–" : `${refusalRate}%`}</b><div className="note">{refusals} of {answerOutcomes} recorded outcomes</div></div>
                <div className="kpi"><div className="kpi-top"><label>Low-confidence escalations</label></div><b>{observability?.rag?.low_confidence_escalated ?? "–"}</b><div className="note">Workflow reviews routed to people</div></div>
                <div className="kpi"><div className="kpi-top"><label>R3 grounded citations</label></div><b>{evaluation ? `${Math.round(evaluation.citation_correctness * 100)}%` : "–"}</b><div className="note">{evaluation ? `${evaluation.cases} fixed retrieval cases` : "No evaluation loaded"}</div></div>
                <div className="kpi"><div className="kpi-top"><label>Unsupported answers</label></div><b>{evaluation ? `${Math.round(evaluation.unsupported_answer_rate * 100)}%` : "–"}</b><div className="note">{evaluation ? `${evaluation.restricted_content_leakage} restricted leaks in the fixed set` : "No evaluation loaded"}</div></div>
              </div>
              <div className="row small" style={{ justifyContent: "space-between", marginTop: 10 }}>
                <span>Current model</span><Badge s={llm?.llm_model ?? "Unavailable"} t={llm?.server_available ? "ok" : "warn"} raw />
              </div>
              <Notice tone="warn">Live behavior drift, model-response latency and model/RAG version history are not measured. Retrieval results are a fixed baseline, not a live groundedness rate.</Notice>
            </section>

            <section className="panel tight">
              <CardHead title="Knowledge & prompt governance" icon={BookOpen} />
              <p>Use the document workspace to upload versioned knowledge, route it to the designated approver, ingest approved material, and test retrieval. Agent configuration requires Product Owner approval before the Agent Manager can ingest it.</p>
              <Link to="/knowledge"><button className="primary">Open Knowledge & RAG</button></Link>
              <Notice tone="info">The fixed safety constraints remain code-managed and cannot be replaced by an uploaded prompt configuration.</Notice>
            </section>

            <section className="panel tight">
              <CardHead title="New-model testing" icon={Database} trailing={<Badge s={llm?.server_available ? "Model available" : "Model unavailable"} />} />
              <div className="small muted">Active setup</div>
              <p><b>{llm?.provider ?? "Provider not reported"}</b> · {llm?.llm_model ?? "No model configured"}<br />Embedding: {llm?.embedding_model ?? "–"} · FAISS index: {llm?.index_ready ? "ready" : "not ready"}</p>
              {evaluation
                ? <p>{evaluation.passed}/{evaluation.cases} fixed R3 retrieval cases passed; citation correctness {Math.round(evaluation.citation_correctness * 100)}%.</p>
                : <p>No labelled R3 evaluation is loaded.</p>}
              <Notice tone="warn">A golden-query suite for the LLM, shadow/A-B testing, promotion approval and rollback are not implemented.</Notice>
            </section>

            <section className="panel tight">
              <CardHead title="Root-cause investigation" icon={FileWarning} trailing={<Link to="/audit" className="small">Open audit trail</Link>} />
              <p className="small muted">Recent trace events help separate workflow, tool and retrieval failures.</p>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Component / event</th><th>Status</th><th>Workflow</th></tr></thead>
                  <tbody>{(audit ?? []).map((event: any) => (
                    <tr key={event.id}>
                      <td><b>{event.component}</b><div className="small muted">{event.event}</div></td>
                      <td><Badge s={event.status} /></td>
                      <td className="id small">{event.workflow_id ?? "–"}</td>
                    </tr>
                  ))}</tbody>
                </table>
                {!audit?.length && <div className="small muted">No trace events yet.</div>}
              </div>
            </section>

            <section className="panel tight">
              <CardHead title="Query-cost monitoring" icon={Timer} />
              <div className="kpis">
                <div className="kpi"><div className="kpi-top"><label>Model queries</label></div><b>{queryCost?.query_count ?? "–"}</b></div>
                <div className="kpi"><div className="kpi-top"><label>Average tokens / query</label></div><b>{queryCost?.average_tokens_per_query ?? "–"}</b></div>
                <div className="kpi"><div className="kpi-top"><label>Average estimated cost / query</label></div><b>{formatEstimatedInr(queryCost?.cost_per_query_inr)}</b></div>
                <div className="kpi"><div className="kpi-top"><label>Total estimated model cost</label></div><b>{formatEstimatedInr(queryCost?.estimated_cost_inr)}</b></div>
                <div className="kpi"><div className="kpi-top"><label>Last query estimate</label></div><b>{formatEstimatedInr(queryCost?.last_query_cost_inr)}</b></div>
              </div>
              <p className="small muted">
                Assumed rates: input ₹{queryCost?.input_rate_inr_per_1m_tokens ?? "–"} and output ₹{queryCost?.output_rate_inr_per_1m_tokens ?? "–"} per 1M tokens.
              </p>
              <Notice tone="info">{queryCost?.note ?? "Waiting for query-cost data."}</Notice>
              <div className="table-wrap" style={{ maxHeight: 280, marginTop: 10 }}>
                <table>
                  <thead><tr><th>Recent model query</th><th>Model</th><th className="num">Input tokens</th><th className="num">Output tokens</th><th>Token source</th><th className="num">Estimated cost</th></tr></thead>
                  <tbody>{recentQueries.map((query: any) => (
                    <tr key={query.id}>
                      <td className="small">{new Date(query.created_at).toLocaleString()}</td>
                      <td className="id small">{query.model}</td>
                      <td className="num">{query.input_tokens}</td>
                      <td className="num">{query.output_tokens}</td>
                      <td className="small">{query.token_source}</td>
                      <td className="num">{formatEstimatedInr(query.estimated_cost_inr)}</td>
                    </tr>
                  ))}</tbody>
                </table>
                {!recentQueries.length && <div className="small muted" style={{ padding: 8 }}>No model calls recorded yet. Ask a question in the Technician Assistant to populate this monitor.</div>}
              </div>
            </section>

            <div>
              <p className="small muted">The existing business case is a forecast, not measured realized savings from completed maintenance workflows.</p>
              {success?.business_case
                ? <BusinessCase data={success} />
                : <section className="panel tight"><CardHead title="ROI & value tracking" icon={TrendingUp} /><p>ROI forecast is unavailable.</p></section>}
              <Notice tone="info">Avoided downtime, MTTR reduction and technician effort are not yet captured as actual workflow outcomes.</Notice>
            </div>
          </div>
          <div className="small muted" style={{ marginTop: 12 }}>
            <Badge s={rag?.loaded ? "R3 loaded" : "R3 unavailable"} t={rag?.loaded ? "ok" : "warn"} />{" "}
            {rag?.loaded ? `${rag.chunks} retrieval chunks · ${rag.rag_version}` : rag?.error ?? "Waiting for retrieval status"}
          </div>
        </>
      )}
    </>
  );
}
