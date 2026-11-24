/* Pointer-driven 2.5D tilt (design spec §3c): .kpi and .tilt elements lean up to 4 degrees
   toward the pointer. One rAF-throttled listener; nothing runs under reduced motion. */

const TILT = ".kpi, .tilt";
const MAX_TILT = 4;

export function installMaterialEffects(): () => void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  let x = -9999, y = -9999, queued = false;
  let tilted: HTMLElement | null = null;

  const frame = () => {
    queued = false;
    const hit = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(TILT) ?? null;
    if (tilted && tilted !== hit) { tilted.style.setProperty("--rx", "0deg"); tilted.style.setProperty("--ry", "0deg"); }
    tilted = hit;
    if (hit) {
      const r = hit.getBoundingClientRect();
      const px = (x - r.left) / r.width - 0.5, py = (y - r.top) / r.height - 0.5;
      hit.style.setProperty("--ry", `${(px * MAX_TILT * 2).toFixed(2)}deg`);
      hit.style.setProperty("--rx", `${(-py * MAX_TILT * 2).toFixed(2)}deg`);
    }
  };
  const onMove = (e: PointerEvent) => {
    x = e.clientX; y = e.clientY;
    if (!queued) { queued = true; requestAnimationFrame(frame); }
  };
  const onLeave = () => { x = y = -9999; if (!queued) { queued = true; requestAnimationFrame(frame); } };
  window.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", onLeave);
  return () => { window.removeEventListener("pointermove", onMove); document.removeEventListener("pointerleave", onLeave); };
}
