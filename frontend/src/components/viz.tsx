/* Domain visuals: sparkline, shift timeline, parts journey. Greyscale first (ISA-101);
   colour only for abnormal states, accent only for the thing you are acting on. */
import { fmtTs } from "../api";

/** Tiny inline trend line. `alert` colours the last point when the value is abnormal. */
export function Sparkline({ values, w = 84, h = 22, alert, label }: { values?: (number | null)[]; w?: number; h?: number; alert?: "bad" | "warn"; label: string }) {
  const v = (values ?? []).filter((x): x is number => x !== null && x !== undefined);
  if (v.length < 2) return <span className="muted small">–</span>;
  const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const pts = v.map((y, i) => [(i / (v.length - 1)) * (w - 4) + 2, h - 3 - ((y - min) / span) * (h - 6)]);
  const last = pts[pts.length - 1];
  const dot = alert === "bad" ? "var(--red)" : alert === "warn" ? "var(--orange)" : "var(--label-2)";
  return (
    <svg width={w} height={h} role="img" aria-label={`${label}: ${v[0]} to ${v[v.length - 1]} over 48 h`} style={{ display: "block" }}>
      <polyline points={pts.map((p) => p.join(",")).join(" ")} fill="none" stroke="var(--label-2)" strokeWidth={1.25} />
      <rect x={last[0] - 2} y={last[1] - 2} width={4} height={4} fill={dot} />
    </svg>
  );
}

const SHADE: Record<string, string> = { NO_LOAD: "transparent", "P3-NORMAL": "var(--fill)", "P2-HIGH": "var(--fill-hover)", "P1-CRITICAL": "var(--label-2)" };
const SHADE_TEXT: Record<string, string> = { "P1-CRITICAL": "var(--surface)" };

/** Shift-by-shift production load on a real time axis, with "now" and an optional maintenance window. */
export function ShiftTimeline({ schedule, now, window: win }: { schedule: any[]; now: string; window?: { start: string; hours: number; label?: string } | null }) {
  if (!schedule?.length) return <div className="muted small">No schedule for this period.</div>;
  const t0 = new Date(schedule[0].shift_start).getTime();
  const t1 = new Date(schedule[schedule.length - 1].shift_start).getTime() + 8 * 3600e3;
  const pct = (t: number) => `${Math.max(0, Math.min(100, ((t - t0) / (t1 - t0)) * 100))}%`;
  const days: { label: string; left: string }[] = [];
  for (const s of schedule) if (s.shift === "A") days.push({ label: new Date(s.shift_start).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", timeZone: "Asia/Kolkata" }), left: pct(new Date(s.shift_start).getTime()) });
  const nowT = new Date(now).getTime();
  return (
    <div className="shift-tl" role="img" aria-label={`Production shifts from ${fmtTs(schedule[0].shift_start)}; ${win ? `maintenance window ${fmtTs(win.start)} for ${win.hours} h` : "no window booked"}`}>
      <div className="shift-days">{days.map((d) => <span key={d.left} style={{ left: d.left }}>{d.label}</span>)}</div>
      <div className="shift-track">
        {schedule.map((s) => {
          const a = new Date(s.shift_start).getTime();
          return (
            <span key={s.shift_start} className="shift-block" title={`${fmtTs(s.shift_start)} shift ${s.shift} · ${s.order_priority} · ${s.customer || "no load"}${s.planned_qty ? ` · qty ${s.planned_qty}` : ""}`}
              style={{ left: pct(a), width: `calc(${pct(a + 8 * 3600e3)} - ${pct(a)} - 1px)`, background: SHADE[s.order_priority] ?? "var(--fill)", color: SHADE_TEXT[s.order_priority] ?? "var(--label-2)",
                boxShadow: s.order_priority === "NO_LOAD" ? "inset 0 0 0 1px var(--separator)" : undefined }}>
              {s.order_priority === "P1-CRITICAL" ? "P1" : s.order_priority === "P2-HIGH" ? "P2" : ""}
            </span>
          );
        })}
        {win && <span className="shift-window" style={{ left: pct(new Date(win.start).getTime()), width: `calc(${pct(new Date(win.start).getTime() + win.hours * 3600e3)} - ${pct(new Date(win.start).getTime())})` }} title={win.label ?? "Maintenance window"} />}
        {nowT >= t0 && nowT <= t1 && <span className="shift-now" style={{ left: pct(nowT) }} title={`Now ${fmtTs(now)}`} />}
      </div>
      <div className="legend small" style={{ marginTop: 6 }}>
        <span><i style={{ boxShadow: "inset 0 0 0 1px var(--separator)" }} />No load</span><span><i style={{ background: "var(--fill)" }} />P3 normal</span>
        <span><i style={{ background: "var(--fill-hover)" }} />P2 high</span><span><i style={{ background: "var(--label-2)" }} />P1 critical</span>
        {win && <span><i style={{ background: "var(--accent)" }} />Maintenance window</span>}<span><i style={{ background: "var(--red)", width: 2 }} />Now</span>
      </div>
    </div>
  );
}

/** Where a part comes from: own store -> transfer -> buy. Active route highlighted, earlier routes shown as ruled out. */
export function PartsJourney({ row, pr }: { row: any; pr?: any }) {
  const order = ["RESERVE_LOCAL", "TRANSFER", "PROCURE"];
  const at = order.indexOf(row.route);
  const steps = [
    { key: "RESERVE_LOCAL", title: "Own store", detail: at === 0 ? `${row.result?.reservation_id ?? "reserving"} · ${row.rationale}` : `0 free at home plant` },
    { key: "TRANSFER", title: "Transfer in", detail: at === 1 ? `from ${row.source_plant}${row.result?.eta ? ` · ETA ${fmtTs(row.result.eta)}` : ""}` : at > 1 ? "no plant has stock" : "" },
    { key: "PROCURE", title: "Buy", detail: at === 2 ? (pr ? `${pr.pr_number ?? "draft"} · ${pr.choice?.supplier_id ?? ""} · ${pr.status?.replace(/_/g, " ").toLowerCase()}` : "supplier lookup") : "" },
  ];
  return (
    <div className="journey" aria-label={`${row.part_number}: ${steps[at]?.title}`}>
      {steps.map((s, i) => (
        <div key={s.key} className={`journey-step ${i === at ? "on" : i < at ? "ruled-out" : "unused"}`}>
          <div className="journey-title">{i < at ? "✕ " : ""}{s.title}</div>
          <div className="journey-detail">{i <= at ? s.detail : "—"}</div>
        </div>
      ))}
    </div>
  );
}
