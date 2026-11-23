import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { ROLES, Role, fmtTs, setIdentity, useApi, useIdentity } from "./api";
import { ErrorBoundary } from "./components/ui";
import Overview from "./pages/Overview";
import Machines from "./pages/Machines";
import MachineDetail from "./pages/MachineDetail";
import Workflows from "./pages/Workflows";
import WorkflowDetail from "./pages/WorkflowDetail";
import Planning from "./pages/Planning";
import WorkOrders from "./pages/WorkOrders";
import Spares from "./pages/Spares";
import Procurement from "./pages/Procurement";
import Approvals from "./pages/Approvals";
import Technician from "./pages/Technician";
import Observability from "./pages/Observability";
import Audit from "./pages/Audit";
import DemoLab from "./pages/DemoLab";
import Settings from "./pages/Settings";

const NAV: [string, string][] = [
  ["/", "Operations Overview"], ["/machines", "Machines"], ["/workflows", "Active Workflows"], ["/planning", "Maintenance Planning"],
  ["/work-orders", "Work Orders"], ["/spares", "Spares & Inventory"], ["/procurement", "Procurement"], ["/approvals", "Approvals"],
  ["/technician", "Technician Assistant"], ["/observability", "Observability"], ["/audit", "Audit Trail"], ["/demo", "Demo / Failure Lab"],
  ["/settings", "Settings / Integrations"],
];

function TopBar() {
  const id = useIdentity();
  const { data: st } = useApi<any>("/api/demo/state", 5000);
  const clock = st?.sim_clock;
  const day = clock ? new Date(clock).toLocaleDateString("en-GB", { weekday: "short", timeZone: "Asia/Kolkata" }) : "";
  const p2off = st?.runtime?.plant2_offline;
  const api = st?.runtime?.mock_api;
  return (
    <>
      {st?.active_conditions?.length > 0 && (
        <div className="chaos-banner">
          ACTIVE FAILURE INJECTION: {st.active_conditions.join(" · ")} — behaviour you see may be caused by these conditions.
          <NavLink to="/demo">Failure Lab</NavLink>
        </div>
      )}
      <div className="topbar">
        <div className="ctx">
          <div className="item"><label>Simulation clock (IST)</label><b>{clock ? `${day} ${fmtTs(clock)}` : "–"}</b></div>
          <div className="item"><label>Plant 2 site link</label><b style={{ color: p2off ? "var(--warn)" : "var(--ok)" }}>{p2off === null || p2off === undefined ? "–" : p2off ? "OFFLINE · edge mode" : "ONLINE"}</b></div>
          <div className="item"><label>Enterprise mock APIs</label><b style={{ color: api === "UP" ? "var(--ok)" : "var(--bad)" }}>{api ?? "–"}</b></div>
          <div className="item"><label>Pilot scope</label><b>IMM + VMC · slow-wear</b></div>
        </div>
        <div className="spacer" />
        <div className="item">
          <label>Demo role <span className="demo-label">(capstone simulation — not production IAM)</span></label>
          <div className="row">
            <select value={id.role} onChange={(e) => setIdentity({ role: e.target.value as Role, user: id.user })}>
              {ROLES.map((r) => <option key={r}>{r}</option>)}
            </select>
            <input style={{ width: 120 }} value={id.user} onChange={(e) => setIdentity({ role: id.role, user: e.target.value })} aria-label="Your name" />
          </div>
        </div>
      </div>
    </>
  );
}

export default function App() {
  const { data: pend } = useApi<any[]>("/api/approvals?status=PENDING", 5000);
  const loc = useLocation();
  return (
    <div className="shell">
      <nav className="nav">
        <div className="brand"><b>VANTARA COMPONENTS</b><span>Predictive Maintenance Operations</span></div>
        {NAV.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === "/"}>
            <span>{label}</span>
            {to === "/approvals" && pend && pend.length > 0 && <span className="count">{pend.length}</span>}
          </NavLink>
        ))}
        <div className="foot">Advisory system. No machine / PLC / SCADA control. All enterprise writes pass the controlled Action Layer.</div>
      </nav>
      <div className="main">
        <TopBar />
        <div className="content">
          <ErrorBoundary key={loc.pathname}>
            <Routes>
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
        </div>
      </div>
    </div>
  );
}
