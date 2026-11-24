import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion } from "framer-motion";
import { ReactNode, useEffect, useRef, useState } from "react";
import { collapse, dur, ease, fadeSwap } from "../design/motion";

/** Page wrapper: route enter/exit (out 140ms, in 280ms). */
export function Page({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0, transition: { duration: 0.28, ease: ease.out } }}
      exit={{ opacity: 0, y: -6, transition: { duration: 0.14, ease: ease.out } }}
    >
      {children}
    </motion.div>
  );
}

/** Crossfade whenever `k` changes - for text, values, loading->content swaps. */
export function Swap({ k, children, inline = false, className }: { k: string | number | null | undefined; children: ReactNode; inline?: boolean; className?: string }) {
  const Tag = inline ? motion.span : motion.div;
  return (
    <span className={className} style={inline ? { display: "inline-grid" } : { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", minWidth: 0 }}>
      <AnimatePresence initial={false} mode="popLayout">
        {/* minWidth 0: a wide table inside scrolls in its own box instead of widening the page */}
        <Tag key={String(k)} {...fadeSwap} style={{ gridArea: "1 / 1", minWidth: inline ? undefined : 0 }}>
          {children}
        </Tag>
      </AnimatePresence>
    </span>
  );
}

/** Height + opacity disclosure. Children only render while open (and during exit). */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div key="c" {...collapse} style={{ overflow: "hidden" }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Presence for conditionally rendered blocks: mounts with a height reveal, unmounts with a collapse. */
export function Presence({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial>
      {show && (
        <motion.div key="p" initial={{ height: 0, opacity: 0 }} animate={collapse.animate} exit={collapse.exit} style={{ overflow: "hidden" }}>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Tween numbers from their previous value (450ms ease-out). */
export function AnimatedNumber({ value, format = (n) => Math.round(n).toLocaleString("en-IN") }: { value: number; format?: (n: number) => string }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(value);
  const [text, setText] = useState(format(value));
  const first = useRef(true);
  useEffect(() => {
    if (first.current || reduce) {
      first.current = false;
      mv.set(value);
      setText(format(value));
      return;
    }
    const c = animate(mv, value, { duration: 0.45, ease: ease.out, onUpdate: (v) => setText(format(v)) });
    return () => c.stop();
  }, [value]);
  return <span className="tnum">{text}</span>;
}

/** Fade+rise list item for framer-driven lists (exits collapse). */
export const listItem = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: dur.base, ease: ease.out } },
  exit: { opacity: 0, scale: 0.98, transition: { duration: dur.fast, ease: ease.out } },
};
