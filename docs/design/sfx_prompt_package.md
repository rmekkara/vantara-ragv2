# Vantara sound cues: Higgsfield prompt package

Ten short UI sounds for the app. Today they are synthesised in the browser (`frontend/src/sfx.ts`); generated
files would replace them one for one. The sound should match the "glass control room" design: calm, precise,
glassy, never playful. People hear these dozens of times an hour on a plant-floor desk, so restraint matters
more than character.

## 1. Sound identity (add to every prompt)

> Minimal premium software interface sound for an industrial control-room app. Clean, soft, precise and glassy,
> like a fingertip on thick frosted glass or a well-machined switch. Dry and close, with very little room reverb.
> Mid-to-high register, warm and never harsh. No music, no melody beyond two or three notes, no voice, no
> background noise. Instant start with no silence before the sound.

Negative prompt (if the tool supports one):

> music, melody, drums, voice, speech, synth bass, 8-bit, game, cartoon, sci-fi laser, whoosh, swoosh, explosion,
> reverb tail, echo, hiss, background noise, distortion, harsh, shrill, loud, long

## 2. Delivery spec

| Item | Spec |
|---|---|
| Format | MP3, 48 kHz, mono, 160 kbps or higher (keep a WAV master if the tool offers one) |
| Start | Sound begins within 5 ms of the file start: trim any leading silence |
| End | Natural fade to silence; trim trailing silence after the fade |
| Level | Peaks around −6 dBFS. Don't normalise every file to the same loudness: ticks should be quieter than chimes |
| Takes | Generate 3–4 takes per cue; pick the one that sounds most like it belongs with the others |
| Folder | Save to `frontend/public/sfx/` with the exact file names below |

## 3. The cues

Listen to them together before you finish: the set should sound like one family.

| # | File | Plays when | Length | Prompt (add the sound identity above) |
|---|---|---|---|---|
| 1 | `press.mp3` | Any button is pressed; clicking a machine on the 3D floor | 60–90 ms | A single soft, muted press of a premium glass key. A short tactile "tock" with a tiny glassy top note, felt more than heard. |
| 2 | `tick.mp3` | Hovering over a machine on the 3D plant floor | 25–40 ms | An extremely short, quiet, high, dry tick, like a precision dial clicking one notch. Barely there. |
| 3 | `toggle.mp3` | Switching a toggle (plant, crew, risk filter), a tab, a checkbox or a job step; turning sound on | 70–100 ms | A crisp, light two-part click of a small machined toggle switch snapping into position, slightly brighter than a button press. |
| 4 | `success.mp3` | A decision or action is confirmed (approval recorded, job closed, settings saved) | 300–450 ms | A gentle, confident two-note rising chime on soft glass, a perfect fifth apart, quick attack and a short clean decay. Reassuring, not celebratory. |
| 5 | `error.mp3` | The server refuses an action or something fails | 350–500 ms | A soft, low two-note falling tone, a muted glass "thunk" then a lower one. Serious but calm, never a buzzer or alarm. |
| 6 | `warn.mp3` | A warning message (something needs attention) | 250–350 ms | Two short, identical, mid-pitch soft pings in quick succession, like a polite instrument-panel notice. Attention without alarm. |
| 7 | `signin.mp3` | Choosing a role on the sign-in page | 600–800 ms | A short three-note ascending glass chime that settles and resolves: a calm "welcome, systems ready" moment. Elegant and understated. |
| 8 | `signout.mp3` | Switch role / sign out | 400–550 ms | A soft two-note descending glass chime, a quiet "goodbye" that mirrors the sign-in sound in reverse. |
| 9 | `open.mp3` | A menu or popover opens (role menu, pickers) | 100–140 ms | A very short, soft upward glassy blip, like a pane sliding open a few millimetres. Light and airy, no whoosh. |
| 10 | `close.mp3` *(optional, not used yet)* | A menu or dialog closes | 80–120 ms | The same glassy blip as "open" but moving downward and slightly softer. |

## 4. Sound policy (what the app actually plays)

Sound is for events, not interactions. Routine input (button presses, hovers, toggles, tabs, menus opening
and closing) is silent: it is already visible, and sounding it makes a work tool feel like a game. Following
ISA-18.2 alarm practice, an audible cue should mean "this matters" or "act on this", so it stays rare.

| Cue | File used | Plays when |
|---|---|---|
| Success | `success.mp3` | A consequential decision is recorded: approve / reject / acknowledge, start or cancel a workflow, job handover, job close, machine returned, SOP withdrawn or reinstated. Not for routine saves. |
| Error | `error.mp3` | The server refuses an action or something fails. |
| Needs you | `warn.mp3` | Something new lands in your own queue: an approval for your role; for technicians a job handed over to or assigned to their crew; for shift supervisors a job ready for handover or return. Silent for what was already there at sign-in; at most once every 5 s. |
| Sign in | `signin.mp3` | Once, when you choose a role. |
| Sound on | `toggle.mp3` | The one blip when you turn sound back on, so you know it works. |

Delivered but not used (kept in the delivery zip, not shipped in the app): `press`, `tick`, `open`, `close`,
`signout`.

## 5. Rules the app keeps

- Sound stays optional: the speaker button in the toolbar mutes everything and is remembered per browser.
- Alarms on the plant floor are never sound-only. Every cue repeats something already shown on screen.
- If a file is missing or fails to load, the app falls back to a synthesised sound for that cue.
- Volume: recorded files play at 40 % gain (halved at the product owner's request).
- Repeats are throttled per cue (several approvals arriving together give one ping).

## 6. Hand-back checklist

1. All ten (or nine) files are in `frontend/public/sfx/` with the names above.
2. Each starts instantly; none is longer than its range.
3. Played in a row, they sound like one set.
4. Tell Claude they're in: the app gets switched to play the files (with the synthesised sounds kept as a
   fallback), then checked in the browser and committed.
