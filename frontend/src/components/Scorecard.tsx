/* Success scorecard (deck success slide) and business case (R2 costs). Data: GET /api/success. */
import { Fragment } from "react";
import { inrShort, pct } from "../api";
import { Badge, CardHead, Empty } from "./ui";
import { Target, TrendingUp, Gauge } from "./icons";

type Row = { group: string; id: string; label: string; target: string; value: string | null; status: string; note: string; owner: string; source: string };

const STATUS: Record<string, [string, string]> = {
  met: ["Met", "ok"], missed: ["Missed", "bad"], estimate: ["Estimate", "warn"], baseline: ["Baseline", "info"], not_measured: ["Not measured yet", "muted"],
};

export function StatusBadge({ s }: { s: string }) {
  const [label, tone] = STATUS[s] ?? [s, "muted"];
  return <Badge s={label} t={tone} raw />;
}

/** Every target on the success slide next to what the app measures. `groups` limits which sections show. */
export function SuccessScorecard({ data, groups, title = "Success scorecard" }: { data: any; groups?: string[]; title?: string }) {
  const rows: Row[] = (data?.rows ?? []).filter((r: Row) => !groups || groups.includes(r.group));
  const order = Array.from(new Set(rows.map((r) => r.group)));
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  return (
    <div className="panel tight">
      <CardHead title={title} icon={Target} trailing={
        <span className="row small" style={{ gap: 6 }}>
          {count("met") > 0 && <Badge s={`${count("met")} met`} t="ok" raw />}
          {count("missed") > 0 && <Badge s={`${count("missed")} missed`} t="bad" raw />}
          {count("estimate") > 0 && <Badge s={`${count("estimate")} estimates`} t="warn" raw />}
        </span>} />
      {!rows.length ? <Empty>No targets loaded.</Empty> : (
        <div className="table-wrap">
          <table className="scorecard">
            <thead><tr><th>Target</th><th>Goal</th><th>Now</th><th>Status</th><th>How it is measured</th></tr></thead>
            <tbody>
              {order.map((g) => (
                <Fragment key={g}>
                  <tr className="score-group"><td colSpan={5}>{g}</td></tr>
                  {rows.filter((r) => r.group === g).map((r, i, arr) => (
                    <tr key={g + r.id + i}>
                      <td><span className="score-id">{r.id}</span>{r.label}{r.owner && <div className="small muted">Owner: {r.owner}</div>}</td>
                      <td className="nowrap">{r.target}</td>
                      <td className="nowrap score-now">{r.value ?? "–"}</td>
                      <td><StatusBadge s={r.status} /></td>
                      <td className="small muted score-note">{i > 0 && arr[i - 1].note === r.note ? "Same as above." : r.note}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="small muted" style={{ padding: "10px 24px 16px" }}>
        Targets from the team deck's success slide. Business outcomes show the frozen 12-month baseline (IMM + VMC, Nov 2025 – Oct 2026, recomputed from the data) and are measured from go-live. Nothing here is tuned to pass.
      </div>
    </div>
  );
}

/** Stand-in scorer at our threshold, the same scorer at R2's threshold, and R2's own reported model result. */
export function ModelComparison({ data }: { data: any }) {
  const s = data?.stand_in, r2 = data?.r2_model, t = data?.thresholds;
  if (!s?.early_24h) return null;
  const at = s.at_r2_threshold;
  const rows: [string, string, string, string, string][] = [
    ["Failures flagged ≥ 24 h early (≥ 70%)", pct(s.early_24h.all.rate), pct(at?.early_24h?.all?.rate), r2 ? `${pct(r2.early_24h_rate)} (${r2.test_failures_detected_24h_early}/${r2.test_failures})` : "–", "count, all 35 failures"],
    ["Pilot lost hours flagged ≥ 24 h early (≥ 60%)", pct(s.early_24h.pilot.lost_hours_rate), pct(at?.early_24h?.pilot?.lost_hours_rate), "not reported", "IMM + VMC, by hours"],
    ["Alerts that are real (≥ 65%)", pct(s.alert_precision_7d.pilot.precision), pct(at?.alert_precision_7d?.pilot?.precision), r2 ? `${(r2.hourly_precision * 100).toFixed(1)}% hourly` : "–", "failure within 7 days"],
  ];
  const tone = (v: string, goal: number) => { const n = parseFloat(v); return isNaN(n) ? "" : n / 100 >= goal ? "good" : "bad"; };
  const goals = [0.7, 0.6, 0.65];
  return (
    <div className="panel tight">
      <CardHead title="Model comparison" icon={Gauge} trailing={<span className="small muted">Thresholds: stand-in {t?.anomaly_medium} / {t?.anomaly_high} · R2 {t?.r2_anomaly_medium} / {t?.r2_anomaly_high}</span>} />
      <table>
        <thead><tr><th>Measure (target)</th><th className="num">Stand-in at {t?.anomaly_high}</th><th className="num">Stand-in at R2's {t?.r2_anomaly_high}</th><th className="num">R2 model (reported)</th></tr></thead>
        <tbody>{rows.map(([m, a, b, c, how], i) => (
          <tr key={m}><td>{m}<div className="small muted">{how}</div></td>
            <td className={`num score-${tone(a, goals[i])}`}>{a}</td><td className={`num score-${tone(b, goals[i])}`}>{b}</td><td className={`num score-${tone(c, goals[i])}`}>{c}</td></tr>))}</tbody>
      </table>
      <div className="small muted" style={{ padding: "10px 24px 16px", display: "grid", gap: 4 }}>
        <span>Neither threshold meets both targets: 0.70 catches more lost hours but raises more false alarms; 0.85 is the reverse.</span>
        {r2 && <span>R2 model: {r2.method}; {r2.note}</span>}
        <span>When R2's model is connected, the app applies R2's thresholds ({t?.r2_anomaly_medium} / {t?.r2_anomaly_high}) to its score; both pairs are editable in Settings.</span>
      </div>
    </div>
  );
}

/** R2's build and running costs, and the value of hitting the lost-hours target (illustrative; R1 owns the ROI). */
export function BusinessCase({ data }: { data: any }) {
  const bc = data?.business_case;
  if (!bc) return null;
  const c = bc.costs, v = bc.value;
  const lakh = (n: number) => `₹${(n / 1e5).toFixed(0)} L`;
  return (
    <div className="panel">
      <CardHead title="Business case" icon={TrendingUp} trailing={<span className="small muted">Costs: {c.source} · {c.cloud}</span>} />
      <div className="grid g3 bc-grid">
        {(["optimistic", "expected", "conservative"] as const).map((k) => {
          const s = bc.scenarios[k];
          return (
            <div key={k} className={`bc-card ${k === "expected" ? "on" : ""}`}>
              <div className="bc-name">{k === "expected" ? "Expected (base)" : k === "optimistic" ? "Optimistic (low cost)" : "Conservative (high cost)"}</div>
              <div className="bc-line"><span>Build, one-off</span><b>{lakh(s.build_inr)}</b></div>
              <div className="bc-line"><span>Running, per year</span><b>{lakh(s.run_inr_per_year)}</b></div>
              <div className="bc-line"><span>Net value, per year</span><b className="good">{inrShort(s.net_value_inr_per_year)}</b></div>
              <div className="bc-line"><span>Payback</span><b>{s.payback_months ? `${s.payback_months} ${s.payback_months === 1 ? "month" : "months"}` : "–"}</b></div>
            </div>
          );
        })}
      </div>
      <div className="small" style={{ marginTop: 14 }}>
        Value at target: <b>{v.hours_avoided} lost hours avoided</b> a year ({v.lost_hours_baseline} → {v.lost_hours_target} h) × <b>{inrShort(v.cost_per_lost_hour_inr)}</b> per lost hour = <b>{inrShort(v.value_inr_per_year)}</b> a year.
        Alerts cost at most ₹{c.cost_per_alert_cap_inr} each (about {c.alerts_per_year.pilot} a year in the pilot), so the running cost is mostly the platform itself.
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>{bc.note}</div>
    </div>
  );
}
