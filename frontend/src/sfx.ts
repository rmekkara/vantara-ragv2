/* Sound cues - for events, not interactions (design spec §3c, sound policy).
   Plays only when something meaningful happens:
     success  - a consequential decision was recorded (approve/reject, start/cancel work, job handover /
                close / return, SOP withdrawn or reinstated)
     error    - the server refused an action or something failed
     needsYou - something new landed in your queue while you may be looking elsewhere
     signin   - once, when you sign in
     confirm  - the single blip when you turn sound back on, so you know it works
   Routine input (presses, hovers, toggles, menus) is silent. Each cue plays its recorded file from
   /sfx/<file>.mp3; if the file is unavailable it falls back to a synthesised tone. Mutable from the
   toolbar, remembered per browser; audio starts only after the first user gesture. */

type Cue = "success" | "error" | "needsYou" | "signin" | "confirm";
const FILE: Record<Cue, string> = { success: "success", error: "error", needsYou: "warn", signin: "signin", confirm: "toggle" };
const KEY = "vantara.sfx";
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let samples: GainNode | null = null;
let enabled = (() => { try { return localStorage.getItem(KEY) !== "off"; } catch { return true; } })();
const listeners = new Set<() => void>();
const buffers = new Map<Cue, AudioBuffer>();
const lastPlayed = new Map<Cue, number>();

// Fetch the (small) files as soon as the page loads - no gesture is needed to download - so the very
// first cue (usually the sign-in chime) can use the recording instead of the synthesised fallback.
const bytes = new Map<Cue, Promise<ArrayBuffer | null>>();
if (typeof window !== "undefined") {
  (Object.keys(FILE) as Cue[]).forEach((cue) => {
    bytes.set(cue, fetch(`/sfx/${FILE[cue]}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null));
  });
}

function decode(c: AudioContext, cue: Cue): Promise<AudioBuffer | null> {
  const have = buffers.get(cue);
  if (have) return Promise.resolve(have);
  return (bytes.get(cue) ?? Promise.resolve(null))
    .then((b) => (b ? c.decodeAudioData(b.slice(0)) : null)) // slice: decodeAudioData detaches its input
    .then((buf) => { if (buf) buffers.set(cue, buf); return buf; })
    .catch(() => null);
}

function audio(): AudioContext | null {
  if (!enabled) return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.16; // synthesised fallback
    master.connect(ctx.destination);
    samples = ctx.createGain();
    samples.gain.value = 0.4; // recorded files (already levelled against each other)
    samples.connect(ctx.destination);
    const c = ctx;
    (Object.keys(FILE) as Cue[]).forEach((cue) => { decode(c, cue); });
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

/** Synthesised fallback: a soft tone with a fast attack and exponential release. */
function tone(freq: number, at: number, dur: number, { type = "sine" as OscillatorType, gain = 0.18, cutoff = 6000 } = {}) {
  const c = audio();
  if (!c || !master) return;
  const t = c.currentTime + at;
  const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  f.type = "lowpass";
  f.frequency.value = cutoff;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f).connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

const FALLBACK: Record<Cue, () => void> = {
  success: () => { tone(784, 0, 0.18, { gain: 0.12 }); tone(1175, 0.07, 0.28, { gain: 0.1 }); },
  error: () => { tone(330, 0, 0.16, { type: "triangle", gain: 0.12, cutoff: 1800 }); tone(247, 0.1, 0.24, { type: "triangle", gain: 0.12, cutoff: 1600 }); },
  needsYou: () => { tone(880, 0, 0.12, { type: "triangle", gain: 0.08, cutoff: 3000 }); tone(880, 0.14, 0.12, { type: "triangle", gain: 0.07, cutoff: 3000 }); },
  signin: () => { tone(523, 0, 0.22, { gain: 0.09 }); tone(784, 0.08, 0.26, { gain: 0.08 }); tone(1047, 0.16, 0.42, { gain: 0.08 }); },
  confirm: () => tone(990, 0, 0.06, { gain: 0.05 }),
};

/** Never stack: the same cue within this window is skipped (e.g. several approvals arriving together). */
const MIN_GAP_MS: Record<Cue, number> = { success: 400, error: 400, needsYou: 5000, signin: 1000, confirm: 200 };

function play(cue: Cue) {
  const now = performance.now();
  if (now - (lastPlayed.get(cue) ?? -1e9) < MIN_GAP_MS[cue]) return;
  lastPlayed.set(cue, now);
  try {
    const c = audio();
    if (!c) return;
    const start = (buf: AudioBuffer) => {
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(samples!);
      src.start();
    };
    const ready = buffers.get(cue);
    if (ready) { start(ready); return; }
    // not decoded yet: wait briefly for the recording; fall back to the synthesised tone if it can't arrive in time
    let done = false;
    const timer = window.setTimeout(() => { if (!done) { done = true; FALLBACK[cue](); } }, 150);
    decode(c, cue).then((buf) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      if (buf) start(buf); else FALLBACK[cue]();
    });
  } catch { /* audio unavailable: stay silent */ }
}

export const sfx = {
  success: () => play("success"),
  error: () => play("error"),
  needsYou: () => play("needsYou"),
  signin: () => play("signin"),
  get enabled() { return enabled; },
  setEnabled(v: boolean) {
    enabled = v;
    try { localStorage.setItem(KEY, v ? "on" : "off"); } catch { /* ignore */ }
    listeners.forEach((l) => l());
    if (v) play("confirm");
  },
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
};
