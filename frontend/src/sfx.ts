/* UI sound cues, synthesised with Web Audio (no audio files). Quiet by default, mutable from
   the toolbar, remembered per browser. Audio starts only after the first user gesture. */

type Cue = "press" | "tick" | "toggle" | "success" | "error" | "warn" | "signin" | "signout" | "open" | "close";
const KEY = "vantara.sfx";
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = (() => { try { return localStorage.getItem(KEY) !== "off"; } catch { return true; } })();
const listeners = new Set<() => void>();
let lastAt = 0;

function audio(): AudioContext | null {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.32;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

/** A soft tone with a fast attack and exponential release. */
function tone(freq: number, at: number, dur: number, { type = "sine" as OscillatorType, gain = 0.18, glide = 0, cutoff = 6000 } = {}) {
  const c = audio();
  if (!c || !master) return;
  const t = c.currentTime + at;
  const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(freq * glide, t + dur);
  f.type = "lowpass";
  f.frequency.value = cutoff;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** A short filtered noise burst (the soft "tock" of a pressed glass key). */
function knock(at = 0, freq = 1400, gain = 0.12) {
  const c = audio();
  if (!c || !master) return;
  const t = c.currentTime + at;
  const len = Math.floor(c.sampleRate * 0.04);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  src.buffer = buf;
  f.type = "bandpass";
  f.frequency.value = freq;
  f.Q.value = 4;
  g.gain.value = gain;
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

const CUES: Record<Cue, () => void> = {
  press: () => { knock(0, 1500, 0.14); tone(660, 0, 0.06, { gain: 0.05 }); },
  tick: () => knock(0, 2600, 0.05),
  toggle: () => { knock(0, 1900, 0.09); tone(990, 0.005, 0.05, { gain: 0.035 }); },
  success: () => { tone(784, 0, 0.18, { gain: 0.12 }); tone(1175, 0.07, 0.28, { gain: 0.1 }); },
  error: () => { tone(330, 0, 0.16, { type: "triangle", gain: 0.12, cutoff: 1800 }); tone(247, 0.1, 0.24, { type: "triangle", gain: 0.12, cutoff: 1600 }); },
  warn: () => { tone(880, 0, 0.12, { type: "triangle", gain: 0.08, cutoff: 3000 }); tone(880, 0.14, 0.12, { type: "triangle", gain: 0.07, cutoff: 3000 }); },
  signin: () => { tone(523, 0, 0.22, { gain: 0.09 }); tone(784, 0.08, 0.26, { gain: 0.08 }); tone(1047, 0.16, 0.42, { gain: 0.08 }); },
  signout: () => { tone(784, 0, 0.18, { gain: 0.07 }); tone(523, 0.08, 0.3, { gain: 0.07 }); },
  open: () => tone(520, 0, 0.12, { gain: 0.05, glide: 1.5, cutoff: 3000 }),
  close: () => tone(700, 0, 0.1, { gain: 0.04, glide: 0.6, cutoff: 2500 }),
};

function play(c: Cue) {
  const now = performance.now();
  if ((c === "press" || c === "tick") && now - lastAt < 40) return; // no machine-gun clicks
  lastAt = now;
  try { CUES[c](); } catch { /* audio unavailable: stay silent */ }
}

export const sfx = {
  press: () => play("press"), tick: () => play("tick"), toggle: () => play("toggle"), success: () => play("success"), error: () => play("error"),
  warn: () => play("warn"), signin: () => play("signin"), signout: () => play("signout"), open: () => play("open"), close: () => play("close"),
  get enabled() { return enabled; },
  setEnabled(v: boolean) {
    enabled = v;
    try { localStorage.setItem(KEY, v ? "on" : "off"); } catch { /* ignore */ }
    listeners.forEach((l) => l());
    if (v) play("toggle");
  },
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
};

/** One global listener: every enabled button press clicks, unless the button opts out or plays its own cue. */
export function installPressSounds() {
  const onDown = (e: PointerEvent) => {
    const el = (e.target as HTMLElement | null)?.closest?.("button, [role='tab'], [role='radio'], a.nav-item, input[type='checkbox']") as HTMLElement | null;
    if (!el || (el as HTMLButtonElement).disabled || el.closest("[data-sfx='off']")) return;
    const own = el.closest("[data-sfx]")?.getAttribute("data-sfx");
    if (own && own !== "press") return;
    if (el.getAttribute("role") === "radio" || el.getAttribute("role") === "tab" || (el as HTMLInputElement).type === "checkbox") play("toggle");
    else play("press");
  };
  window.addEventListener("pointerdown", onDown, { capture: true, passive: true });
  return () => window.removeEventListener("pointerdown", onDown, { capture: true });
}
