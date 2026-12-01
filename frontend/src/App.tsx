import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "framer-motion";
import {
  Activity, AlertOctagon, Boxes, CalendarClock, Check, ClipboardList, Clock, Factory, FileText, FlaskConical, HardHat, LayoutGrid, IconType,
  Radio, ScrollText, Server, Settings2, ShieldCheck, ShoppingCart, Wrench, Workflow, ChevronDown, Lock, LogOut, VolumeMute, VolumeUp,
} from "./components/icons";
import { ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { PLANTS, fmtTs, scopeLabel, setIdentity, signOut, useApi, useIdentity, useSession, withScope } from "./api";
import { PERSONAS, PLANT_SCOPED, ROLE_GATES, ROLE_INFO, Role, View, canView, viewForPath } from "./roles";
import { Segmented } from "./components/controls";
import { Avatar } from "./components/Avatar";
import { Wordmark } from "./components/Logo";
import { BladeArt } from "./components/Art";
import { Page, Presence, Swap } from "./components/motion";
import { ConfirmProvider, Popover, ToastProvider } from "./components/overlays";
import { ErrorBoundary } from "./components/ui";
import { spring } from "./design/motion";
import AgentManager from "./pages/AgentManager";
import Approvals from "./pages/Approvals";
import Audit from "./pages/Audit";
import DemoLab from "./pages/DemoLab";
import MachineDetail from "./pages/MachineDetail";
import Machines from "./pages/Machines";
import Observability from "./pages/Observability";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Knowledge from "./pages/Knowledge";
import { sfx } from "./sfx";
import Planning from "./pages/Planning";
import Procurement from "./pages/Procurement";
import Settings from "./pages/Settings";
import Spares from "./pages/Spares";
import Technician from "./pages/Technician";
import WorkflowDetail from "./pages/WorkflowDetail";
import Workflows from "./pages/Workflows";
import WorkOrders from "./pages/WorkOrders";

const NAV: { section: string; items: [string, string, IconType][] }[] = [
  { section: "Operate", items: [["/", "Home", LayoutGrid], ["/machines", "Machines", Factory], ["/workflows", "Workflows", Workflow], ["/approvals", "Approvals", ShieldCheck]] },
  { section: "Plan & supply", items: [["/planning", "Planning", CalendarClock], ["/work-orders", "Work Orders", ClipboardList], ["/spares", "Spares & Inventory", Boxes], ["/procurement", "Procurement", ShoppingCart]] },
  { section: "Shop floor", items: [["/technician", "Technician Assistant", Wrench]] },
  { section: "Trust", items: [["/agent-manager", "Agent Manager", ShieldCheck], ["/observability", "Observability", Activity], ["/audit", "Audit Trail", ScrollText]] },
  { section: "Knowledge", items: [["/knowledge", "Knowledge & RAG", FileText]] },
  { section: "Admin", items: [["/demo", "Failure Lab", FlaskConical], ["/settings", "Settings", Settings2]] },
];


function isActive(path: string, to: string) {
  return to === "/" ? path === "/" : path === to || path.startsWith(to + "/");
}

function Sidebar({ pending }: { pending: number }) {
  const loc = useLocation();
  const { role } = useIdentity();
  const nav = NAV.map((g) => ({ ...g, items: g.items.filter(([to]) => canView(role, viewForPath(to))) })).filter((g) => g.items.length);
  return (
    <aside className="sidebar">
      <Wordmark />
      <LayoutGroup id="nav">
        <nav aria-label="Primary">
          {nav.map((g) => (
            <div key={g.section}>
              <div className="nav-section">{g.section}</div>
              {g.items.map(([to, label, Icon]) => {
                const active = isActive(loc.pathname, to);
                return (
                  <NavLink key={to} to={to} end={to === "/"} className={`nav-item ${active ? "active" : ""}`} aria-current={active ? "page" : undefined} title={label}>
                    <span className="nav-hover" />
                    {active && <motion.span layoutId="nav-pill" className="nav-pill" transition={spring} />}
                    <Icon size={18} strokeWidth={1.75} />
                    <span className="label">{label}</span>
                    {to === "/approvals" && (
                      <AnimatePresence>
                        {pending > 0 && (
                          <motion.span className="nav-count" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.6 }} transition={spring}>
                            <Swap k={pending} inline>{pending}</Swap>
                          </motion.span>
                        )}
                      </AnimatePresence>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>
      </LayoutGroup>
      <div className="sidebar-card">
        <b>Advisory only</b>
        <span>Never controls a machine. Every write is approved and audited.</span>
        <BladeArt className="sidebar-art" />
        {canView(role, "audit") && <Link to="/audit" className="sidebar-card-cta"><button className="primary"><ShieldCheck size={14} />Audit trail</button></Link>}
      </div>
    </aside>
  );
}

function RoleMenu() {
  const id = useIdentity();
  const [open, setOpen] = useState(false);
  const persona = PERSONAS[id.role];
  const scope = scopeLabel(id);
  return (
    <div style={{ position: "relative" }}>
      <button className="role-trigger" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Avatar role={id.role} size={28} />
        <span className="who"><b><Swap k={id.role} inline>{id.role}</Swap></b><span>{scope ?? "All plants"}</span></span>
        <ChevronDown size={14} color="var(--label-3)" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} width={300}>
        <div className="menu-caption">Signed in as (demo sign-in, not production IAM). The server enforces every rule.</div>
        <div style={{ padding: "4px 10px 8px" }}>
          <div className="row" style={{ gap: 10, flexWrap: "nowrap" }}><Avatar role={id.role} size={40} /><div><div style={{ fontWeight: 600 }}>{id.role}</div><div className="small muted">{scope ?? "All plants"} · {persona.blurb}</div></div></div>
          <div className="small" style={{ marginTop: 10 }}><b>Can do:</b> {ROLE_INFO[id.role].does}</div>
          <div className="small muted"><b>Can't:</b> {ROLE_INFO[id.role].cant}</div>
        </div>
        <div style={{ padding: "0 6px 6px" }}>
          <label className="small muted" htmlFor="who-name" style={{ padding: "0 4px" }}>Name shown in the audit trail</label>
          <input id="who-name" style={{ width: "100%" }} value={id.user} onChange={(e) => setIdentity({ ...id, user: e.target.value })} />
        </div>
        <div className="menu-sep" />
        <div role="menu">
          <button role="menuitem" className="menu-item" onClick={() => { setOpen(false); signOut(); }}><LogOut size={15} color="var(--label-2)" />Switch role / sign out</button>
        </div>
      </Popover>
    </div>
  );
}

/** Page guard: the role list decides which pages open. The backend refuses the same views. */
function Guard({ view, children }: { view: View; children: ReactNode }) {
  const { role } = useIdentity();
  if (canView(role, view)) return <>{children}</>;
  return (
    <div className="restricted">
      <Lock size={28} color="var(--label-2)" />
      <h2 style={{ margin: 0 }}>Not available to {role}</h2>
      <p className="muted" style={{ margin: 0 }}>{ROLE_INFO[role].who} see: {ROLE_INFO[role].sees.charAt(0).toLowerCase() + ROLE_INFO[role].sees.slice(1)}. This page is outside that, and the server refuses its data too.</p>
      <Link to="/"><button className="primary">Go to {ROLE_INFO[role].desk}</button></Link>
    </div>
  );
}

function SoundToggle() {
  const on = useSyncExternalStore(sfx.subscribe, () => sfx.enabled);
  return (
    <button className="sfx-toggle" aria-pressed={on} aria-label={on ? "Sound cues on - mute" : "Sound cues muted - turn on"} title={on ? "Mute sound cues" : "Turn sound cues on"}
      onClick={() => sfx.setEnabled(!on)}>
      {on ? <VolumeUp size={16} /> : <VolumeMute size={16} />}
    </button>
  );
}

function Toolbar() {
  const id = useIdentity();
  const { data: st } = useApi<any>("/api/demo/state", 5000);
  const clock = st?.sim_clock;
  const day = clock ? new Date(clock).toLocaleDateString("en-GB", { weekday: "short", timeZone: "Asia/Kolkata" }) : "";
  const p2off = st?.runtime?.plant2_offline;
  const apiUp = st?.runtime?.mock_api;
  const p2 = p2off === undefined || p2off === null ? "–" : p2off ? "Offline · edge" : "Online";
  return (
    <header className="toolbar">
      <span className="chip"><Clock size={14} /><span className="chip-label opt">Sim clock</span><b><Swap k={clock ?? "-"} inline>{clock ? `${day} ${fmtTs(clock).slice(5)}` : "–"}</Swap></b></span>
      <span className={`chip live ${p2off ? "warn" : p2off === false ? "ok" : ""}`}><span className="live-dot" /><span className="chip-label keep">Plant 2</span><b><Swap k={p2} inline>{p2}</Swap></b></span>
      <span className={`chip live ${apiUp === "UP" ? "ok" : apiUp ? "bad" : ""}`} title="Enterprise APIs"><Server size={14} /><span className="chip-label keep">APIs</span><b><Swap k={apiUp ?? "-"} inline>{apiUp === "UP" ? "Up" : apiUp ?? "–"}</Swap></b></span>
      <span className="chip pilot"><Radio size={14} /><span className="chip-label">Pilot</span><b>IMM + VMC</b></span>
      <span className="spacer" />
      <ScopePicker />
      <SoundToggle />
      <RoleMenu />
    </header>
  );
}

/** Plant (plant roles) and crew (technician) picker, inside the dashboard after sign-in. */
function ScopePicker() {
  const id = useIdentity();
  if (!PLANT_SCOPED.includes(id.role)) return null;
  const plant = id.plant ?? "P2";
  const crew = id.crew ?? "A";
  const technician = id.role === "Technician";
  return (
    <div className="scope-picker">
      <Segmented label="Plant" value={plant} onChange={(p) => setIdentity(withScope(id.role, p, crew))} options={PLANTS} />
      {technician && <Segmented label="Technician crew" value={crew} onChange={(c) => setIdentity(withScope(id.role, plant, c))} options={[["A", "Crew A"], ["B", "Crew B"]]} />}
    </div>
  );
}

function ChaosBanner() {
  const { role } = useIdentity();
  const { data: st } = useApi<any>("/api/demo/state", 5000);
  const active: string[] = st?.active_conditions ?? [];
  return (
    <Presence show={active.length > 0}>
      <div className="chaos-banner" role="alert">
        <div className="chaos-inner">
          <AlertOctagon size={16} />
          <span>Failure injection active: <Swap k={active.join("|")} inline>{active.join(" · ")}</Swap> — behaviour you see may be caused by these conditions.</span>
          {canView(role, "demo") && <NavLink to="/demo">Open Failure Lab</NavLink>}
        </div>
      </div>
    </Presence>
  );
}

const ROUTES: [string, View, ReactNode][] = [
  ["/", "home", <Home />], ["/machines", "machines", <Machines />], ["/machines/:id", "machines", <MachineDetail />],
  ["/agent-manager", "agent-manager", <AgentManager />],
  ["/knowledge", "knowledge", <Knowledge />],
  ["/workflows", "workflows", <Workflows />], ["/workflows/:id", "workflows", <WorkflowDetail />], ["/planning", "planning", <Planning />],
  ["/work-orders", "work-orders", <WorkOrders />], ["/spares", "spares", <Spares />], ["/procurement", "procurement", <Procurement />],
  ["/approvals", "approvals", <Approvals />], ["/technician", "technician", <Technician />], ["/observability", "observability", <Observability />],
  ["/audit", "audit", <Audit />], ["/demo", "demo", <DemoLab />], ["/settings", "settings", <Settings />],
];

/** "Needs you" cue: one soft ping when something NEW lands in this role's own queue (not for what
    was already there at sign-in, and never more than once every 5 s). Approvers: approvals for their
    gates. Technicians: a job handed over to (or newly assigned to) their crew. Shift supervisors: a
    job ready for handover or a closed job waiting to go back into production. */
function useNeedsYouCue(role: Role, pending: any[] | null) {
  const jobRole = role === "Technician" || role === "Shift Supervisor";
  const { data: wos } = useApi<any>(jobRole ? "/api/work-orders" : null, 8000);
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    let keys: string[] | null = null;
    if (ROLE_GATES[role].length && pending) keys = pending.filter((a) => ROLE_GATES[role].includes(a.gate)).map((a) => a.approval_id);
    else if (jobRole && wos) {
      const wanted = role === "Technician" ? ["PLANNED", "HANDED_OVER"] : ["PLANNED", "CLOSED"];
      keys = (wos.work_orders ?? []).filter((w: any) => w.job && wanted.includes(w.job.status)).map((w: any) => `${w.workflow_id}:${w.job.status}`);
    }
    if (!keys) return;
    if (seen.current && keys.some((k) => !seen.current!.has(k))) sfx.needsYou();
    seen.current = new Set(keys);
  }, [role, pending, wos, jobRole]);
}

function Shell() {
  const { role } = useIdentity();
  const { data: pend } = useApi<any[]>(canView(role, "approvals") ? "/api/approvals?status=PENDING" : null, 5000);
  useNeedsYouCue(role, pend);
  const loc = useLocation();
  return (
    <motion.div className="shell" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}>
      <Sidebar pending={pend?.length ?? 0} />
      <div className="main">
        <Toolbar />
        <ChaosBanner />
        <main className="content">
          <AnimatePresence mode="wait" initial={false}>
            <Page key={loc.pathname}>
              <ErrorBoundary>
                <Routes location={loc}>
                  {ROUTES.map(([path, view, el]) => <Route key={path} path={path} element={<Guard view={view}>{el}</Guard>} />)}
                </Routes>
              </ErrorBoundary>
            </Page>
          </AnimatePresence>
        </main>
      </div>
    </motion.div>
  );
}

export default function App() {
  const session = useSession();
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <ConfirmProvider>
          <AnimatePresence mode="wait">
            {session ? <Shell key={`app-${session.role}-${session.plant ?? ""}-${session.crew ?? ""}`} /> : <Login key="login" />}
          </AnimatePresence>
        </ConfirmProvider>
      </ToastProvider>
    </MotionConfig>
  );
}
