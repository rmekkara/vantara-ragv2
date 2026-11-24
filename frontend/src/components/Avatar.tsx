import { PERSONAS, Role } from "../roles";

/** Role badge: the role's initials on a raised square tile (no photos, by product decision). */
export function Avatar({ role, size = 40 }: { role: Role; size?: number }) {
  const p = PERSONAS[role];
  return (
    <span className="persona-avatar" style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * (p.short.length > 2 ? 0.28 : 0.36))) }} aria-hidden>
      {p.short}
    </span>
  );
}
