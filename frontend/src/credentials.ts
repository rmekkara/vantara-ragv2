/* Client-side demo accounts for standard roles. Agent Manager credentials are checked by the API.
   Demo only, not production IAM. The user IDs match each role's handle in roles.ts. */
import { Role } from "./roles";

export type Account = { role: Role; username: string; password: string };

export const ACCOUNTS: Account[] = [
  { role: "Technician", username: "tech", password: "5rF1N4lbegWU" },
  { role: "Shift Supervisor", username: "supervisor", password: "CE8ToFup64wQ" },
  { role: "Maintenance Manager", username: "maint.mgr", password: "YDi0TITAW1jJ" },
  { role: "Production Planner", username: "planner", password: "A3zDBRBShp0o" },
  { role: "Procurement Manager", username: "procurement", password: "oQGLDJJxKeCS" },
  { role: "EHS Approver", username: "ehs", password: "t2dk4eTDRTRO" },
  { role: "VP Manufacturing", username: "vp.mfg", password: "Pl9ZUOIZPvxN" },
  { role: "Plant Head", username: "plant.head", password: "YC3i6j2sJhst" },
  { role: "Product Owner", username: "product.owner", password: "bpfOMo4h7Ly0" },
  { role: "IT/OT Admin", username: "itot.admin", password: "F2bIMv2sEXom" },
];

/** Returns the account for a matching user ID and password (user ID is case-insensitive), or null. */
export function authenticate(username: string, password: string): Account | null {
  const u = username.trim().toLowerCase();
  return ACCOUNTS.find((a) => a.username === u && a.password === password) ?? null;
}
