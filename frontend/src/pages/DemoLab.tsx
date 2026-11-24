import { ViewLink } from "../components/ViewLink";
import { AnimatePresence, motion } from "framer-motion";
import { AlertOctagon, Clock, CloudOff, Database, FlaskConical, Lock, Play, RotateCcw, ServerCrash, ShieldAlert, Snowflake, Timer, Trash2, Waves } from "../components/icons";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, fmtTs, useApi, useIdentity } from "../api";
import { Segmented } from "../components/controls";
import { Swap } from "../components/motion";
import { useConfirm, useToast } from "../components/overlays";
import { Badge, CardHead, Empty, Notice, PageHead, PageSkeleton } from "../components/ui";
import { spring } from "../design/motion";

export default function DemoLab() {
  const id = useIdentity();
  const toast = useToast();
  const confirm = useConfirm();
  const { data: st, reload } = useApi<any>("/api/demo/state", 4000);
  const { data: q, reload: reloadQ } = useApi<any>("/api/queue", 4000);
  const [clock, setClock] = useState("");
  const [chaos, setChaos] = useState<any>({ timeout_rate: 0, error_rate: 0, latency_ms: 0, target_prefixes: "", stale_feed_machines: "" });
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (st?.chaos) setChaos({ ...st.chaos, target_prefixes: (st.chaos.target_prefixes || []).join(","), stale_feed_machines: (st.chaos.stale_feed_machines || []).join(",") });
    if (st?.sim_clock && !clock) setClock(st.sim_clock.slice(0, 16));
  }, [st]);
  const isAdmin = id.role === "Product Owner" || id.role === "IT/OT Admin";
  const isOwner = id.role === "Product Owner";

  async function call(key: string, path: string, body: unknown, title: string, detail?: string) {
    setBusy(key);
    try { await api<any>(path, { method: "POST", body }); toast({ tone: "ok", title, detail }); reload(); reloadQ(); }
    catch (e) { toast({ tone: "bad", title: "Request refused", detail: (e as Error).message }); }
    finally { setBusy(null); }
  }
  const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

  async function resetAll() {
    const ok = await confirm({ title: "Reset everything?", body: "Resets the mock enterprise systems (clock, chaos, work orders, stock, purchase requisitions) and clears every workflow, approval and trace event in this app. This cannot be undone.",
      confirmLabel: "Reset everything", tone: "danger", icon: <span className="icon-chip" style={{ ["--c" as any]: "var(--red)", width: 40, height: 40, borderRadius: 12 }}><Trash2 size={20} /></span> });
    if (ok) call("reset", "/api/demo/reset", undefined, "Everything reset", "Clock back to Sat 14 Nov 2026 08:00 IST");
  }

  const faultBtn = (k: "ml_down" | "rag_down", label: string, Icon: any) => {
    const on = !!st?.app_faults?.[k];
    return (
      <button className={on ? "danger" : ""} disabled={!isAdmin || busy === k} onClick={() => call(k, "/api/demo/chaos", { [k]: !on }, `${label} ${on ? "restored" : "taken down"}`)}>
        <Icon size={14} /> {label} · <Swap k={String(on)} inline>{on ? "down" : "up"}</Swap>
      </button>
    );
  };

  return (
    <>
      <PageHead title="Failure Lab" sub="Failure drills for the Product Owner and IT/OT Admin. Active conditions always show in the red banner, so a failure is never mistaken for normal behaviour." />
      <Notice tone="warn" icon={Lock} show={!isAdmin}>Only the Product Owner or IT/OT Admin can run drills — the server rejects other roles.</Notice>
      <Notice tone="info" icon={Lock} show={isAdmin && !isOwner}>The curveball rules are business rules: only the Product Owner can switch them.</Notice>
      <Swap k={st ? "d" : "l"}>
        {!st ? <PageSkeleton rows={6} /> : (
          <div>
            <div className="panel" style={{ marginBottom: 16 }}>
              <CardHead title="Curveball rules" icon={ShieldAlert} color={st.curveball === "OFF" ? "var(--red)" : "var(--green)"}
                trailing={<>
                  {!isOwner && <span className="lock-note"><Lock size={13} />Product Owner only</span>}
                  <Segmented label="Curveball rules" value={st.curveball ?? "ON"} disabled={!isOwner || busy === "cb"}
                    title={isOwner ? undefined : `Only the Product Owner can switch the curveball rules. You are signed in as ${id.role}.`}
                    onChange={(v: string) => v !== st.curveball && call("cb", "/api/demo/curveball", { enabled: v === "ON" }, `Curveball rules ${v}`, v === "OFF" ? "Pre-curveball baseline — for comparison only" : "All curveball rules enforced")}
                    options={[["ON", "On · enforced"], ["OFF", "Off · baseline"]]} />
                </>} />
              <div className="grid g3" style={{ gap: 8 }}>
                {(st.curveball_rules ?? []).map((r: string) => (
                  <div key={r} className="check"><Badge s={st.curveball === "OFF" ? "Off" : "On"} t={st.curveball === "OFF" ? "bad" : "ok"} raw /> {r}</div>
                ))}
              </div>
              <div className="small muted" style={{ marginTop: 8 }}>
                Off reproduces the build before the case-brief curveball so the same test cases can be run both ways. R3's retrieval has these rules built in, so Off also switches diagnosis and the Technician Assistant to the R4 stub. Every change is audited; Off shows in the red banner.
              </div>
            </div>
            <div className="grid g2">
              <div className="panel tight">
                <CardHead title="Replay scenarios" icon={Play} trailing={<span className="small muted">Presets move clock and chaos only — results are computed live</span>} />
                <table>
                  <tbody>{Object.entries(st.scenarios).map(([k, s]: any) => (
                    <tr key={k}>
                      <td style={{ width: 36 }}><span className="icon-chip" style={{ fontWeight: 700, fontSize: 12 }}>{k}</span></td>
                      <td><b style={{ fontWeight: 600 }}>{s.title}</b><div className="small muted">{s.notes}</div>
                        <div className="small" style={{ marginTop: 2 }}><ViewLink className="id" to={`/machines/${s.machine_id}`}>{s.machine_id}</ViewLink> · {fmtTs(s.sim_clock)}{s.requested_start && <> · requested start <span className="tnum">{fmtTs(s.requested_start)}</span></>}</div></td>
                      <td style={{ width: 90 }}><button className="primary" disabled={!isAdmin || busy === `sc${k}`} onClick={() => call(`sc${k}`, `/api/demo/scenario/${k}`, undefined, `Scenario ${k} loaded`, `Open ${s.machine_id} and start the workflow`)}>Load</button></td>
                    </tr>))}</tbody>
                </table>
              </div>
              <div className="panel">
                <CardHead title="Simulation clock" icon={Clock} />
                <div className="row">
                  <input type="datetime-local" value={clock} onChange={(e) => setClock(e.target.value)} aria-label="Simulation clock" />
                  <button className="primary" disabled={!isAdmin || busy === "clock"} onClick={() => call("clock", "/api/demo/clock", { sim_clock: `${clock}:00+05:30` }, "Clock moved", "Fleet rescan started")}>Set IST</button>
                  <button disabled={!isAdmin} onClick={() => { setClock("2026-11-14T08:00"); call("clock", "/api/demo/clock", { sim_clock: "2026-11-14T08:00:00+05:30" }, "Clock reset to default now"); }}>Default now</button>
                </div>
                <div className="small muted" style={{ marginTop: 6 }}>Now: <Swap k={st.sim_clock} inline>{fmtTs(st.sim_clock)}</Swap>. Drives Historian visibility, SOP 12-month validity, weekend Plant 2 link and schedules.</div>
                <div className="sep" />
                <CardHead title="Plant 2 cloud link" icon={CloudOff} color="var(--orange)" />
                <Segmented label="Plant 2 cloud link" value={st.chaos?.plant2_cloud ?? "online"} onChange={(m: string) => isAdmin && call("p2", "/api/demo/chaos", { plant2_cloud: m }, `Plant 2 link ${m}`)}
                  options={[["online", "Online"], ["offline", "Offline"], ["weekend", "Weekend only"]]} />
                <div className="sep" />
                <CardHead title="App-level faults" icon={AlertOctagon} color="var(--red)" />
                <div className="row">{faultBtn("ml_down", "ML adapter", Waves)}{faultBtn("rag_down", "RAG adapter", Database)}</div>
                <div className="sep" />
                <button className="danger" disabled={!isAdmin} onClick={resetAll}><RotateCcw size={14} /> Reset everything…</button>
              </div>
            </div>
            <div className="grid g2" style={{ marginTop: 16 }}>
              <div className="panel">
                <CardHead title="Mock API chaos" icon={ServerCrash} color="var(--red)" />
                <div className="grid g2" style={{ gap: 12 }}>
                  <label className="small muted">Timeout rate · hangs 8 s then 504<input type="number" step="0.05" min={0} max={1} value={chaos.timeout_rate} onChange={(e) => setChaos({ ...chaos, timeout_rate: Number(e.target.value) })} style={{ display: "block", width: "100%", marginTop: 4 }} /></label>
                  <label className="small muted">Error rate · HTTP 500<input type="number" step="0.05" min={0} max={1} value={chaos.error_rate} onChange={(e) => setChaos({ ...chaos, error_rate: Number(e.target.value) })} style={{ display: "block", width: "100%", marginTop: 4 }} /></label>
                  <label className="small muted">Artificial latency (ms)<input type="number" step="100" min={0} max={10000} value={chaos.latency_ms} onChange={(e) => setChaos({ ...chaos, latency_ms: Number(e.target.value) })} style={{ display: "block", width: "100%", marginTop: 4 }} /></label>
                  <label className="small muted">Target services (prefixes)<input placeholder="/suppliers,/cmms" value={chaos.target_prefixes} onChange={(e) => setChaos({ ...chaos, target_prefixes: e.target.value })} style={{ display: "block", width: "100%", marginTop: 4 }} /></label>
                  <label className="small muted">Frozen sensor feeds (machines)<input placeholder="P1-VMC-04" value={chaos.stale_feed_machines} onChange={(e) => setChaos({ ...chaos, stale_feed_machines: e.target.value })} style={{ display: "block", width: "100%", marginTop: 4 }} /></label>
                </div>
                <div className="row" style={{ marginTop: 14 }}>
                  <button className="primary" disabled={!isAdmin} onClick={() => call("chaos", "/api/demo/chaos", { timeout_rate: chaos.timeout_rate, error_rate: chaos.error_rate, latency_ms: chaos.latency_ms, target_prefixes: list(chaos.target_prefixes), stale_feed_machines: list(chaos.stale_feed_machines) }, "Chaos applied")}><Snowflake size={14} /> Apply</button>
                  <button disabled={!isAdmin} onClick={() => call("chaos", "/api/demo/chaos", { timeout_rate: 0, error_rate: 0, latency_ms: 0, target_prefixes: [], stale_feed_machines: [] }, "Chaos cleared")}>Clear</button>
                  <button disabled={!isAdmin} onClick={() => call("chaos", "/api/demo/chaos", { error_rate: 1, target_prefixes: ["/suppliers"] }, "Supplier API down")}><Timer size={14} /> Supplier down</button>
                  <button disabled={!isAdmin} onClick={() => call("chaos", "/api/demo/chaos", { error_rate: 1, target_prefixes: ["/cmms"] }, "CMMS down")}><ServerCrash size={14} /> CMMS down</button>
                </div>
                <div className="sep" />
                <h3>Active conditions</h3>
                <div className="row">
                  <AnimatePresence initial={false} mode="popLayout">
                    {st.active_conditions.length ? st.active_conditions.map((c: string) => (
                      <motion.span key={c} layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={spring}><Badge s={c} t="bad" raw /></motion.span>
                    )) : <motion.span key="none" className="small muted" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>None — normal operation</motion.span>}
                  </AnimatePresence>
                </div>
              </div>
              <div className="panel tight">
                <CardHead title="Offline and deferred queue" icon={FlaskConical}
                  trailing={<button disabled={busy === "q"} onClick={() => call("q", "/api/queue/process", undefined, "Queue processed")}><RotateCcw size={14} /> Process now</button>} />
                <div className="small muted" style={{ padding: "0 20px 8px" }}>Poller: enterprise APIs {q?.runtime?.mock_api ?? "–"} · Plant 2 {q?.runtime?.plant2_offline ? "offline" : "online"} · last poll {fmtTs(q?.runtime?.last_poll).slice(11)}</div>
                <table>
                  <thead><tr><th>Queue</th><th>Workflow</th><th>Action</th><th>Status</th><th>Reason</th></tr></thead>
                  <tbody>{(q?.items ?? []).slice().reverse().slice(0, 30).map((i: any) => (
                    <tr key={i.queue_id}><td className="id small">{i.queue_id}</td><td className="id small"><Link to={`/workflows/${i.workflow_id}`}>{i.workflow_id}</Link></td><td className="small">{i.kind.replace(/_/g, " ").toLowerCase()} · <span className="id">{i.action_type}</span></td><td><Badge s={i.status} /></td><td className="small muted">{i.reason}</td></tr>))}</tbody>
                </table>
                {!(q?.items ?? []).length && <Empty icon={FlaskConical}>The queue is empty.</Empty>}
              </div>
            </div>
          </div>
        )}
      </Swap>
    </>
  );
}
