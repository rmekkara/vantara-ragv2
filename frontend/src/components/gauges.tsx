/* Studio visuals (design spec §3d): ring gauge, donut and smooth trend line.
   Tone carries meaning: blue = normal, orange = watch, red = high risk. Nothing else is coloured. */
import { useEffect, useId, useRef, useState } from "react";

export type Tone = "blue" | "warn" | "bad";

/** A lit disc inside a thin progress ring, e.g. a machine's health score. */
export function Ring({ value, tone = "blue", size = 52, label }: { value: number | null | undefined; tone?: Tone; size?: number; label: string }) {
  const id = useId().replace(/:/g, "");
  const has = typeof value === "number" && !Number.isNaN(value);
  const v = has ? Math.max(0, Math.min(100, value as number)) : 0;
  const c = size / 2, r = c - 1.5, circ = 2 * Math.PI * r;
  return (
    <svg className={`ring ring-${tone}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: ${has ? Math.round(v) : "unknown"}`}>
      <defs><linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" className="ring-a" /><stop offset="1" className="ring-b" /></linearGradient></defs>
      <circle cx={c} cy={c} r={r} fill="none" stroke="var(--ring-track)" strokeWidth={2} />
      {has && <circle cx={c} cy={c} r={r} fill="none" stroke={`url(#g${id})`} strokeWidth={2} strokeDasharray={`${(circ * v) / 100} ${circ}`} transform={`rotate(-90 ${c} ${c})`} />}
      <circle cx={c} cy={c} r={r - 5} fill={`url(#g${id})`} className="ring-disc" />
      <text x={c} y={c} dominantBaseline="central" textAnchor="middle" className="ring-text" style={{ fontSize: Math.max(14, size * 0.3) }}>{has ? Math.round(v) : "–"}</text>
    </svg>
  );
}

/** Donut with small gaps and a marker at the start of each segment. */
export function Donut({ parts, center, sub, size = 172, stroke = 14 }: { parts: { label: string; value: number; tone: Tone }[]; center: string; sub: string; size?: number; stroke?: number }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const c = size / 2, r = c - stroke / 2 - 4, circ = 2 * Math.PI * r, gap = parts.filter((p) => p.value).length > 1 ? 5 : 0;
  let off = 0;
  const segs = parts.filter((p) => p.value > 0).map((p) => {
    const len = (p.value / total) * circ, s = { ...p, start: off, len };
    off += len;
    return s;
  });
  return (
    <svg className="donut" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img"
      aria-label={`${sub}: ${center}. ${parts.map((p) => `${p.label} ${p.value}`).join(", ")}`}>
      <circle cx={c} cy={c} r={r} fill="none" stroke="var(--ring-track)" strokeWidth={stroke} />
      <g transform={`rotate(-90 ${c} ${c})`}>
        {segs.map((s) => (
          <circle key={s.label} cx={c} cy={c} r={r} fill="none" className={`seg seg-${s.tone}`} strokeWidth={stroke}
            strokeDasharray={`${Math.max(0, s.len - gap)} ${circ}`} strokeDashoffset={-s.start} />
        ))}
        {segs.length > 1 && segs.map((s) => {
          const a = (s.start / circ) * 2 * Math.PI;
          return <circle key={`m${s.label}`} cx={c + r * Math.cos(a)} cy={c + r * Math.sin(a)} r={2.6} className="seg-mark" />;
        })}
      </g>
      <text x={c} y={c - 6} textAnchor="middle" dominantBaseline="central" className="donut-num">{center}</text>
      <text x={c} y={c + 20} textAnchor="middle" dominantBaseline="central" className="donut-sub">{sub}</text>
    </svg>
  );
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Catmull-Rom spline through the points, as cubic Bézier segments. */
function smooth(p: [number, number][]) {
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], e = p[i + 2] ?? c;
    d += ` C${b[0] + (c[0] - a[0]) / 6},${b[1] + (c[1] - a[1]) / 6} ${c[0] - (e[0] - b[0]) / 6},${c[1] - (e[1] - b[1]) / 6} ${c[0]},${c[1]}`;
  }
  return d;
}

/** Smooth trend over the last `hours`, evenly sampled; hover shows the reading. */
export function TrendLine({ values, hours = 48, unit, label, tone = "blue", height = 200 }: { values: (number | null)[]; hours?: number; unit: string; label: string; tone?: Tone; height?: number }) {
  const id = useId().replace(/:/g, "");
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pts = values.map((v, i) => [i, v] as const).filter((x): x is readonly [number, number] => x[1] !== null && x[1] !== undefined);
  const padL = 34, padR = 10, padT = 14, padB = 30;
  const iw = Math.max(1, w - padL - padR), ih = height - padT - padB;
  const ys = pts.map((p) => p[1]);
  const lo = ys.length ? Math.min(...ys) : 0, hi = ys.length ? Math.max(...ys) : 1;
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.15, min = lo - pad, max = hi + pad;
  const n = Math.max(1, values.length - 1);
  const X = (i: number) => padL + (i / n) * iw, Y = (v: number) => padT + (1 - (v - min) / (max - min)) * ih;
  const xy: [number, number][] = pts.map(([i, v]) => [X(i), Y(v)]);
  const ticks = [min + pad, (min + max) / 2, max - pad];
  const xl = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ f, t: f === 1 ? "now" : `${Math.round(hours * (1 - f))} h` }));
  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1));
  const hp = hover !== null ? pts.reduce((best, p) => (Math.abs(p[0] - hover) < Math.abs(best[0] - hover) ? p : best), pts[0]) : null;
  const ago = hp ? Math.round(hours * (1 - hp[0] / n)) : 0;

  function move(e: React.MouseEvent) {
    if (!pts.length) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setHover(Math.max(0, Math.min(n, Math.round(((e.clientX - box.left - padL) / iw) * n))));
  }

  return (
    <div className={`trend trend-${tone}`} ref={ref} style={{ height }} onMouseMove={move} onMouseLeave={() => setHover(null)}>
      {w > 0 && xy.length > 1 && (
        <svg width={w} height={height} role="img" aria-label={`${label}, last ${hours} hours: ${fmt(ys[0])} to ${fmt(ys[ys.length - 1])} ${unit}`}>
          <defs>
            <linearGradient id={`t${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="trend-a" /><stop offset="1" className="trend-b" /></linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={w - padR} y1={Y(t)} y2={Y(t)} className="trend-grid" />
              <text x={padL - 8} y={Y(t)} textAnchor="end" dominantBaseline="central" className="trend-axis">{fmt(t)}</text>
            </g>
          ))}
          <path d={`${smooth(xy)} L${xy[xy.length - 1][0]},${padT + ih} L${xy[0][0]},${padT + ih} Z`} fill={`url(#t${id})`} />
          <path d={smooth(xy)} className="trend-line" fill="none" />
          {xl.map(({ f, t }) => {
            const x = padL + f * iw;
            return f === 1
              ? <g key={t}><rect x={x - 19} y={height - 21} width={38} height={18} className="trend-now" /><text x={x} y={height - 12} textAnchor="middle" dominantBaseline="central" className="trend-axis on">{t}</text></g>
              : <text key={t} x={x} y={height - 12} textAnchor="middle" dominantBaseline="central" className="trend-axis">{t}</text>;
          })}
          {hp && (
            <g>
              <line x1={X(hp[0])} x2={X(hp[0])} y1={padT} y2={padT + ih} className="trend-guide" />
              <circle cx={X(hp[0])} cy={Y(hp[1])} r={5.5} className="trend-dot" />
            </g>
          )}
        </svg>
      )}
      {hp && (
        <div className="trend-tip" style={{ left: Math.min(w - 120, Math.max(0, X(hp[0]) - 56)), top: Math.max(0, Y(hp[1]) - 58) }}>
          <span>{ago ? `${ago} h ago` : "Latest"}</span>
          <b>{fmt(hp[1])} {unit}</b>
        </div>
      )}
      {xy.length < 2 && <div className="small muted" style={{ padding: 20 }}>No recent readings.</div>}
    </div>
  );
}
