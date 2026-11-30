import { motion } from "framer-motion";
import { FormEvent, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, setIdentity, withScope } from "../api";
import { authenticate } from "../credentials";
import { Role } from "../roles";
import { sfx } from "../sfx";
import { LogoMark } from "../components/Logo";
import { ease } from "../design/motion";

/** Sign-in page: user ID and password for one role account (see credentials.ts). Plant and crew are picked in the dashboard header. */
export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const role = username.trim().toLowerCase() === "agentmanager"
        ? (await api<{ role: Role }>("/api/agent-manager/login", { method: "POST", body: { username, password } })).role
        : authenticate(username, password)?.role;
      if (!role) throw new Error("Wrong user ID or password.");
      sfx.signin();
      if (location.pathname !== "/") navigate("/", { replace: true });
      window.setTimeout(() => setIdentity(withScope(role, "P2", "A")), 240);
    } catch (e) {
      setError((e as Error).message);
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <motion.div className="login" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 0.985 }} transition={{ duration: 0.28, ease: ease.out }}>
      <div className="login-inner login-narrow">
        <header className="login-head">
          <div className="login-brand">
            <LogoMark size={40} />
            <div><b>Vantara</b><span>Maintenance</span></div>
          </div>
          <h1>Sign in</h1>
        </header>

        <form className="login-form" onSubmit={submit} aria-label="Sign in form">
          <label className="login-field">
            <span>User ID</span>
            <input name="username" autoComplete="username" autoFocus value={username} disabled={busy}
              onChange={(e) => { setUsername(e.target.value); setError(null); }} />
          </label>
          <label className="login-field">
            <span>Password</span>
            <input name="password" type="password" autoComplete="current-password" value={password} disabled={busy}
              onChange={(e) => { setPassword(e.target.value); setError(null); }} />
          </label>

          {error && <div className="login-error" role="alert">{error}</div>}

          <button type="submit" className="primary login-submit" disabled={busy || !username || !password}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </motion.div>
  );
}
