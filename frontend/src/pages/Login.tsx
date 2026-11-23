import { motion } from "framer-motion";
import { useState } from "react";
import { setIdentity } from "../api";
import { Segmented } from "../components/controls";
import { Activity, Briefcase, CalendarClock, Factory, HardHat, IconType, Lock, Server, ShoppingCart, UserCheck, UserCog, Wrench } from "../components/icons";
import { LogoMark } from "../components/Logo";
import { ease } from "../design/motion";
import { PLANT_SCOPED, ROLES, ROLE_GROUPS, ROLE_INFO, Role } from "../roles";

export const ROLE_ICON: Record<Role, IconType> = {
  Technician: Wrench, "Shift Supervisor": UserCheck, "Maintenance Manager": UserCog, "Production Planner": CalendarClock,
  "Procurement Manager": ShoppingCart, "EHS Approver": HardHat, "VP Manufacturing": Briefcase, "Plant Head": Factory,
  "Product Owner": Activity, "IT/OT Admin": Server,
};

const PLANTS: [string, string][] = [["P1", "Plant 1"], ["P2", "Plant 2"], ["P3", "Plant 3"]];

/** Demo sign-in: one button per role, no ID or password. Capstone role simulation, not production IAM. */
export default function Login() {
  const [plant, setPlant] = useState("P2");
  const [crew, setCrew] = useState("A");
  const [leaving, setLeaving] = useState<Role | null>(null);

  function signIn(role: Role) {
    const scoped = PLANT_SCOPED.includes(role);
    const handle = ROLE_INFO[role].handle + (scoped ? `.${plant.toLowerCase()}${role === "Technician" ? crew.toLowerCase() : ""}` : "");
    setLeaving(role);
    // let the chosen card acknowledge the press before the app slides in
    window.setTimeout(() => setIdentity({ role, user: handle, plant: scoped ? plant : null, crew: role === "Technician" ? crew : null }), 220);
  }

  let i = 0;
  return (
    <motion.div className="login" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 0.985 }} transition={{ duration: 0.28, ease: ease.out }}>
      <div className="login-inner">
        <header className="login-head">
          <LogoMark size={44} />
          <div>
            <h1>Sign in to Vantara Maintenance</h1>
            <p>Choose your role. No ID or password in this demo — the server still enforces what each role can see and do.</p>
          </div>
        </header>

        <div className="login-scope">
          <div>
            <span className="login-scope-label">Your plant</span>
            <Segmented label="Your plant" value={plant} onChange={setPlant} options={PLANTS} />
          </div>
          <div>
            <span className="login-scope-label">Technician crew</span>
            <Segmented label="Technician crew" value={crew} onChange={setCrew} options={[["A", "Crew A"], ["B", "Crew B"]]} />
          </div>
          <span className="small muted">Plant applies to technicians, shift supervisors and maintenance managers. Other roles cover all plants.</span>
        </div>

        {ROLE_GROUPS.map((g) => (
          <section key={g} className="login-group" aria-labelledby={`grp-${g}`}>
            <h2 id={`grp-${g}`}>{g}</h2>
            <div className="login-grid">
              {ROLES.filter((r) => ROLE_INFO[r].group === g).map((r) => {
                const info = ROLE_INFO[r], Icon = ROLE_ICON[r], scoped = PLANT_SCOPED.includes(r);
                const n = i++;
                return (
                  <motion.button key={r} type="button" className={`login-card ${leaving === r ? "chosen" : ""}`} onClick={() => signIn(r)} disabled={!!leaving}
                    initial={{ opacity: 0, y: 10 }} animate={{ opacity: leaving && leaving !== r ? 0.35 : 1, y: 0 }}
                    transition={{ duration: 0.32, ease: ease.out, delay: leaving ? 0 : 0.04 + n * 0.025 }}
                    aria-label={`Sign in as ${r}${scoped ? ` for ${plant}` : ""}`}>
                    <span className="login-card-top">
                      <Icon size={20} />
                      <b>{r}</b>
                      {scoped && <span className="login-tag">{r === "Technician" ? `${plant} · crew ${crew}` : plant}</span>}
                    </span>
                    <span className="login-who">{info.who}</span>
                    <span className="login-line"><i>Sees</i>{info.sees}</span>
                    <span className="login-line"><i>Does</i>{info.does}</span>
                    <span className="login-line cant"><i>Can't</i>{info.cant}</span>
                  </motion.button>
                );
              })}
            </div>
          </section>
        ))}

        <footer className="login-foot"><Lock size={13} /> Capstone role simulation — not production identity and access management. Every decision is checked by the server and written to the audit trail.</footer>
      </div>
    </motion.div>
  );
}
