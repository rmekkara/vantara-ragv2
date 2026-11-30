import { ReactNode, Suspense, lazy, useMemo, useState } from "react";
import { Segmented } from "../components/controls";
import { webglAvailable } from "../components/three/webgl";

const PlantFloor3D = lazy(() => import("../components/three/PlantFloor3D"));
import { Link, useNavigate } from "react-router-dom";
import { api, fmtTs, inr, inrShort, pct, scopeLabel, useApi, useIdentity } from "../api";
import { JobCard } from "../components/JobCard";
import { Activity, ClipboardList, MACHINE_GLYPH, Network, Play, RefreshCw, Server, ShieldCheck } from "../components/icons";
import { useConfirm, useToast } from "../components/overlays";
import { Badge, CardHead, Empty, Kpi, Notice, PLANT_WORDS, PageSkeleton, Stub } from "../components/ui";
import { ShiftTimeline } from "../components/viz";
import { Swap } from "../components/motion";
import { BladeArt } from "../components/Art";
import { Donut, Ring, Tone, TrendLine } from "../components/gauges";
import { BusinessCase, ModelComparison, SuccessScorecard } from "../components/Scorecard";
import { ROLE_GATES, ROLE_INFO, Role, canView } from "../roles";

type Item = { key: string; tone: "bad" | "warn" | ""; mine: boolean; title: ReactNode; meta: ReactNode; action: ReactNode; order: number };

function age(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
}

function Queue({ items, role }: { items: Item[]; role: Role }) {
  const mine = items.filter((i) => i.mine), others = items.filter((i) => !i.mine);
  return (
    <div className="panel">
      <CardHead title={`Needs you now · ${mine.length}`} trailing={<span className="small muted">{role}</span>} />
      {mine.length ? mine.map((i) => <QueueRow key={i.key} i={i} />) : <Empty>Nothing waiting on you.{others.length ? " Items for other teams are listed below." : ""}</Empty>}
      {others.length > 0 && (<>
        <h3 style={{ marginTop: 16 }}>Waiting on other teams · {others.length}</h3>
        {others.slice(0, 6).map((i) => <QueueRow key={i.key} i={i} />)}
      </>)}
    </div>
  );
}

function QueueRow({ i }: { i: Item }) {
  return (
    <div className={`queue-item ${i.tone} ${i.mine ? "mine" : ""}`}>
      <span className="queue-bar" />
      <div style={{ minWidth: 0 }}><div className="queue-title">{i.title}</div><div className="queue-meta clamp">{i.meta}</div></div>
      <div>{i.action}</div>
    </div>
  );
}

/** Approvals, high-risk machines, held workflows and bad feeds, sorted with this role's items first. */
function useQueue(role: Role) {
  const nav = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const { data: pend } = useApi<any[]>(canView(role, "approvals") ? "/api/approvals?status=PENDING" : null, 4000);
  const { data: ms } = useApi<any>(canView(role, "machines") ? "/api/machines" : null, 10000);
  const { data: wfs } = useApi<any[]>(canView(role, "workflows") ? "/api/workflows" : null, 5000);
  const ownsFleet = role === "Maintenance Manager";
  async function start(id: string) {
    setBusy(id);
    try { const r = await api<any>("/api/workflows", { method: "POST", body: { machine_id: id } }); toast({ tone: "ok", title: "Workflow started", detail: `${r.workflow_id} · ${id}`, cue: "success" }); nav(`/workflows/${r.workflow_id}`); }
    catch (e) { toast({ tone: "bad", title: "Could not start", detail: (e as Error).message }); }
    finally { setBusy(null); }
  }
  const machines = ms?.machines ?? [];
  const items: Item[] = [];
  for (const a of pend ?? []) {
    const mine = ROLE_GATES[role].includes(a.gate);
    items.push({ key: a.approval_id, tone: a.kind === "escalation" ? "bad" : "warn", mine, order: a.kind === "escalation" ? 0 : 1,
      title: <>{a.gate_label} · <span className="id">{a.machine_id}</span></>, meta: <>{a.required_role} · {age(a.requested_at)} ago · {a.reason}</>,
      action: <Link to={a.workflow_id.startsWith("MW-") && canView(role, "workflows") ? `/workflows/${a.workflow_id}` : "/approvals"}><button className={mine ? "primary" : ""}>{mine ? "Decide" : "View"}</button></Link> });
  }
  const STOPPED: Record<string, string> = { ESCALATED: "escalated to EHS", SAFETY_BLOCKED: "blocked by safety rules", FAILED_SAFE: "stopped safely",
    REJECTED: "rejected", CANCELLED: "cancelled" };
  if (ownsFleet || role === "Shift Supervisor") for (const m of machines.filter((m: any) => m.risk === "HIGH" && !m.active_workflow)) {
    const lw = m.last_workflow;
    if (lw && STOPPED[lw.status]) {
      // work was started and stopped at a gate: show why, and send people to it instead of offering a duplicate start
      items.push({ key: `stopped-${m.machine_id}`, tone: "bad", mine: ownsFleet, order: 0,
        title: <>High risk, workflow {STOPPED[lw.status]} · <span className="id">{m.machine_id}</span></>,
        meta: lw.waiting_reason || `${m.model} · failure window ${m.predicted_failure_window ?? "–"}`,
        action: canView(role, "workflows") ? <Link to={`/workflows/${lw.workflow_id}`}><button>Open</button></Link> : <Link to={`/machines/${m.machine_id}`}><button>View</button></Link> });
      continue;
    }
    items.push({ key: `risk-${m.machine_id}`, tone: "bad", mine: ownsFleet, order: 0,
      title: <>High risk, no work started · <span className="id">{m.machine_id}</span></>,
      meta: <>{m.model} · failure window {m.predicted_failure_window ?? "–"} · {(m.main_signals ?? []).map((x: string) => x.replace(/_/g, " ")).join(", ")}</>,
      action: ownsFleet ? <button className="primary" disabled={busy === m.machine_id} onClick={() => start(m.machine_id)}>{busy === m.machine_id ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} Start</button>
        : <Link to={`/machines/${m.machine_id}`}><button>View</button></Link> });
  }
  for (const w of (wfs ?? []).filter((w: any) => ["HELD_DEPENDENCY", "QUEUED_OFFLINE"].includes(w.status))) {
    items.push({ key: `wf-${w.workflow_id}`, tone: "warn", mine: ownsFleet, order: 2,
      title: <>{PLANT_WORDS[w.status]} · <span className="id">{w.machine_id}</span></>, meta: w.waiting_reason,
      action: <Link to={`/workflows/${w.workflow_id}`}><button>Open</button></Link> });
  }
  if (ownsFleet) for (const m of machines.filter((m: any) => (m.data_quality?.issues ?? []).some((x: string) => ["STALE_FEED", "FROZEN_SENSOR"].includes(x)))) {
    items.push({ key: `dq-${m.machine_id}`, tone: "warn", mine: true, order: 3,
      title: <>Sensor feed not trustworthy · <span className="id">{m.machine_id}</span></>, meta: m.data_quality.issues.join(", ").toLowerCase().replace(/_/g, " "),
      action: <Link to={`/machines/${m.machine_id}`}><button>Check</button></Link> });
  }
  items.sort((a, b) => Number(b.mine) - Number(a.mine) || a.order - b.order);
  return { items, machines, pend, wfs, ready: (!canView(role, "approvals") || !!pend) && (!canView(role, "machines") || !!ms) };
}

function FloorMap({ machines }: { machines: any[] }) {
  const plants = useMemo(() => {
    const by: Record<string, { name: string; lines: Record<string, any[]> }> = {};
    for (const m of machines) {
      const p = (by[m.plant] ??= { name: m.plant_name, lines: {} });
      (p.lines[m.line] ??= []).push(m);
    }
    return Object.entries(by).sort();
  }, [machines]);
  const nav = useNavigate();
  const [mode, setMode] = useState<"3d" | "grid">(() => {
    try { const v = localStorage.getItem("vantara.floor"); if (v === "3d" || v === "grid") return v; } catch { /* ignore */ }
    return webglAvailable() ? "3d" : "grid";
  });
  const pick = (v: "3d" | "grid") => { setMode(v); try { localStorage.setItem("vantara.floor", v); } catch { /* ignore */ } };
  return (
    <div className="panel">
      <CardHead title="Plant floor" trailing={<Segmented label="Floor view" value={mode} onChange={pick} options={[["3d", "3D floor"], ["grid", "Grid"]]} />} />
      {mode === "3d" ? (
        <Suspense fallback={<div className="floor3d" />}>
          <PlantFloor3D machines={machines} onSelect={(id) => nav(`/machines/${id}`)} />
          <div className="small muted" style={{ marginTop: 10 }}>Grey = normal · red cap and glow = high risk, no work started · orange = watch · blue = work under way. Hover to identify, click to open.</div>
        </Suspense>
      ) : (<>
      <div className="small muted" style={{ marginBottom: 8 }}>Grey = normal · coloured edge = needs attention · outlined = outside pilot</div>
      <div className="floor">
        {plants.map(([code, p]) => (
          <div className="floor-plant" key={code}>
            <h3>{p.name}</h3>
            {Object.entries(p.lines).sort().map(([line, ms]) => (
              <div className="floor-line" key={line}>
                <span>{line}</span>
                <div className="floor-tiles">
                  {ms.map((m: any) => {
                    const G = MACHINE_GLYPH[m.machine_class];
                    const tone = m.risk === "HIGH" ? "bad" : m.risk === "MEDIUM" || m.data_quality?.issues?.length ? "warn" : "";
                    const wf = m.active_workflow?.status;
                    return (
                      <Link key={m.machine_id} to={`/machines/${m.machine_id}`} className={`tile ${tone} ${m.pilot ? "" : "offpilot"}`}
                        title={`${m.machine_id} · ${m.model} · health ${m.health_score ?? "–"}${wf ? ` · ${PLANT_WORDS[wf] ?? wf}` : ""}`}>
                        {G && <G size={18} color={tone ? undefined : "var(--label-2)"} />}
                        <span className="tile-id">{m.machine_id.split("-").slice(1).join("-")}</span>
                        <span className="tile-sub">{wf ? PLANT_WORDS[wf] ?? wf : m.risk === "HIGH" ? `High risk · ${m.health_score}` : `Health ${m.health_score ?? "–"}`}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
      </>)}
    </div>
  );
}

/* ------------------------------------------------------------------ shop floor */
function JobsPanel({ title, filter, empty, source }: { title: string; filter: (w: any) => boolean; empty: string; source?: { data: any; reload: () => void } }) {
  const own = useApi<any>(source ? null : "/api/work-orders", 5000);
  const { data, reload } = source ?? own;
  const jobs = (data?.work_orders ?? []).filter((w: any) => w.job && filter(w));
  return (
    <div className="panel">
      <CardHead title={`${title} · ${jobs.length}`} icon={ClipboardList} />
      {!data ? <PageSkeleton rows={3} /> : jobs.length ? jobs.map((w: any) => <JobCard key={w.workflow_id} w={w} onChange={reload} />) : <Empty>{empty}</Empty>}
    </div>
  );
}

function TechnicianDesk() {
  const { data, reload } = useApi<any>("/api/work-orders", 5000);
  const done = (data?.work_orders ?? []).filter((w: any) => ["CLOSED", "RETURNED"].includes(w.job?.status)).length;
  return (
    <div className="grid g-side home">
      <JobsPanel source={{ data, reload }} title="Assigned to your crew" filter={(w) => !["CLOSED", "RETURNED"].includes(w.job.status)}
        empty="No open jobs for your crew. New jobs appear here once a work order is released and scheduled." />
      <div className="panel">
        <CardHead title="How a job runs" />
        <ol className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 6 }}>
          <li>The shift supervisor stops the machine, applies isolation and hands it over.</li>
          <li>You work through the steps and tick each one. Ask the assistant if a step is unclear — it answers only from approved SOPs.</li>
          <li>Close the job when every step is ticked. CMMS is updated through the Action Layer.</li>
          <li>The shift supervisor returns the machine to production.</li>
        </ol>
        <div className="sep" />
        <div className="small muted">Closed by your crew: <b>{done}</b>. Costs, purchasing and work-order release are handled by other roles.</div>
      </div>
    </div>
  );
}

function SupervisorDesk() {
  const { data } = useApi<any>("/api/work-orders", 5000);
  const first = (data?.work_orders ?? []).find((w: any) => w.job && w.job.status !== "RETURNED");
  const { data: plan } = useApi<any>(first ? `/api/planning/${first.machine_id}?duration_hours=8&days=7` : null, 20000);
  return (
    <div className="grid g-side home">
      <JobsPanel title="Planned jobs in your plant" filter={(w) => w.job.status !== "RETURNED"}
        empty="No planned maintenance in your plant. Jobs appear once a window is booked." />
      <div className="panel">
        <CardHead title={first ? <>Shift loading · <span className="id">{first.machine_id}</span></> : "Shift loading"} />
        {first ? (plan ? <ShiftTimeline schedule={plan.schedule} now={plan.sim_clock} window={first.scheduled ? { start: first.scheduled, hours: first.window_hours ?? 8, label: "Maintenance window" } : null} /> : <PageSkeleton rows={2} />)
          : <Empty>Nothing booked.</Empty>}
        <div className="small muted" style={{ marginTop: 10 }}>You confirm handover and return. Windows and work orders are approved by the planner and the maintenance manager.</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ plant management */
function PlannerPanel({ focus, now }: { focus: string; now: string }) {
  const { data: plan } = useApi<any>(`/api/planning/${focus}?duration_hours=8&days=7`, 20000);
  const { data: wos } = useApi<any>("/api/work-orders", 10000);
  const sel = plan?.requests?.find((r: any) => r.selected)?.selected;
  return (
    <>
      <div className="panel">
        <CardHead title={<>Shift loading · <Link className="id" to={`/planning?machine=${focus}`}>{focus}</Link></>} />
        {plan ? <ShiftTimeline schedule={plan.schedule} now={plan.sim_clock ?? now} window={sel ? { start: sel.start, hours: sel.duration_hours, label: "Booked window" } : null} /> : <PageSkeleton rows={2} />}
      </div>
      <div className="panel tight">
        <CardHead title="Booked maintenance windows" />
        <table><thead><tr><th>Work order</th><th>Machine</th><th>Window</th><th>Status</th></tr></thead>
          <tbody>{(wos?.work_orders ?? []).filter((w: any) => w.scheduled).map((w: any) => (
            <tr key={w.workflow_id}><td className="id">{w.cmms_id}</td><td className="id">{w.machine_id}</td><td className="tnum">{fmtTs(w.scheduled)}</td><td><Badge s={w.job?.status ?? w.workflow_status} /></td></tr>))}</tbody></table>
        {!(wos?.work_orders ?? []).some((w: any) => w.scheduled) && <Empty>No windows booked yet.</Empty>}
      </div>
    </>
  );
}

function SafetyPanel({ now }: { now: string }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { data: sp, reload } = useApi<any>("/api/sops", 15000);
  const { data: refusals } = useApi<any[]>("/api/audit?q=refused&limit=8", 15000);
  const [busy, setBusy] = useState<string | null>(null);
  const nowT = new Date(now || Date.now()).getTime();
  const sops = (sp?.sops ?? []).map((d: any) => {
    const exp = d.approval_date && d.approval_date !== "-" ? new Date(d.approval_date) : null;
    exp?.setMonth(exp.getMonth() + 12);
    return { ...d, exp, days: exp ? Math.floor((exp.getTime() - nowT) / 86400e3) : null };
  }).sort((a: any, b: any) => (a.status === "APPROVED" ? 0 : 1) - (b.status === "APPROVED" ? 0 : 1) || (a.days ?? 9999) - (b.days ?? 9999));

  async function toggle(d: any) {
    const withdraw = !d.withdrawn;
    const ok = await confirm({ title: `${withdraw ? "Withdraw" : "Reinstate"} ${d.doc_id} v${d.version}?`,
      body: withdraw ? "Agents stop citing this SOP and no new work order can reference it. Open workflows that depend on it escalate on their next write." : "The SOP counts as approved again if it also passes the date, model and supersession checks.",
      confirmLabel: withdraw ? "Withdraw from use" : "Reinstate", tone: withdraw ? "danger" : undefined });
    if (!ok) return;
    setBusy(d.doc_id + d.version);
    try {
      await api("/api/sops/approval", { method: "POST", body: { doc_id: d.doc_id, version: d.version, withdrawn: withdraw, reason: withdraw ? "Withdrawn by EHS pending review" : "Reinstated by EHS after review" } });
      toast({ tone: "ok", title: `${d.doc_id} v${d.version} ${withdraw ? "withdrawn" : "reinstated"}`, detail: "Recorded in the audit trail.", cue: "success" }); reload();
    } catch (e) { toast({ tone: "bad", title: "Not changed", detail: (e as Error).message }); }
    finally { setBusy(null); }
  }

  return (
    <>
      <div className="panel tight">
        <CardHead title="SOPs that count as approved" icon={ShieldCheck} trailing={<span className="small muted">12-month rule at sim {fmtTs(now)}</span>} />
        <div className="table-wrap">
          <table><thead><tr><th>SOP</th><th>Status</th><th>Valid until</th><th className="num">Days left</th><th>In use</th><th /></tr></thead>
            <tbody>{sops.map((d: any) => (
              <tr key={d.doc_id + d.version}>
                <td><span className="id nowrap">{d.doc_id} v{d.version}</span><div className="small muted">{d.title.replace(d.doc_id, "").trim()}</div></td>
                <td><Badge s={d.status} t={d.status === "APPROVED" ? "muted" : "warn"} /></td>
                <td className="tnum small nowrap">{d.exp ? d.exp.toISOString().slice(0, 10) : "–"}</td>
                <td className="num">{d.days === null ? "–" : d.days < 0 ? <Badge s="Expired" t="bad" raw /> : d.days < 60 ? <Badge s={`${d.days}`} t="warn" raw /> : d.days}</td>
                <td>{d.withdrawn ? <Badge s="Withdrawn by EHS" t="bad" raw /> : d.eligible_now ? <Badge s="Eligible" t="ok" raw /> : <span className="small muted clamp" title={d.failed_checks.join("; ")}>Not eligible</span>}</td>
                <td>{d.status === "APPROVED" && <button disabled={busy === d.doc_id + d.version} onClick={() => toggle(d)}>{d.withdrawn ? "Reinstate" : "Withdraw"}</button>}</td>
              </tr>))}</tbody></table>
        </div>
        {!sp && <PageSkeleton rows={3} />}
      </div>
      <div className="panel tight">
        <CardHead title="Recent refusals" />
        <table><tbody>{(refusals ?? []).map((e: any) => (
          <tr key={e.id}><td className="small tnum">{fmtTs(e.ts).slice(5)}</td><td className="id small">{e.machine_id}</td><td className="small"><span className="clamp">{e.input_summary}</span></td></tr>))}</tbody></table>
        {!refusals?.length && <Empty>No restricted requests refused yet.</Empty>}
      </div>
    </>
  );
}

function ProcurementPanel() {
  const { data } = useApi<any>("/api/procurement", 8000);
  return (
    <div className="panel tight">
      <CardHead title="Requisitions" trailing={<Link to="/procurement" className="small">All procurement</Link>} />
      <table><thead><tr><th>PR</th><th>Part</th><th className="num">Value</th><th>Supplier</th><th>Status</th></tr></thead>
        <tbody>{(data?.requisitions ?? []).map((r: any) => (
          <tr key={r.pr_number}><td className="id">{r.pr_number}</td><td className="id">{r.part_number}</td><td className="num">{inr(r.total_value_inr)}</td><td>{r.supplier_id}{r.express ? " · express" : ""}</td><td><Badge s={r.status} /></td></tr>))}</tbody></table>
      {!data?.requisitions?.length && <Empty>No requisitions raised.</Empty>}
    </div>
  );
}

/* ------------------------------------------------------------------ executive */
function ResultsDesk({ role }: { role: Role }) {
  const { data: d } = useApi<any>("/api/dashboard", 10000);
  const { data: sc } = useApi<any>("/api/success", 30000);
  if (!d) return <PageSkeleton rows={5} />;
  const k = d.kpis;
  return (
    <div className="studio-stack">
    {sc && <SuccessScorecard data={sc} groups={["Business outcomes"]} title="Pilot targets · business outcomes" />}
    {sc && <BusinessCase data={sc} />}
    <div className="panel">
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi label="High-risk machines" value={k.high_risk} note={`${k.medium_risk} medium · ${k.machines} machines`} tone={k.high_risk ? "bad" : ""} />
        <Kpi label="Open predictive work orders" value={k.open_predictive_wos} note={`${k.workflows_active} workflows active`} />
        <Kpi label="Workflow success" value={pct(k.workflow_success_rate)} note={`${k.failed_safe} stopped safely`} />
        <Kpi label="Downtime exposure (24 h)" value={inrShort(k.downtime_exposure_inr_24h)} note="Illustrative, not a forecast" />
      </div>
      <CardHead title="All plants" />
      <table><thead><tr><th>Plant</th><th className="num">Machines</th><th className="num">Pilot</th><th className="num">High risk</th><th className="num">Active</th><th className="num">Planned</th><th>Link</th></tr></thead>
        <tbody>{d.plants.map((p: any) => (
          <tr key={p.plant}><td><b>{p.plant_name}</b> <span className="id small muted">{p.plant}</span></td><td className="num">{p.machines}</td><td className="num">{p.pilot_machines}</td>
            <td className="num">{p.high_risk ? <Badge s={String(p.high_risk)} t="bad" raw /> : 0}</td><td className="num">{p.active_workflows}</td><td className="num">{p.planned_maintenance}</td>
            <td>{p.link === "ONLINE" ? <span className="small">Online</span> : <Badge s={p.link} t="warn" raw />}</td></tr>))}</tbody></table>
      <div className="small muted" style={{ marginTop: 10 }}>{role === "Plant Head" ? "View only. Overrides of critical-order clashes are approved by the VP Manufacturing." : "You approve overrides when a maintenance window clashes with a P1-critical order. Day-to-day actions stay with the plant teams."}</div>
    </div>
    </div>
  );
}

/* ------------------------------------------------------------------ system */
function ModelHealthDesk() {
  const toast = useToast();
  const { data: o } = useApi<any>("/api/observability/summary", 15000);
  const { data: sc } = useApi<any>("/api/success", 30000);
  const [busy, setBusy] = useState(false);
  async function rescore() {
    setBusy(true);
    try { await api("/api/fleet/scan", { method: "POST" }); toast({ tone: "ok", title: "Fleet re-scoring started", detail: "Current model, all machines." }); }
    catch (e) { toast({ tone: "bad", title: "Not started", detail: (e as Error).message }); }
    finally { setBusy(false); }
  }
  if (!o) return <PageSkeleton rows={5} />;
  const ev = o.ml.evaluation;
  const agents = Object.entries(o.agents ?? {}) as [string, any][];
  return (
    <div className="studio-stack">
    {sc && <ModelComparison data={sc} />}
    <div className="grid g2 home">
      <div className="panel">
        <CardHead title="Model health" icon={Activity} trailing={<Stub label={o.ml.adapter} />} />
        {ev ? (
          <div className="grid g2" style={{ gap: 8 }}>
            <Kpi label="Flagged ≥ 24 h early" value={pct(ev.early_24h_rate)} note={`target ${pct(ev.target_24h_rate)} · ${ev.detected_24h_early}/${ev.failures} failures`} tone={ev.meets_target ? "" : "warn"} />
            <Kpi label="False-positive rate" value={`${(ev.false_positive_rate * 100).toFixed(2)}%`} note={`precision ${pct(ev.precision)}`} />
          </div>
        ) : <Empty>No back-test yet.</Empty>}
        <div className="small" style={{ marginTop: 10 }}>Fleet risk now: {Object.entries(o.ml.fleet_risk_distribution).map(([k, v]) => `${k} ${v}`).join(" · ")}</div>
        <Notice tone="info" show>Drift is not measured yet: the scorer is a stub until R2's model ships. Retraining runs in R2's pipeline; the button below re-scores the fleet with the current model.</Notice>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" disabled={busy} onClick={rescore}>{busy ? <RefreshCw size={14} className="spin" /> : <RefreshCw size={14} />} Re-score fleet</button>
          <Link to="/settings"><button>Tune alert thresholds</button></Link>
        </div>
      </div>
      <div className="panel tight">
        <CardHead title="Agents · latency and cost" trailing={<span className="small muted">LLM cost / workflow {o.cost.cost_per_workflow_inr === null ? "not measured" : `₹${o.cost.cost_per_workflow_inr}`}</span>} />
        <table><thead><tr><th>Component</th><th className="num">Events</th><th className="num">Failed</th><th className="num">p95</th></tr></thead>
          <tbody>{agents.sort((a, b) => b[1].events - a[1].events).slice(0, 9).map(([k, a]) => (
            <tr key={k}><td>{k}</td><td className="num">{a.events}</td><td className="num">{a.failed}</td><td className="num">{a.p95_ms ? `${Math.round(a.p95_ms)} ms` : "–"}</td></tr>))}</tbody></table>
        <div className="small muted" style={{ padding: "8px 20px 14px" }}>{o.cost.note} Logs: <Link to="/audit">audit trail</Link> · <Link to="/observability">observability</Link>. Review role-appropriate settings; business approvals stay with the plant roles.</div>
      </div>
    </div>
    </div>
  );
}

function SystemDesk() {
  const { data: h } = useApi<any>("/api/integrations/health", 10000);
  const { data: q } = useApi<any>("/api/queue", 8000);
  if (!h) return <PageSkeleton rows={5} />;
  const down = h.services.filter((s: any) => !["UP", "EMPTY"].includes(s.status));
  return (
    <div className="grid g-side home">
      <div className="panel tight">
        <CardHead title="Connections" icon={Network} trailing={<span className="small muted">{h.mock_api_base_url} · auth {h.auth_configured ? "configured" : "missing"}</span>} />
        <table><thead><tr><th>Service</th><th>Status</th><th className="num">Latency</th><th>Detail</th></tr></thead>
          <tbody>{h.services.map((x: any) => <tr key={x.name}><td>{x.name}</td><td><Badge s={x.status} /></td><td className="num">{x.latency_ms ? `${x.latency_ms} ms` : ""}</td><td className="small muted">{x.error || x.detail}</td></tr>)}</tbody></table>
      </div>
      <div className="panel">
        <CardHead title="System health" icon={Server} />
        <div className="small" style={{ display: "grid", gap: 6 }}>
          <div>{down.length ? <Badge s={`${down.length} need attention`} t="warn" raw /> : <Badge s="All connections up" t="ok" raw />}</div>
          <div>Plant 2 site link: <b>{h.runtime?.plant2_offline ? "offline — edge gateway in use" : "online"}</b></div>
          <div>Offline queue: <b>{(q?.items ?? []).filter((i: any) => i.status === "QUEUED").length}</b> waiting to sync</div>
          <div>Secrets: API key read from <span className="id">.env</span> on the server; never sent to the browser.</div>
        </div>
        <div className="row" style={{ marginTop: 12 }}><Link to="/demo"><button>Failure drills</button></Link><Link to="/settings"><button>Integrations</button></Link></div>
        <div className="small muted" style={{ marginTop: 10 }}>Business decisions (approvals, work orders, purchases) are not visible to this role.</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ studio widgets (design spec §3d) */
const riskTone = (m: any): Tone => (m.risk === "HIGH" ? "bad" : m.risk === "MEDIUM" ? "warn" : "blue");

function greeting(now: string) {
  const h = Number(new Date(now || Date.now()).toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** The one thing to look at first: what is waiting on this role, with the action to take. */
function Hero({ role, items, stats }: { role: Role; items: Item[]; stats: ReactNode }) {
  const jobRole = role === "Technician" || role === "Shift Supervisor";
  const { data: wos } = useApi<any>(jobRole ? "/api/work-orders" : null, 8000);
  const mine = items.filter((i) => i.mine);
  const jobs = (wos?.work_orders ?? []).filter((w: any) => w.job);
  let title: ReactNode, detail: ReactNode, action: ReactNode = null, eyebrow = "Needs you now";
  if (mine.length) {
    title = <>{mine.length} {mine.length === 1 ? "item needs" : "items need"} your decision</>;
    detail = <>{mine[0].title}{mine.length > 1 ? <> and {mine.length - 1} more</> : null}</>;
    action = mine[0].action;
  } else if (role === "Technician") {
    const open = jobs.filter((w: any) => ["PLANNED", "HANDED_OVER", "IN_PROGRESS"].includes(w.job.status));
    const ready = open.filter((w: any) => w.job.status !== "PLANNED").length;
    if (!open.length) eyebrow = "All clear";
    title = open.length ? <>{open.length} open {open.length === 1 ? "job" : "jobs"} for your crew</> : "No open jobs for your crew";
    detail = open.length ? <>{ready} handed over and ready to work. Tick each step, then close the job.</> : "New jobs appear here once a work order is released and scheduled.";
    if (canView(role, "technician")) action = <Link to="/technician"><button className="primary">Ask the assistant</button></Link>;
  } else if (role === "Shift Supervisor") {
    const hand = jobs.filter((w: any) => w.job.status === "PLANNED").length, back = jobs.filter((w: any) => w.job.status === "CLOSED").length;
    if (!(hand + back)) eyebrow = "All clear";
    title = hand + back ? <>{hand} to hand over · {back} to return</> : "No machines to hand over";
    detail = "You stop the machine and apply isolation before handover, and return it to production once the job is closed.";
  } else {
    eyebrow = "All clear";
    title = "Nothing is waiting on you";
    detail = canView(role, "approvals") ? "Items for other teams are listed on this page." : <>{ROLE_INFO[role].desk} is up to date.</>;
  }
  return (
    <div className="panel hero">
      <div className="hero-text">
        <div className="eyebrow">{eyebrow}</div>
        <h2><Swap k={String(mine.length) + role} inline>{title}</Swap></h2>
        <p className="clamp">{detail}</p>
        {action && <div className="hero-action">{action}</div>}
        {stats}
      </div>
      <BladeArt className="hero-art" reflect />
    </div>
  );
}

/** Lowest-health machines, each with its health score in a ring (like an activity list). */
function RiskWatch({ machines }: { machines: any[] }) {
  const top = [...machines].filter((m) => typeof m.health_score === "number").sort((a, b) => a.health_score - b.health_score).slice(0, 4);
  return (
    <div className="panel">
      <CardHead title="Watch list" trailing={<Link to="/machines" className="small">All machines</Link>} />
      {top.length ? top.map((m) => (
        <Link key={m.machine_id} to={`/machines/${m.machine_id}`} className="watch-row">
          <div style={{ minWidth: 0 }}>
            <div className="watch-id">{m.machine_id}</div>
            <div className="watch-sub clamp">{m.model} · {m.active_workflow ? PLANT_WORDS[m.active_workflow.status] ?? m.active_workflow.status : m.predicted_failure_window ? `window ${m.predicted_failure_window}` : "no failure window"}</div>
          </div>
          <Ring value={m.health_score} tone={riskTone(m)} label={`${m.machine_id} health`} />
        </Link>
      )) : <Empty>No health scores yet.</Empty>}
      <div className="small muted" style={{ marginTop: 8 }}>Health score, 0 to 100. Red = high risk, orange = watch.</div>
    </div>
  );
}

const SIGNALS: [string, string, string][] = [["vibration_rms", "Vibration", "mm/s"], ["temperature", "Temperature", "°C"]];

/** 48-hour trend of the machine most at risk. */
function SignalTrend({ machines }: { machines: any[] }) {
  const m = [...machines].filter((x) => x.spark && typeof x.health_score === "number").sort((a, b) => a.health_score - b.health_score)[0];
  const [sig, setSig] = useState("vibration_rms");
  const [, name, unit] = SIGNALS.find((s) => s[0] === sig)!;
  return (
    <div className="panel">
      <CardHead title={m ? <>Trend · <Link className="id" to={`/machines/${m.machine_id}`}>{m.machine_id}</Link></> : "Trend"}
        trailing={<Segmented label="Signal" value={sig} onChange={setSig} options={SIGNALS.map(([k, n]) => [k, n]) as [string, string][]} />} />
      {m ? <TrendLine values={m.spark?.[sig] ?? []} unit={unit} label={`${m.machine_id} ${name}`} tone={riskTone(m)} />
        : <Empty>No recent readings.</Empty>}
    </div>
  );
}

function FleetDonut({ machines, scope }: { machines: any[]; scope: string | null }) {
  const n = (r: string) => machines.filter((m) => m.risk === r).length;
  const parts: { label: string; value: number; tone: Tone }[] = [
    { label: "High risk", value: n("HIGH"), tone: "bad" }, { label: "Watch", value: n("MEDIUM"), tone: "warn" }, { label: "Normal", value: n("LOW"), tone: "blue" }];
  const scored = parts.reduce((s, p) => s + p.value, 0);
  const ok = scored ? Math.round((n("LOW") / scored) * 100) : 0;
  return (
    <div className="panel fleet">
      <CardHead title="Fleet risk" trailing={<span className="small muted">{scope ?? "All plants"}</span>} />
      <div className="fleet-donut"><Donut parts={parts} center={`${ok}%`} sub="normal" /></div>
      <div className="legend-rows">
        {parts.map((p) => (
          <div key={p.label} className="legend-row"><i className={`seg-dot seg-${p.tone}`} /><span>{p.label}</span><b className="tnum">{p.value}</b></div>
        ))}
        {machines.length > scored && <div className="legend-row muted"><i className="seg-dot" /><span>Not scored</span><b className="tnum">{machines.length - scored}</b></div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ home */
export default function Home() {
  const id = useIdentity();
  const role = id.role;
  const { data: st } = useApi<any>("/api/demo/state", 8000);
  const q = useQueue(role);
  const now = st?.sim_clock ?? "";
  const high = q.machines.filter((m: any) => m.risk === "HIGH").length;
  const focus = (q.pend ?? []).find((a) => a.gate === "PLANNER_DECISION")?.machine_id ?? q.wfs?.[0]?.machine_id ?? "P2-VMC-02";
  const scope = scopeLabel(id);
  const fleet = canView(role, "machines") && q.machines.length > 0;

  let body: ReactNode;
  if (role === "Technician") body = <TechnicianDesk />;
  else if (role === "Shift Supervisor") body = <SupervisorDesk />;
  else if (role === "Product Owner") body = <ModelHealthDesk />;
  else if (role === "IT/OT Admin") body = <SystemDesk />;
  else if (role === "Plant Head") body = <ResultsDesk role={role} />;
  else if (!q.ready) body = <PageSkeleton rows={6} />;
  else body = (
    <div className="studio">
      <div className="studio-main">
        {role === "Production Planner" ? <PlannerPanel focus={focus} now={now} />
          : role === "EHS Approver" ? <SafetyPanel now={now} />
          : role === "Procurement Manager" ? <ProcurementPanel />
          : role === "VP Manufacturing" ? <ResultsDesk role={role} />
          : <>
              <div className="grid g2 studio-pair"><RiskWatch machines={q.machines} /><SignalTrend machines={q.machines} /></div>
              <FloorMap machines={q.machines} />
              <JobsPanel title="Planned jobs" filter={(w) => !["RETURNED"].includes(w.job.status)} empty="No planned jobs yet." />
            </>}
      </div>
      <aside className="studio-rail">
        {fleet && <FleetDonut machines={q.machines} scope={scope} />}
        <Queue items={q.items} role={role} />
      </aside>
    </div>
  );

  return (
    <>
      <div className="greeting">
        <h1>{greeting(now)}, <span className="greeting-role"><Swap k={role} inline>{role}</Swap></span></h1>
        <div className="sub">Welcome back · {ROLE_INFO[role].desk}{scope ? ` · ${scope}` : ""}</div>
      </div>
      <Hero role={role} items={q.items} stats={
        <div className="hero-stats">
          <span>Sim clock <b><Swap k={now} inline>{now ? fmtTs(now) : "–"}</Swap></b></span>
          {canView(role, "machines") && <span className={high ? "alarm" : ""}><b><Swap k={high} inline>{high}</Swap></b> at high risk{scope ? " in your plant" : ""}</span>}
          {canView(role, "approvals") && <span><b><Swap k={q.items.filter((i) => i.mine).length} inline>{q.items.filter((i) => i.mine).length}</Swap></b> waiting on you</span>}
          <span className={st?.runtime?.plant2_offline ? "alarm" : st?.runtime ? "ok" : ""}>Plant 2 <b>{st?.runtime?.plant2_offline ? "offline · edge" : st?.runtime ? "online" : "–"}</b></span>
        </div>} />
      <Swap k={`d${role}`}>{body}</Swap>
    </>
  );
}
