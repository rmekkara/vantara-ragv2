/** Vantara mark: "the tolerance gap". A V made of two identical machined blades that meet at the
    base but never touch - precision parts fitted to a tolerance, and what predictive maintenance
    protects: catching wear before two parts make contact. One flat colour (currentColor), no effects. */
export function LogoMark({ size = 28, title = "Vantara" }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title} style={{ flex: "none", display: "block" }}>
      <path d="M8 10 H20 L30.5 31 V54 Z M56 10 H44 L33.5 31 V54 Z" fill="currentColor" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <div className="brand">
      <LogoMark size={26} />
      <div className="brand-text">
        <b>Vantara</b>
        <span>Maintenance</span>
      </div>
    </div>
  );
}
