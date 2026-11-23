import { Component, ReactNode } from "react";

const STATUS_TONE: Record<string, string> = {
  READY_FOR_MAINTENANCE: "ok", COMPLETED: "ok", CONFIRMED: "ok", RELEASED: "ok", APPROVED: "ok", PASS: "ok", UP: "ok", OK: "ok",
  RESERVED: "ok", DONE: "ok", ONLINE: "ok", LOW: "ok", ACKNOWLEDGED: "ok", SCHEDULED: "ok", ANSWER: "ok", EMPTY: "ok", READY: "ok",
  FAILED_SAFE: "bad", SAFETY_BLOCKED: "bad", REJECTED: "bad", FAILED: "bad", DOWN: "bad", HIGH: "bad", BLOCKED: "bad", ERROR: "bad",
  REFUSE_EHS_ESCALATION: "bad", NO_VALID_SOP: "bad", REFUSED: "bad", NO_VALID_SOP_ESCALATION: "bad", EHS_ESCALATION: "bad", CRITICAL: "bad",
  ESCALATED: "warn", HELD_DEPENDENCY: "warn", QUEUED_OFFLINE: "warn", QUEUED: "warn", PENDING: "warn", PENDING_APPROVAL: "warn",
  MEDIUM: "warn", OFFLINE: "warn", DEGRADED: "warn", HUMAN_SAFETY_APPROVAL: "warn", IN_TRANSIT: "warn", PENDING_PLANNER: "warn",
  EXPIRED: "muted", CANCELLED: "muted", MONITORING_ONLY: "muted", DISCARDED: "muted", UNKNOWN: "muted", DRAFT: "info", NO_ANSWER: "muted",
};

export function tone(status?: string | null): string {
  if (!status) return "muted";
  if (STATUS_TONE[status]) return STATUS_TONE[status];
  if (status.startsWith("WAITING")) return "warn";
  return "info";
}

export function Badge({ s, t }: { s?: string | null; t?: string }) {
  if (!s) return <span className="muted">–</span>;
  return <span className={`badge b-${t ?? tone(s)}`}>{s}</span>;
}

export function Stub({ show = true, label = "STUB" }: { show?: boolean; label?: string }) {
  return show ? <span className="badge b-stub" title="Temporary stub behind the teammate adapter contract">{label}</span> : null;
}

export function Kpi({ label, value, note, tone: t }: { label: string; value: ReactNode; note?: ReactNode; tone?: string }) {
  return (
    <div className={`kpi ${t ?? ""}`}>
      <label>{label}</label>
      <b>{value}</b>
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

export function Err({ e }: { e?: string | null }) {
  return e ? <div className="notice bad">{e}</div> : null;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Json({ v }: { v: unknown }) {
  return <pre className="json">{JSON.stringify(v, null, 2)}</pre>;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (this.state.err)
      return (
        <div className="content">
          <div className="notice bad">
            This page failed to render: {this.state.err.message}. <button onClick={() => this.setState({ err: null })}>Retry</button>
          </div>
        </div>
      );
    return this.props.children;
  }
}
