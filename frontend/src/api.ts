import { useCallback, useEffect, useRef, useState } from "react";

export const ROLES = ["Maintenance Manager", "Planner", "EHS", "Procurement Manager", "VP Manufacturing", "Technician", "Admin"] as const;
export type Role = (typeof ROLES)[number];

type Identity = { role: Role; user: string };
const KEY = "vantara.identity";

function readIdentity(): Identity {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* storage unavailable */ }
  return { role: "Admin", user: "demo.admin" };
}

let identity: Identity = readIdentity();
const listeners = new Set<() => void>();

export function getIdentity(): Identity { return identity; }
export function setIdentity(next: Identity) {
  identity = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
export function useIdentity(): Identity {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return identity;
}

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

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", "X-Demo-Role": identity.role, "X-Demo-User": identity.user },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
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
    if (!pollMs) return () => { alive.current = false; };
    const t = setInterval(load, pollMs);
    return () => { alive.current = false; clearInterval(t); };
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
