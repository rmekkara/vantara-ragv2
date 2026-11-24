import { useState } from "react";
import { PERSONAS, Role } from "../roles";

/** Persona portrait from /personas/<slug>.jpg; falls back to the role initials until the image exists. */
export function Avatar({ role, size = 40 }: { role: Role; size?: number }) {
  const p = PERSONAS[role];
  const [failed, setFailed] = useState(false);
  return (
    <span className="persona-avatar" style={{ width: size, height: size, fontSize: Math.round(size * (p.short.length > 2 ? 0.28 : 0.36)) }} aria-hidden>
      {!failed ? <img src={`/personas/${p.slug}.jpg`} alt="" width={size} height={size} onError={() => setFailed(true)} /> : p.short}
    </span>
  );
}
