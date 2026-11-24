import { AnimatePresence, motion } from "framer-motion";
import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { setIdentity } from "../api";
import { sfx } from "../sfx";
import { Avatar } from "../components/Avatar";
import { Segmented } from "../components/controls";
import { Activity, Briefcase, CalendarClock, Factory, HardHat, IconType, Server, ShoppingCart, UserCheck, UserCog, Wrench } from "../components/icons";
import { LogoMark } from "../components/Logo";
import { ease } from "../design/motion";
import { PERSONAS, PLANT_SCOPED, ROLES, ROLE_INFO, Role } from "../roles";

export const ROLE_ICON: Record<Role, IconType> = {
  Technician: Wrench, "Shift Supervisor": UserCheck, "Maintenance Manager": UserCog, "Production Planner": CalendarClock,
  "Procurement Manager": ShoppingCart, "EHS Approver": HardHat, "VP Manufacturing": Briefcase, "Plant Head": Factory,
  "Product Owner": Activity, "IT/OT Admin": Server,
};

const PLANTS: [string, string][] = [["P1", "Plant 1 · Pune"], ["P2", "Plant 2 · Hosur"], ["P3", "Plant 3 · Manesar"]];

/** Sign-in page. Demo shortcut: pick a persona card instead of typing an ID and password (not production IAM). */
export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [plant, setPlant] = useState("P2");
  const [crew, setCrew] = useState("A");
  const [chosen, setChosen] = useState<Role | null>(null);
  // what the last switch affected, so those cards can acknowledge it (plant: 3 plant roles; crew: technician)
  const [pulse, setPulse] = useState<{ n: number; roles: Role[]; dir: 1 | -1 }>({ n: 0, roles: [], dir: 1 });
  const PLANT_ORDER = PLANTS.map(([v]) => v);
  const changePlant = (v: string) => {
    if (v === plant) return;
    setPulse((p) => ({ n: p.n + 1, roles: PLANT_SCOPED, dir: PLANT_ORDER.indexOf(v) > PLANT_ORDER.indexOf(plant) ? 1 : -1 }));
    setPlant(v);
  };
  const changeCrew = (v: string) => {
    if (v === crew) return;
    setPulse((p) => ({ n: p.n + 1, roles: ["Technician"], dir: v > crew ? 1 : -1 }));
    setCrew(v);
  };

  function signIn(role: Role) {
    const scoped = PLANT_SCOPED.includes(role);
    setChosen(role);
    sfx.signin();
    // every sign-in starts on the new role's home page, never on a page left open by the previous role
    if (location.pathname !== "/") navigate("/", { replace: true });
    window.setTimeout(() => setIdentity({ role, user: ROLE_INFO[role].handle + (scoped ? `.${plant.toLowerCase()}${role === "Technician" ? crew.toLowerCase() : ""}` : ""), plant: scoped ? plant : null, crew: role === "Technician" ? crew : null }), 240);
  }

  return (
    <motion.div className="login" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 0.985 }} transition={{ duration: 0.28, ease: ease.out }}>
      <div className="login-inner">
        <header className="login-head">
          <div className="login-brand">
            <LogoMark size={40} />
            <div><b>Vantara</b><span>Maintenance</span></div>
          </div>
          <h1>Sign in</h1>
        </header>

        <div className="login-scope" role="group" aria-label="Sign-in options">
          <label><span>Plant</span><Segmented label="Plant" value={plant} onChange={changePlant} options={PLANTS} /></label>
          <label><span>Technician crew</span><Segmented label="Technician crew" value={crew} onChange={changeCrew} options={[["A", "Crew A"], ["B", "Crew B"]]} /></label>
        </div>

        <div className="persona-grid" role="group" aria-label="Sign in as">
          {ROLES.map((r, i) => {
            const p = PERSONAS[r], Icon = ROLE_ICON[r], scoped = PLANT_SCOPED.includes(r);
            const scope = scoped ? (r === "Technician" ? `${plant} · Crew ${crew}` : plant) : "All plants";
            return (
              <motion.button key={r} type="button" className={`persona-card ${chosen === r ? "chosen" : ""}`} disabled={!!chosen} onClick={() => signIn(r)}
                initial={{ opacity: 0, y: 10 }} animate={{ opacity: chosen && chosen !== r ? 0.4 : 1, y: 0, scale: chosen === r ? 0.98 : 1 }}
                transition={{ duration: 0.3, ease: ease.out, delay: chosen ? 0 : 0.05 + i * 0.03 }}
                aria-label={`Sign in as ${r}, ${scope}`}>
                <Avatar role={r} size={64} />
                <span className="persona-name"><Icon size={14} />{r}</span>
                <span className="persona-title">{p.blurb}</span>
                <span className="persona-scope-slot">
                  <AnimatePresence initial={false} mode="popLayout" custom={pulse.dir}>
                    <motion.span key={scope} className="persona-scope" layout custom={pulse.dir}
                      variants={{
                        enter: (d: number) => ({ opacity: 0, y: 12 * d, filter: "blur(3px)" }),
                        center: { opacity: 1, y: 0, filter: "blur(0px)" },
                        exit: (d: number) => ({ opacity: 0, y: -12 * d, filter: "blur(3px)" }),
                      }}
                      initial="enter" animate="center" exit="exit" transition={{ duration: 0.32, ease: ease.out }}>
                      {scope}
                    </motion.span>
                  </AnimatePresence>
                </span>
                {pulse.n > 0 && pulse.roles.includes(r) && (
                  <motion.span key={`pulse-${pulse.n}`} className="persona-pulse" aria-hidden
                    initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 0] }}
                    transition={{ duration: 0.75, times: [0, 0.25, 1], ease: "easeOut", delay: pulse.roles.indexOf(r) * 0.07 }} />
                )}
              </motion.button>
            );
          })}
        </div>

      </div>
    </motion.div>
  );
}
