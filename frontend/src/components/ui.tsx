import { AnimatePresence, motion } from "framer-motion";
import { AlertOctagon, AlertTriangle, CheckCircle2, FlaskConical, Inbox, Info, IconType, RotateCcw } from "./icons";
import { Component, ReactNode } from "react";
import { pillSwap } from "../design/motion";
import { AnimatedNumber, Presence } from "./motion";

const STATUS_TONE: Record<string, string> = {
  READY_FOR_MAINTENANCE: "ok", COMPLETED: "ok", CONFIRMED: "ok", RELEASED: "ok", APPROVED: "ok", PASS: "ok", UP: "ok", OK: "ok",
  RESERVED: "ok", DONE: "ok", ONLINE: "ok", LOW: "ok", ACKNOWLEDGED: "ok", SCHEDULED: "ok", ANSWER: "ok", EMPTY: "ok", READY: "ok", ELIGIBLE: "ok",
  FAILED_SAFE: "bad", SAFETY_BLOCKED: "bad", REJECTED: "bad", FAILED: "bad", DOWN: "bad", HIGH: "bad", BLOCKED: "bad", ERROR: "bad",
  REFUSE_EHS_ESCALATION: "bad", NO_VALID_SOP: "bad", REFUSED: "bad", NO_VALID_SOP_ESCALATION: "bad", EHS_ESCALATION: "bad", CRITICAL: "bad",
  ESCALATED: "warn", HELD_DEPENDENCY: "warn", QUEUED_OFFLINE: "warn", QUEUED: "warn", PENDING: "warn", PENDING_APPROVAL: "warn",
  MEDIUM: "warn", OFFLINE: "warn", DEGRADED: "warn", HUMAN_SAFETY_APPROVAL: "warn", PENDING_PLANNER: "warn",
  IN_TRANSIT: "teal", TRANSFER: "teal", DRAFT: "info",
  EXPIRED: "muted", CANCELLED: "muted", MONITORING_ONLY: "muted", DISCARDED: "muted", UNKNOWN: "muted", NO_ANSWER: "muted",
};

export function tone(status?: string | null): string {
  if (!status) return "muted";
  if (STATUS_TONE[status]) return STATUS_TONE[status];
  if (status.startsWith("WAITING")) return "warn";
  return "info";
}

/** Shop-floor wording for system states (what an operator would say). */
export const PLANT_WORDS: Record<string, string> = {
  ANOMALY_RECEIVED: "Warning received", DIAGNOSING: "Diagnosing", SAFETY_CHECK: "Safety check", WORK_ORDER_DRAFTED: "WO drafted",
  WAITING_MAINTENANCE_REVIEW: "Needs maintenance review", WAITING_SAFETY_APPROVAL: "Needs EHS sign-off", WAITING_WORK_ORDER_APPROVAL: "Needs WO release",
  WAITING_PLANNER: "Needs planner", WAITING_VP_APPROVAL: "Needs VP override", WAITING_PROCUREMENT_APPROVAL: "Needs PR approval",
  SCHEDULING: "Booking window", CHECKING_SPARES: "Checking stores", PROCUREMENT: "Ordering parts", FINALIZING: "Finalising",
  READY_FOR_MAINTENANCE: "Planned", MONITORING_ONLY: "Watching", FAILED_SAFE: "Stopped safely", SAFETY_BLOCKED: "Refused · permit work",
  ESCALATED: "Escalated", REJECTED: "Rejected", CANCELLED: "Cancelled", HELD_DEPENDENCY: "On hold · system down", QUEUED_OFFLINE: "Queued · Plant 2 offline",
  HIGH: "High risk", MEDIUM: "Watch", LOW: "Normal", UNKNOWN: "No score",
  RESERVE_LOCAL: "From own store", TRANSFER: "Transfer in", PROCURE: "Buy", IN_TRANSIT: "In transit", RESERVED: "Reserved",
  HUMAN_SAFETY_APPROVAL: "EHS sign-off", REFUSE_EHS_ESCALATION: "Refused", NO_VALID_SOP: "No valid SOP", PASS: "Clear",
  PENDING_APPROVAL: "Awaiting approval", RELEASED: "Released", SCHEDULED: "Scheduled", DRAFT: "Draft", BREAKDOWN: "Breakdown", CORRECTIVE: "Corrective",
};

/** SCREAMING_SNAKE -> plant wording or "Sentence case" (codes with digits such as P1-CRITICAL stay as-is). */
export function humanize(s: string): string {
  if (PLANT_WORDS[s]) return PLANT_WORDS[s];
  if (!/^[A-Z_ >:,.-]+$/.test(s) || /\d/.test(s)) return s;
  const t = s.replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Status pill. Value changes crossfade (old pill out, new pill in). */
export function Badge({ s, t, raw }: { s?: string | null; t?: string; raw?: boolean }) {
  if (!s) return <span className="muted">–</span>;
  return (
    <span className="badge-slot">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span key={s} className={`badge b-${t ?? tone(s)}`} title={s} {...pillSwap}>
          {raw ? s : humanize(s)}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** Quiet provenance note (not a pill): teammate component running as a stub. */
export function Stub({ show = true, label = "stub" }: { show?: boolean; label?: string }) {
  return show ? <span className="stub-note" title="Temporary stub behind the teammate adapter contract">{label}</span> : null;
}

export function Kpi({ label, value, note, tone: t, icon: Icon, format }: { label: string; value: ReactNode | number; note?: ReactNode; tone?: string; icon?: IconType; format?: (n: number) => string }) {
  return (
    <div className={`kpi ${t ?? ""}`}>
      <div className="kpi-top"><label>{label}</label>{Icon && <Icon size={15} />}</div>
      <b>{typeof value === "number" ? <AnimatedNumber value={value} format={format} /> : value}</b>
      {note && <div className="note">{note}</div>}
    </div>
  );
}

export function KV({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{v ?? <span className="muted">–</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

const NOTICE_ICON: Record<string, IconType> = { bad: AlertOctagon, warn: AlertTriangle, info: Info, ok: CheckCircle2, stub: FlaskConical };

/** Inline message. Mount = height reveal, unmount = collapse. Use `show` to toggle. */
export function Notice({ tone: t = "info", show = true, children, icon }: { tone?: string; show?: boolean; children: ReactNode; icon?: IconType }) {
  const Icon = icon ?? NOTICE_ICON[t] ?? Info;
  return (
    <Presence show={show}>
      <div className="notice-wrap">
        <div className={`notice ${t}`}><Icon size={16} /><div style={{ minWidth: 0 }}>{children}</div></div>
      </div>
    </Presence>
  );
}

export function Err({ e }: { e?: string | null }) {
  return <Notice tone="bad" show={!!e}>{e}</Notice>;
}

export function Empty({ children, icon: Icon = Inbox }: { children: ReactNode; icon?: IconType }) {
  return (
    <motion.div className="empty" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0, transition: { duration: 0.24 } }}>
      <span className="empty-icon"><Icon size={18} /></span>
      <div>{children}</div>
    </motion.div>
  );
}

export function Skeleton({ h = 14, w = "100%", r }: { h?: number; w?: number | string; r?: number }) {
  return <div className="skeleton" style={{ height: h, width: w, borderRadius: r }} />;
}

/** Page-shaped placeholder: KPI strip + a card with rows. */
export function PageSkeleton({ kpis = 0, rows = 6 }: { kpis?: number; rows?: number }) {
  return (
    <div>
      {kpis > 0 && <div className="kpis">{Array.from({ length: kpis }).map((_, i) => <div className="kpi" key={i}><Skeleton h={11} w="60%" /><Skeleton h={24} w="45%" /></div>)}</div>}
      <div className="panel">
        <Skeleton h={16} w={180} />
        <div style={{ display: "grid", gap: 12, marginTop: 16 }}>{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} h={14} w={`${92 - (i % 3) * 14}%`} />)}</div>
      </div>
    </div>
  );
}

export function Json({ v }: { v: unknown }) {
  return <pre className="json">{JSON.stringify(v, null, 2)}</pre>;
}

export function PageHead({ title, sub, actions, eyebrow }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="titles">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function CardHead({ title, icon: Icon, color, trailing }: { title: ReactNode; icon?: IconType; color?: string; trailing?: ReactNode }) {
  return (
    <div className="phead">
      <h2>{Icon && <span className="icon-chip" style={{ ["--c" as any]: color }}><Icon size={15} /></span>}{title}</h2>
      {trailing && <div className="row">{trailing}</div>}
    </div>
  );
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (this.state.err)
      return (
        <div className="panel" style={{ marginTop: 24 }}>
          <div className="notice bad"><AlertOctagon size={16} /><div>This page failed to render: {this.state.err.message}</div></div>
          <button style={{ marginTop: 12 }} onClick={() => this.setState({ err: null })}><RotateCcw size={14} /> Retry</button>
        </div>
      );
    return this.props.children;
  }
}
