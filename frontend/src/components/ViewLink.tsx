import { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useIdentity } from "../api";
import { canView, viewForPath } from "../roles";

/** A link that only links when the signed-in role may open the target page; otherwise plain text,
    so no role is sent to a "Not available" screen. */
export function ViewLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const { role } = useIdentity();
  return canView(role, viewForPath(to)) ? <Link to={to} className={className}>{children}</Link> : <span className={className}>{children}</span>;
}
