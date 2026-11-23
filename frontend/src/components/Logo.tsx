/** Vantara app mark: squircle tile, a "V" whose right stroke continues into a pulse line (machine health). */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Vantara">
      <rect width="64" height="64" rx="15" fill="var(--ink-tile)" />
      <path
        d="M12 22 L24 46 L31 32 L36 32 L40 24 L45 40 L49 32 L53 32"
        fill="none"
        stroke="var(--ink-tile-fg)"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Wordmark() {
  return (
    <div className="brand">
      <LogoMark />
      <div className="brand-text">
        <b>Vantara</b>
        <span>Maintenance</span>
      </div>
    </div>
  );
}
