import { ReactNode, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Role, api, fmtTs, inr, useApi, useIdentity } from "../api";
import { MACHINE_GLYPH, Play, RefreshCw } from "../components/icons";
import { useToast } from "../components/overlays";
import { Badge, CardHead, Empty, PLANT_WORDS, PageHead, PageSkeleton } from "../components/ui";
import { ShiftTimeline } from "../components/viz";
import { Swap } from "../components/motion";

const DESK: Record<Role, string> = {
  "Maintenance Manager": "Maintenance desk", Planner: "Planning desk", EHS: "Safety desk", "Procurement Manager": "Procurement desk",
  "VP Manufacturing": "Plant overview", Technician: "Shop floor", Admin: "Plant overview",
};
const ROLE_GATES: Record<Role, string[]> = {
  "Maintenance Manager": ["LOW_CONFIDENCE_REVIEW", "HUMAN_DIAGNOSIS", "WORK_ORDER_RELEASE"],
  Planner: ["PLANNER_DECISION"], EHS: ["SAFETY_APPROVAL", "EHS_ESCALATION", "NO_VALID_SOP_ESCALATION"], "Procurement Manager": ["PR_APPROVAL"],
  "VP Manufacturing": ["P1_OVERRIDE"], Technician: [], Admin: [],
};
const OWNS_FLEET: Role[] = ["Maintenance Manager", "Admin"];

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
      {mine.length ? mine.map((i) => <QueueRow key={i.key} i={i} />) : <Empty>Nothing waiting on you. Items for other teams are listed below.</Empty>}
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

function FloorMap({ machines }: { machines: any[] }) {
  const plants = useMemo(() => {
    const by: Record<string, { name: string; lines: Record<string, any[]> }> = {};
    for (const m of machines) {
      const p = (by[m.plant] ??= { name: m.plant_name, lines: {} });
      (p.lines[m.line] ??= []).push(m);
    }
    return Object.entries(by).sort();
  }, [machines]);
  return (
    <div className="panel">
      <CardHead title="Plant floor" trailing={<span className="small muted">Grey = normal · coloured edge = needs attention · outlined = outside pilot</span>} />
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
    </div>
  );
}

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
            <tr key={w.workflow_id}><td className="id">{w.cmms_id}</td><td className="id">{w.machine_id}</td><td className="tnum">{fmtTs(w.scheduled)}</td><td><Badge s={w.workflow_status} /></td></tr>))}</tbody></table>
        {!(wos?.work_orders ?? []).some((w: any) => w.scheduled) && <Empty>No windows booked yet.</Empty>}
      </div>
    </>
  );
}

function SafetyPanel({ now }: { now: string }) {
  const { data: s } = useApi<any>("/api/settings");
  const { data: refusals } = useApi<any[]>("/api/audit?q=refused&limit=8", 15000);
  const nowT = new Date(now).getTime();
  const sops = (s?.documents ?? []).filter((d: any) => d.doc_type === "SOP" && d.status === "APPROVED" && d.approval_date)
    .map((d: any) => { const exp = new Date(d.approval_date); exp.setMonth(exp.getMonth() + 12); return { ...d, days: Math.floor((exp.getTime() - nowT) / 86400e3), exp }; })
    .sort((a: any, b: any) => a.days - b.days);
  return (
    <>
      <div className="panel tight">
        <CardHead title="SOP validity · 12-month rule" trailing={<span className="small muted">at sim {fmtTs(now)}</span>} />
        <table><thead><tr><th>SOP</th><th>Approved</th><th>Valid until</th><th className="num">Days left</th></tr></thead>
          <tbody>{sops.map((d: any) => (
            <tr key={d.doc_id + d.version}><td><span className="id">{d.doc_id} v{d.version}</span><div className="small muted">{d.title.replace(d.doc_id, "").trim()}</div></td>
              <td className="tnum small">{d.approval_date}</td><td className="tnum small">{d.exp.toISOString().slice(0, 10)}</td>
              <td className="num">{d.days < 0 ? <Badge s="Expired" t="bad" raw /> : d.days < 60 ? <Badge s={`${d.days}`} t="warn" raw /> : d.days}</td></tr>))}</tbody></table>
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

export default function Home() {
  const { role } = useIdentity();
  const nav = useNavigate();
  const toast = useToast();
  const { data: ms } = useApi<any>("/api/machines", 10000);
  const { data: pend } = useApi<any[]>("/api/approvals?status=PENDING", 4000);
  const { data: wfs } = useApi<any[]>("/api/workflows", 5000);
  const { data: st } = useApi<any>("/api/demo/state", 8000);
  const { data: wos } = useApi<any>(role === "Technician" ? "/api/work-orders" : null, 10000);
  const [busy, setBusy] = useState<string | null>(null);
  const machines = ms?.machines ?? [];
  const now = st?.sim_clock ?? "";

  async function start(id: string) {
    setBusy(id);
    try { const r = await api<any>("/api/workflows", { method: "POST", body: { machine_id: id } }); toast({ tone: "ok", title: "Workflow started", detail: `${r.workflow_id} · ${id}` }); nav(`/workflows/${r.workflow_id}`); }
    catch (e) { toast({ tone: "bad", title: "Could not start", detail: (e as Error).message }); }
    finally { setBusy(null); }
  }

  const items: Item[] = [];
  for (const a of pend ?? []) {
    const mine = role === "Admin" || ROLE_GATES[role].includes(a.gate);
    items.push({ key: a.approval_id, tone: a.kind === "escalation" ? "bad" : "warn", mine, order: a.kind === "escalation" ? 0 : 1,
      title: <>{a.gate_label} · <span className="id">{a.machine_id}</span></>, meta: <>{a.required_role} · {age(a.requested_at)} ago · {a.reason}</>,
      action: <Link to={a.workflow_id.startsWith("MW-") ? `/workflows/${a.workflow_id}` : "/approvals"}><button className={mine ? "primary" : ""}>{mine ? "Decide" : "View"}</button></Link> });
  }
  for (const m of machines.filter((m: any) => m.risk === "HIGH" && !m.active_workflow)) {
    const mine = OWNS_FLEET.includes(role);
    items.push({ key: `risk-${m.machine_id}`, tone: "bad", mine, order: 0,
      title: <>High risk, no work started · <span className="id">{m.machine_id}</span></>,
      meta: <>{m.model} · failure window {m.predicted_failure_window ?? "–"} · {(m.main_signals ?? []).map((x: string) => x.replace(/_/g, " ")).join(", ")}</>,
      action: mine ? <button className="primary" disabled={busy === m.machine_id} onClick={() => start(m.machine_id)}>{busy === m.machine_id ? <RefreshCw size={14} className="spin" /> : <Play size={14} />} Start</button>
        : <Link to={`/machines/${m.machine_id}`}><button>View</button></Link> });
  }
  for (const w of (wfs ?? []).filter((w: any) => ["HELD_DEPENDENCY", "QUEUED_OFFLINE"].includes(w.status))) {
    items.push({ key: `wf-${w.workflow_id}`, tone: "warn", mine: OWNS_FLEET.includes(role), order: 2,
      title: <>{PLANT_WORDS[w.status]} · <span className="id">{w.machine_id}</span></>, meta: w.waiting_reason,
      action: <Link to={`/workflows/${w.workflow_id}`}><button>Open</button></Link> });
  }
  for (const m of machines.filter((m: any) => (m.data_quality?.issues ?? []).some((x: string) => ["STALE_FEED", "FROZEN_SENSOR"].includes(x)))) {
    items.push({ key: `dq-${m.machine_id}`, tone: "warn", mine: OWNS_FLEET.includes(role), order: 3,
      title: <>Sensor feed not trustworthy · <span className="id">{m.machine_id}</span></>, meta: m.data_quality.issues.join(", ").toLowerCase().replace(/_/g, " "),
      action: <Link to={`/machines/${m.machine_id}`}><button>Check</button></Link> });
  }
  if (role === "Technician") for (const w of (wos?.work_orders ?? []).filter((w: any) => ["RELEASED", "SCHEDULED"].includes(w.status))) {
    items.push({ key: `wo-${w.workflow_id}`, tone: "", mine: true, order: 1,
      title: <>{w.cmms_id} · <span className="id">{w.machine_id}</span> · {w.draft.failure_mode.replace(/_/g, " ").toLowerCase()}</>,
      meta: <>{w.scheduled ? `Window ${fmtTs(w.scheduled)}` : "Released"} · {w.draft.estimated_duration_hours} h · SOP {w.draft.sop_references[0]?.doc_id}</>,
      action: <Link to={`/technician?machine=${w.machine_id}`}><button className="primary">Procedure</button></Link> });
  }
  items.sort((a, b) => Number(b.mine) - Number(a.mine) || a.order - b.order);

  const high = machines.filter((m: any) => m.risk === "HIGH").length;
  const focus = (pend ?? []).find((a) => a.gate === "PLANNER_DECISION")?.machine_id ?? wfs?.[0]?.machine_id ?? "P2-VMC-02";
  const ready = !!ms && !!pend && !!wfs;

  return (
    <>
      <PageHead title={DESK[role]} />
      <div className="status-line">
        <span>Sim clock <b><Swap k={now} inline>{now ? fmtTs(now) : "–"}</Swap></b></span>
        <span className={high ? "alarm" : ""}><b><Swap k={high} inline>{high}</Swap></b> machine{high === 1 ? "" : "s"} at high risk</span>
        <span><b><Swap k={items.filter((i) => i.mine).length} inline>{items.filter((i) => i.mine).length}</Swap></b> waiting on you</span>
        <span>Plant 2 <b>{st?.runtime?.plant2_offline ? "offline · edge" : "online"}</b></span>
      </div>
      <Swap k={ready ? `d${role}` : "l"}>
        {!ready ? <PageSkeleton rows={6} /> : (
          <div className="grid g-side home">
            <div>
              {role === "Planner" ? <PlannerPanel focus={focus} now={now} />
                : role === "EHS" ? <SafetyPanel now={now} />
                : role === "Procurement Manager" ? <ProcurementPanel />
                : <FloorMap machines={machines} />}
            </div>
            <Queue items={items} role={role} />
          </div>
        )}
      </Swap>
    </>
  );
}
