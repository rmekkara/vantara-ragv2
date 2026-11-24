import { AnimatePresence, LayoutGroup, motion } from "framer-motion";
import { Check, ChevronsUpDown, Search } from "./icons";
import { KeyboardEvent, ReactNode, useId, useMemo, useRef, useState } from "react";
import { dur, ease, spring } from "../design/motion";
import { Popover } from "./overlays";

/* ------------------------------------------------------------------ Segmented control */
export function Segmented<T extends string>({ value, onChange, options, label, disabled, title }: { value: T; onChange: (v: T) => void; options: [T, ReactNode][]; label: string; disabled?: boolean; title?: string }) {
  const id = useId();
  const onKey = (e: KeyboardEvent) => {
    if (disabled) return;
    const i = options.findIndex(([v]) => v === value);
    if (e.key === "ArrowRight") onChange(options[(i + 1) % options.length][0]);
    if (e.key === "ArrowLeft") onChange(options[(i - 1 + options.length) % options.length][0]);
  };
  return (
    <LayoutGroup id={id}>
      <div className={`segmented ${disabled ? "is-disabled" : ""}`} role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} title={title} onKeyDown={onKey}>
        {options.map(([v, l]) => (
          <button key={v} role="radio" aria-checked={v === value} tabIndex={v === value ? 0 : -1} disabled={disabled} onClick={() => onChange(v)}>
            {v === value && <motion.span layoutId="thumb" className="thumb" transition={spring} />}
            {l}
          </button>
        ))}
      </div>
    </LayoutGroup>
  );
}

/* ------------------------------------------------------------------ Tabs with sliding underline + directional content */
export function useTabs<T extends string>(tabs: readonly T[], initial?: T) {
  const [state, setState] = useState<{ tab: T; dir: number }>({ tab: initial ?? tabs[0], dir: 0 });
  const set = (t: T) => setState((s) => ({ tab: t, dir: Math.sign(tabs.indexOf(t) - tabs.indexOf(s.tab)) }));
  return { tab: state.tab, dir: state.dir, set };
}

export function TabBar<T extends string>({ tabs, value, onChange }: { tabs: readonly T[]; value: T; onChange: (t: T) => void }) {
  const id = useId();
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.indexOf(value);
    if (e.key === "ArrowRight") onChange(tabs[(i + 1) % tabs.length]);
    if (e.key === "ArrowLeft") onChange(tabs[(i - 1 + tabs.length) % tabs.length]);
  };
  return (
    <LayoutGroup id={id}>
      <div className="tabs" role="tablist" onKeyDown={onKey}>
        {tabs.map((t) => (
          <button key={t} role="tab" aria-selected={t === value} tabIndex={t === value ? 0 : -1} onClick={() => onChange(t)}>
            {t}
            {t === value && <motion.span layoutId="underline" className="underline" transition={spring} />}
          </button>
        ))}
      </div>
    </LayoutGroup>
  );
}

export function TabPanel({ k, dir, children }: { k: string; dir: number; children: ReactNode }) {
  return (
    <AnimatePresence mode="wait" initial={false} custom={dir}>
      <motion.div key={k} role="tabpanel" custom={dir}
        variants={{
          enter: (d: number) => ({ opacity: 0, x: d * 12 }),
          center: { opacity: 1, x: 0, transition: { duration: 0.22, ease: ease.out } },
          leave: (d: number) => ({ opacity: 0, x: d * -12, transition: { duration: dur.micro, ease: ease.out } }),
        }}
        initial="enter" animate="center" exit="leave">
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/* ------------------------------------------------------------------ Searchable listbox (replaces native select) */
export type Option = { value: string; label: string; hint?: string; tone?: string };

export function Listbox({ value, onChange, options, placeholder = "Select…", width = 300, label }: { value: string; onChange: (v: string) => void; options: Option[]; placeholder?: string; width?: number; label: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const shown = useMemo(() => options.filter((o) => (o.label + " " + (o.hint ?? "")).toLowerCase().includes(q.toLowerCase())), [options, q]);
  const cur = options.find((o) => o.value === value);
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(""); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(shown.length - 1, a + 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === "Enter" && shown[active]) pick(shown[active].value);
  };
  return (
    <div style={{ position: "relative", display: "inline-block" }}>
      <button className="picker-trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => { setOpen((o) => !o); setActive(0); setTimeout(() => inputRef.current?.focus(), 40); }}>
        <span>{cur ? <><span className="id">{cur.label}</span> <span className="muted small">{cur.hint}</span></> : <span className="muted">{placeholder}</span>}</span>
        <ChevronsUpDown size={14} color="var(--label-3)" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} align="left" width={width}>
        <div style={{ position: "relative" }}>
          <Search size={14} style={{ position: "absolute", left: 10, top: 8, color: "var(--label-3)" }} />
          <input ref={inputRef} className="listbox-search" style={{ paddingLeft: 30 }} value={q} placeholder="Search" onKeyDown={onKey}
            onChange={(e) => { setQ(e.target.value); setActive(0); }} aria-label="Filter options" />
        </div>
        <div className="listbox-scroll" role="listbox" aria-label={label}>
          {shown.map((o, i) => (
            <button key={o.value} role="option" aria-selected={o.value === value} data-active={i === active} className="menu-item"
              onMouseEnter={() => setActive(i)} onClick={() => pick(o.value)}>
              <span className="id">{o.label}</span>
              <span className="muted small" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{o.hint}</span>
              {o.tone && <span className={`badge b-${o.tone}`} style={{ marginLeft: 4 }}>{o.tone === "bad" ? "HIGH" : "MED"}</span>}
              {o.value === value && <Check size={14} className="check" />}
            </button>
          ))}
          {!shown.length && <div className="menu-caption">No matches</div>}
        </div>
      </Popover>
    </div>
  );
}
