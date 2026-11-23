import { AnimatePresence, LayoutGroup, MotionConfig, motion } from "framer-motion";
import {
  Activity, AlertOctagon, Boxes, CalendarClock, Check, ClipboardList, Clock, Factory, FlaskConical, HardHat, LayoutGrid, LucideIcon,
  Radio, ScrollText, Server, Settings2, ShieldCheck, ShoppingCart, UserCog, Wrench, Workflow, Briefcase, ChevronDown, Lock,
} from "lucide-react";
import { useState } from "react";
import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { ROLES, Role, fmtTs, setIdentity, useApi, useIdentity } from "./api";
import { Wordmark } from "./components/Logo";
import { Page, Presence, Swap } from "./components/motion";
import { ConfirmProvider, Popover, ToastProvider } from "./components/overlays";
import { ErrorBoundary } from "./components/ui";
import { spring } from "./design/motion";
import Approvals from "./pages/Approvals";
import Audit from "./pages/Audit";
import DemoLab from "./pages/DemoLab";
import MachineDetail from "./pages/MachineDetail";
import Machines from "./pages/Machines";
import Observability from "./pages/Observability";
import Overview from "./pages/Overview";
import Planning from "./pages/Planning";
import Procurement from "./pages/Procurement";
import Settings from "./pages/Settings";
import Spares from "./pages/Spares";
import Technician from "./pages/Technician";
import WorkflowDetail from "./pages/WorkflowDetail";
import Workflows from "./pages/Workflows";
import WorkOrders from "./pages/WorkOrders";

const NAV: { section: string; items: [string, string, LucideIcon][] }[] = [
  { section: "Operate", items: [["/", "Overview", LayoutGrid], ["/machines", "Machines", Factory], ["/workflows", "Workflows", Workflow], ["/approvals", "Approvals", ShieldCheck]] },
  { section: "Plan & supply", items: [["/planning", "Planning", CalendarClock], ["/work-orders", "Work Orders", ClipboardList], ["/spares", "Spares & Inventory", Boxes], ["/procurement", "Procurement", ShoppingCart]] },
  { section: "Shop floor", items: [["/technician", "Technician Assistant", Wrench]] },
  { section: "Trust", items: [["/observability", "Observability", Activity], ["/audit", "Audit Trail", ScrollText]] },
  { section: "Admin", items: [["/demo", "Failure Lab", FlaskConical], ["/settings", "Settings", Settings2]] },
];

export const ROLE_ICON: Record<Role, LucideIcon> = {
  "Maintenance Manager": UserCog, Planner: CalendarClock, EHS: HardHat, "Procurement Manager": ShoppingCart,
  "VP Manufacturing": Briefcase, Technician: Wrench, Admin: Lock,
};

function isActive(path: string, to: string) {
  return to === "/" ? path === "/" : path === to || path.startsWith(to + "/");
}

function Sidebar({ pending }: { pending: number }) {
  const loc = useLocation();
  return (
    <aside className="sidebar">
      <Wordmark />
      <LayoutGroup id="nav">
        <nav aria-label="Primary">
          {NAV.map((g) => (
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
      <div className="sidebar-foot"><ShieldCheck size={13} /><span>Advisory only. No machine, PLC or SCADA control. Every enterprise write passes the controlled Action Layer.</span></div>
    </aside>
  );
}

function RoleMenu() {
  const id = useIdentity();
  const [open, setOpen] = useState(false);
  const initials = id.user.split(/[.\s_-]/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
  return (
    <div style={{ position: "relative" }}>
      <button className="role-trigger" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="avatar">{initials}</span>
        <span className="who"><b><Swap k={id.role} inline>{id.role}</Swap></b><span>Demo role</span></span>
        <ChevronDown size={14} color="var(--label-3)" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} width={270}>
        <div className="menu-caption">Acting as — capstone role simulation, not production IAM. The server enforces roles on every decision.</div>
        <div style={{ padding: "4px 6px 6px" }}>
          <input style={{ width: "100%" }} value={id.user} onChange={(e) => setIdentity({ role: id.role, user: e.target.value })} aria-label="Your name" />
        </div>
        <div className="menu-sep" />
        <div role="menu">
          {ROLES.map((r) => {
            const RI = ROLE_ICON[r];
            return (
              <button key={r} role="menuitemradio" aria-checked={r === id.role} className="menu-item" onClick={() => { setIdentity({ role: r, user: id.user }); setOpen(false); }}>
                <RI size={15} color="var(--label-2)" />{r}{r === id.role && <Check size={14} className="check" />}
              </button>
            );
          })}
        </div>
      </Popover>
    </div>
  );
}

function Toolbar() {
  const { data: st } = useApi<any>("/api/demo/state", 5000);
  const clock = st?.sim_clock;
  const day = clock ? new Date(clock).toLocaleDateString("en-GB", { weekday: "short", timeZone: "Asia/Kolkata" }) : "";
  const p2off = st?.runtime?.plant2_offline;
  const apiUp = st?.runtime?.mock_api;
  const p2 = p2off === undefined || p2off === null ? "–" : p2off ? "Offline · edge" : "Online";
  return (
    <header className="toolbar">
      <span className="chip"><Clock size={14} /><span className="chip-label">Sim clock</span><b><Swap k={clock ?? "-"} inline>{clock ? `${day} ${fmtTs(clock).slice(5)}` : "–"}</Swap></b></span>
      <span className={`chip ${p2off ? "warn" : p2off === false ? "ok" : ""}`}><span className="live-dot" /><span className="chip-label">Plant 2</span><b><Swap k={p2} inline>{p2}</Swap></b></span>
      <span className={`chip ${apiUp === "UP" ? "ok" : apiUp ? "bad" : ""}`}><Server size={14} /><span className="chip-label">Enterprise APIs</span><b><Swap k={apiUp ?? "-"} inline>{apiUp === "UP" ? "Up" : apiUp ?? "–"}</Swap></b></span>
      <span className="chip"><Radio size={14} /><span className="chip-label">Pilot</span><b>IMM + VMC</b></span>
      <span className="spacer" />
      <RoleMenu />
    </header>
  );
}

function ChaosBanner() {
  const { data: st } = useApi<any>("/api/demo/state", 5000);
  const active: string[] = st?.active_conditions ?? [];
  return (
    <Presence show={active.length > 0}>
      <div className="chaos-banner" role="alert">
        <div className="chaos-inner">
          <AlertOctagon size={16} />
          <span>Failure injection active: <Swap k={active.join("|")} inline>{active.join(" · ")}</Swap> — behaviour you see may be caused by these conditions.</span>
          <NavLink to="/demo">Open Failure Lab</NavLink>
        </div>
      </div>
    </Presence>
  );
}

export default function App() {
  const { data: pend } = useApi<any[]>("/api/approvals?status=PENDING", 5000);
  const loc = useLocation();
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <ConfirmProvider>
          <div className="ambient" aria-hidden="true"><span className="a1" /><span className="a2" /><span className="a3" /><span className="a4" /></div>
          <div className="shell">
            <Sidebar pending={pend?.length ?? 0} />
            <div className="main">
              <Toolbar />
              <ChaosBanner />
              <main className="content">
                <AnimatePresence mode="wait" initial={false}>
                  <Page key={loc.pathname}>
                    <ErrorBoundary>
                      <Routes location={loc}>
                        <Route path="/" element={<Overview />} />
                        <Route path="/machines" element={<Machines />} />
                        <Route path="/machines/:id" element={<MachineDetail />} />
                        <Route path="/workflows" element={<Workflows />} />
                        <Route path="/workflows/:id" element={<WorkflowDetail />} />
                        <Route path="/planning" element={<Planning />} />
                        <Route path="/work-orders" element={<WorkOrders />} />
                        <Route path="/spares" element={<Spares />} />
                        <Route path="/procurement" element={<Procurement />} />
                        <Route path="/approvals" element={<Approvals />} />
                        <Route path="/technician" element={<Technician />} />
                        <Route path="/observability" element={<Observability />} />
                        <Route path="/audit" element={<Audit />} />
                        <Route path="/demo" element={<DemoLab />} />
                        <Route path="/settings" element={<Settings />} />
                      </Routes>
                    </ErrorBoundary>
                  </Page>
                </AnimatePresence>
              </main>
            </div>
          </div>
        </ConfirmProvider>
      </ToastProvider>
    </MotionConfig>
  );
}
