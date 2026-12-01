import { useCallback, useEffect, useRef, useState } from "react";
import { ROLES, Role, PLANT_SCOPED, ROLE_INFO } from "./roles";

export { ROLES };
export type { Role };

/** Demo sign-in (login page buttons). Capstone role simulation, NOT production IAM - the server enforces every rule. */
export type Identity = { role: Role; user: string; plant?: string | null; crew?: string | null };
const KEY = "vantara.identity.v2";

function readIdentity(): Identity | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw);
      if (v && (ROLES as readonly string[]).includes(v.role)) return v;
    }
  } catch { /* storage unavailable */ }
  return null;
}

let identity: Identity | null = readIdentity();
const listeners = new Set<() => void>();

export function getIdentity(): Identity | null { return identity; }
export function setIdentity(next: Identity | null) {
  identity = next;
  try { next ? localStorage.setItem(KEY, JSON.stringify(next)) : localStorage.removeItem(KEY); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
export const signOut = () => setIdentity(null);

export const PLANTS: [string, string][] = [["P1", "Plant 1 · Pune"], ["P2", "Plant 2 · Hosur"], ["P3", "Plant 3 · Manesar"]];

/** Identity for a role with a plant and crew chosen in the dashboard header (plant roles only; crew for technicians). */
export function withScope(role: Role, plant: string, crew: string): Identity {
  const scoped = PLANT_SCOPED.includes(role);
  const tech = role === "Technician";
  return {
    role,
    user: ROLE_INFO[role].handle + (scoped ? `.${plant.toLowerCase()}${tech ? crew.toLowerCase() : ""}` : ""),
    plant: scoped ? plant : null,
    crew: tech ? crew : null,
  };
}
export function useSession(): Identity | null {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return identity;
}
/** Signed-in identity (pages only render after sign-in). */
export function useIdentity(): Identity {
  return useSession() ?? { role: "Technician", user: "signed-out" };
}
export const crewLabel = (id: Identity | null) => (id?.plant && id.role === "Technician" ? `${id.plant} crew ${id.crew ?? "A"}` : null);
export const scopeLabel = (id: Identity) => (PLANT_SCOPED.includes(id.role) && id.plant ? (crewLabel(id) ?? `Plant ${id.plant.slice(1)}`) : null);

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown) {
    super(typeof body === "object" && body && "detail" in body ? fmtDetail((body as { detail: unknown }).detail) : `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}
function fmtDetail(d: unknown): string {
  if (typeof d === "string") return d;
  if (d && typeof d === "object") {
    const o = d as Record<string, unknown>;
    if (o.dependency) return `${o.dependency} ${o.kind ?? ""}: ${o.detail ?? ""}`.trim();
    if (o.detail) return String(o.detail);
  }
  return JSON.stringify(d);
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const formDataBody = opts.body instanceof FormData ? opts.body : null;
  const res = await fetch(path, {
    method: opts.method ?? "GET",
    signal: opts.signal,
    headers: {
      ...(formDataBody ? {} : { "Content-Type": "application/json" }),
      ...(identity ? { "X-Demo-Role": identity.role, "X-Demo-User": identity.user } : {}),
      ...(identity?.plant ? { "X-Demo-Plant": identity.plant } : {}),
      ...(identity?.crew ? { "X-Demo-Crew": identity.crew } : {}),
    },
    body: opts.body === undefined ? undefined : formDataBody ?? JSON.stringify(opts.body),
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new ApiError(res.status, data);
  if ((opts.method ?? "GET") !== "GET") dataChanged();
  return data as T;
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await fetch(path, {
    headers: {
      ...(identity ? { "X-Demo-Role": identity.role, "X-Demo-User": identity.user } : {}),
      ...(identity?.plant ? { "X-Demo-Plant": identity.plant } : {}),
      ...(identity?.crew ? { "X-Demo-Crew": identity.crew } : {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    let body: unknown = text;
    try { body = text ? JSON.parse(text) : null; } catch { /* retain response text */ }
    throw new ApiError(res.status, body);
  }
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* After any successful write, every mounted useApi reloads at once (and again shortly after, because
   workflows continue in the background), so counters, the hero card and lists never show stale state. */
const changeListeners = new Set<() => void>();
let changeTimers: number[] = [];
export function dataChanged() {
  changeTimers.forEach((t) => window.clearTimeout(t));
  changeTimers = [150, 1500, 4000].map((ms) => window.setTimeout(() => changeListeners.forEach((l) => l()), ms));
}

/** Fetch + optional polling. Returns {data, error, loading, reload}. */
export function useApi<T = any>(path: string | null, pollMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (alive.current) { setData(d); setError(null); }
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    alive.current = true;
    load();
    changeListeners.add(load);
    if (!pollMs) return () => { alive.current = false; changeListeners.delete(load); };
    const t = setInterval(load, pollMs);
    return () => { alive.current = false; clearInterval(t); changeListeners.delete(load); };
  }, [load, pollMs]);
  return { data, error, loading, reload: load };
}

export const inr = (n: number | null | undefined) => (n === null || n === undefined ? "–" : "₹" + Math.round(n).toLocaleString("en-IN"));
export const inrShort = (n: number | null | undefined) => {
  if (n === null || n === undefined) return "–";
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  return "₹" + Math.round(n).toLocaleString("en-IN");
};
export const fmtTs =(s?: string | null) => (s ? s.replace("T", " ").slice(0, 16) : "–");
export const pct = (x?: number | null) => (x === null || x === undefined ? "–" : `${Math.round(x * 100)}%`);
