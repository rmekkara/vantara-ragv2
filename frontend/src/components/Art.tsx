import { useId } from "react";

/** Brand illustration: the logo's two blades as lit, floating objects with a few machined chips around them
    and an optional blurred reflection. No people, no stock imagery. One blue family. */
export function BladeArt({ className, reflect = false }: { className?: string; reflect?: boolean }) {
  const id = useId().replace(/:/g, "");
  const L = "M8 10 H20 L30.5 31 V54 Z", R = "M56 10 H44 L33.5 31 V54 Z";
  return (
    <svg className={className} viewBox="0 0 200 160" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`a${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#b4ccff" /><stop offset="1" stopColor="#4a63e8" /></linearGradient>
        <linearGradient id={`b${id}`} x1="1" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#7fa2ff" /><stop offset="1" stopColor="#2b3ea6" /></linearGradient>
        <radialGradient id={`h${id}`}><stop offset="0" stopColor="#6f95ff" stopOpacity="0.42" /><stop offset="1" stopColor="#6f95ff" stopOpacity="0" /></radialGradient>
        <linearGradient id={`m${id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="0.55" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
        <mask id={`k${id}`}><rect x="0" y="92" width="200" height="68" fill={`url(#m${id})`} /></mask>
        <filter id={`f${id}`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3.5" /></filter>
      </defs>
      <circle cx="100" cy="62" r="66" fill={`url(#h${id})`} />
      <g className="art-float">
        <g transform="translate(52 4) scale(1.5)">
          <path d={L} fill={`url(#a${id})`} />
          <path d={R} fill={`url(#b${id})`} />
        </g>
        <rect x="34" y="34" width="9" height="9" fill="#9dbbff" opacity="0.75" transform="rotate(14 38.5 38.5)" />
        <rect x="158" y="46" width="7" height="7" fill="#6f95ff" opacity="0.85" transform="rotate(-10 161.5 49.5)" />
        <rect x="148" y="16" width="4" height="4" fill="#d4e0ff" />
        <rect x="46" y="88" width="5" height="5" fill="#6f95ff" opacity="0.6" />
      </g>
      {reflect && (
        <g mask={`url(#k${id})`} opacity="0.45" filter={`url(#f${id})`}>
          <g transform="translate(52 176) scale(1.5 -1.5)">
            <path d={L} fill={`url(#a${id})`} />
            <path d={R} fill={`url(#b${id})`} />
          </g>
        </g>
      )}
    </svg>
  );
}
