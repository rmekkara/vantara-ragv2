import { AnimatePresence, motion } from "framer-motion";
import { sfx } from "../sfx";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "./icons";
import { ReactNode, createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { dur, ease, popover } from "../design/motion";

/* ------------------------------------------------------------------ Popover (menus, listbox) */
/** Menus and listboxes. Drawn at the top level of the page (portal, fixed position) against the element that
    opened it, so no clipping container (toolbar, table panel) can cut it off. Opens below, flips above when there
    is more room there, stays inside the window, and scrolls internally if it is taller than the space. */
const GAP = 6, EDGE = 8;
type Place = { left: number; top?: number; bottom?: number; maxHeight: number; up: boolean };

export function Popover({ open, onClose, children, align = "right", width }: { open: boolean; onClose: () => void; children: ReactNode; align?: "left" | "right"; width?: number }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose; // parents pass inline handlers; keep the effect keyed on `open` only

  const measure = useCallback(() => {
    const host = anchor.current?.parentElement;
    if (!host) return;
    const r = host.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.min(width ?? ref.current?.offsetWidth ?? 240, vw - 2 * EDGE);
    const h = ref.current?.scrollHeight ?? 0;
    const below = vh - r.bottom - GAP - EDGE, above = r.top - GAP - EDGE;
    const up = h > below && above > below;
    let left = align === "right" ? r.right - w : r.left;
    left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
    setPlace(up ? { left, bottom: vh - r.top + GAP, maxHeight: above, up } : { left, top: r.bottom + GAP, maxHeight: below, up });
  }, [align, width]);

  useLayoutEffect(() => { if (open) measure(); else setPlace(null); }, [open, measure]);
  useEffect(() => {
    if (!open) return;
    const inside = (t: Node) => ref.current?.contains(t) || anchor.current?.parentElement?.contains(t);
    const onDoc = (e: MouseEvent) => { if (!inside(e.target as Node)) closeRef.current(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); };
    const onMove = () => measure();
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true); // capture: any scrolling container moves the anchor
    const ro = new ResizeObserver(onMove);
    if (ref.current) ro.observe(ref.current);
    return () => {
      document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onMove); window.removeEventListener("scroll", onMove, true); ro.disconnect();
    };
  }, [open, measure]);

  return (
    <>
      <span ref={anchor} hidden />
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div ref={ref} className="popover" {...popover}
              style={{ position: "fixed", left: place?.left ?? -9999, top: place?.top, bottom: place?.bottom, width, maxHeight: place?.maxHeight,
                overflowY: "auto", visibility: place ? "visible" : "hidden",
                transformOrigin: `${place?.up ? "bottom" : "top"} ${align === "right" ? "right" : "left"}` }}>
              {children}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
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
type ConfirmOpts = { title: string; body: string; confirmLabel?: string; cancelLabel?: string; tone?: "danger" | "default"; icon?: ReactNode };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const cancelBtn = useRef<HTMLButtonElement>(null);
  const ask = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setState({ ...o, resolve })), []);
  const close = (v: boolean) => { state?.resolve(v); setState(null); };
  useEffect(() => {
    if (!state) return;
    const prev = document.activeElement as HTMLElement | null;
    // destructive dialogs start on the safe button, so Enter never destroys anything by accident
    setTimeout(() => (state.tone === "danger" ? cancelBtn : confirmBtn).current?.focus(), 30);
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
                  <button ref={cancelBtn} onClick={() => close(false)}>{state.cancelLabel ?? "Cancel"}</button>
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
