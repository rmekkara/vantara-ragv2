import { AnimatePresence, motion } from "framer-motion";
import { sfx } from "../sfx";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "./icons";
import { ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { dur, ease, popover } from "../design/motion";

/* ------------------------------------------------------------------ Popover (menus, listbox) */
export function Popover({ open, onClose, children, align = "right", width }: { open: boolean; onClose: () => void; children: ReactNode; align?: "left" | "right"; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose; // parents pass inline handlers; keep the effect keyed on `open` only
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.parentElement?.contains(e.target as Node)) closeRef.current(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div ref={ref} className="popover" {...popover}
          style={{ top: "calc(100% + 6px)", [align]: 0, width, transformOrigin: align === "right" ? "top right" : "top left" }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ------------------------------------------------------------------ Toasts */
type Toast = { id: number; tone: "ok" | "bad" | "info" | "warn"; title: string; detail?: string; cue?: "success" };
const ToastCtx = createContext<(t: Omit<Toast, "id">) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
const TONE_ICON = { ok: [CheckCircle2, "var(--green)"], bad: [XCircle, "var(--red)"], info: [Info, "var(--accent)"], warn: [AlertTriangle, "var(--orange)"] } as const;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => setItems((l) => l.filter((t) => t.id !== id)), []);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = ++seq.current;
    // sound only for outcomes that matter: refusals/failures always; success only when the caller marks a decision
    if (t.tone === "bad") sfx.error(); else if (t.cue === "success") sfx.success();
    setItems((l) => [...l.slice(-3), { ...t, id }]);
    setTimeout(() => dismiss(id), t.tone === "bad" ? 7000 : 4000);
  }, [dismiss]);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      {createPortal(
        <div className="toasts" aria-live="polite">
          <AnimatePresence initial={false}>
            {items.map((t) => {
              const [Icon, color] = TONE_ICON[t.tone];
              return (
                <motion.div layout key={t.id} className="toast" role={t.tone === "bad" ? "alert" : "status"}
                  initial={{ opacity: 0, y: 16, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.26, ease: ease.out } }}
                  exit={{ opacity: 0, scale: 0.96, transition: { duration: dur.fast, ease: ease.out } }}>
                  <Icon size={18} className="t-icon" color={color} />
                  <div style={{ minWidth: 0 }}><b>{t.title}</b>{t.detail && <span>{t.detail}</span>}</div>
                  <button aria-label="Dismiss" onClick={() => dismiss(t.id)}><X size={14} /></button>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  );
}

/* ------------------------------------------------------------------ Confirm dialog */
type ConfirmOpts = { title: string; body: string; confirmLabel?: string; tone?: "danger" | "default"; icon?: ReactNode };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const ask = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setState({ ...o, resolve })), []);
  const close = (v: boolean) => { state?.resolve(v); setState(null); };
  useEffect(() => {
    if (!state) return;
    const prev = document.activeElement as HTMLElement | null;
    setTimeout(() => confirmBtn.current?.focus(), 30);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(false); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); prev?.focus(); };
  }, [state]);
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      {createPortal(
        <AnimatePresence>
          {state && (
            <motion.div className="scrim" key="scrim" onMouseDown={(e) => e.target === e.currentTarget && close(false)}
              initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.26, ease: ease.out } }} exit={{ opacity: 0, transition: { duration: dur.fast, ease: ease.out } }}>
              <motion.div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title"
                initial={{ opacity: 0, scale: 0.96, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0, transition: { duration: 0.26, ease: ease.out } }}
                exit={{ opacity: 0, scale: 0.96, y: 8, transition: { duration: dur.fast, ease: ease.out } }}>
                {state.icon}
                <h2 id="dlg-title">{state.title}</h2>
                <p>{state.body}</p>
                <div className="actions">
                  <button onClick={() => close(false)}>Cancel</button>
                  <button ref={confirmBtn} className={state.tone === "danger" ? "danger" : "primary"} onClick={() => close(true)}>{state.confirmLabel ?? "Confirm"}</button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </ConfirmCtx.Provider>
  );
}
