# Handoff Spec: Vantara Maintenance — UI/UX redesign

Designer → developer handoff for the full web app (13 pages + shared shell).
Skills applied: `frontend-design` (direction), `web-animation-design` (motion), `design:design-handoff` (spec format).

---

## 1. Overview

**Who uses it:** maintenance managers, planners, EHS, procurement, VP, technicians — people making
safety- and money-relevant decisions under time pressure on a desktop, 8 h a day.

**Direction — "Pro app, not dashboard".** The product should feel like an Apple first-party pro tool
(Xcode Organizer, Final Cut inspector, Health): calm neutral canvas, a translucent sidebar *material*,
content on soft rounded cards, one accent colour (system blue), semantic system colours used only for
status, line icons in the SF Symbols idiom, large-title page headers, tabular numerals, and motion that
explains *where things come from and go to*.

**The one thing to remember:** the workflow detail reads like a living timeline — each stage lights up
in sequence, approvals slide in as cards you act on, and every state change visibly transitions.

**Hard rules carried from the product spec:** no gradients, no robot / brain / sparkle "AI" metaphors,
no decorative chrome, explicit citations / approvals / traceability, workflow-centric not chat-centric.

**The motion rule (from the brief): nothing appears out of nothing.** Every element that mounts,
unmounts, swaps content, changes value or changes size must animate. Exceptions: none — reduced-motion
users get instant opacity-free swaps (see §9).

---

## 2. Layout

| Region | Spec |
|---|---|
| Shell | CSS grid `sidebar (232px) | main (1fr)`; full viewport height; main scrolls, sidebar is sticky |
| Sidebar | Translucent material `--material-sidebar` + `backdrop-filter: saturate(180%) blur(24px)`; 12px inner padding; hairline right border |
| Toolbar (top of main) | 52px tall, sticky, same material as sidebar but `--material-toolbar`; holds status chips (left) and role menu (right) |
| Content | max-width 1440px, centred, padding `--space-6` (24px) horizontal, `--space-5` top |
| Page header | Large title + subtitle + trailing actions; 28px title |
| Card grid | 12-col mental model; implemented as `.grid g2/g3/g4/g-side` with `--space-4` (16px) gaps |

**Breakpoints**

| Breakpoint | Changes |
|---|---|
| ≥ 1280px | Default. Side column (`g-side`) 380px |
| 1024–1279px | `g4 → 2 cols`, `g3 → 2 cols`, side column stacks under main |
| 768–1023px | Sidebar collapses to 72px icon rail (labels hidden, tooltips via `title`) |
| < 768px | Sidebar hidden; toolbar shows a menu button that opens the sidebar as a sheet (slides from left) |

Why: the app is desktop-first (1366×768+); tablet keeps icons because supervisors carry tablets on the floor.

---

## 3. Design tokens

Token names are the CSS custom properties in `frontend/src/design/tokens.css`. Light / dark values switch
on `prefers-color-scheme` (and `[data-theme]` override).

### Colour

| Token | Light | Dark | Usage |
|---|---|---|---|
| `--bg` | #F5F5F7 | #000000 | Window canvas |
| `--surface` | #FFFFFF | #1C1C1E | Cards |
| `--surface-2` | #FAFAFC | #2C2C2E | Inset areas, table headers, inputs |
| `--fill` | rgba(120,120,128,.12) | rgba(120,120,128,.24) | Secondary buttons, segmented track |
| `--fill-hover` | rgba(120,120,128,.18) | rgba(120,120,128,.32) | Hover of fills |
| `--separator` | rgba(60,60,67,.12) | rgba(84,84,88,.6) | Hairlines |
| `--label` | #1D1D1F | #F5F5F7 | Primary text |
| `--label-2` | rgba(60,60,67,.72) | rgba(235,235,245,.68) | Secondary text |
| `--label-3` | rgba(60,60,67,.48) | rgba(235,235,245,.42) | Tertiary / captions |
| `--accent` | #0071E3 | #0A84FF | Primary actions, links, selection |
| `--green` | #248A3D | #30D158 | OK / confirmed / ready |
| `--orange` | #C93400 | #FF9F0A | Waiting / pending / degraded |
| `--red` | #D70015 | #FF453A | Blocked / failed / high risk / restricted |
| `--purple` | #8944AB | #BF5AF2 | STUB labels only (teammate component placeholders) |
| `--teal` | #0071A4 | #64D2FF | Info / in-transit |
| `--material-sidebar` | rgba(246,246,248,.78) | rgba(28,28,30,.72) | Sidebar |
| `--material-toolbar` | rgba(245,245,247,.72) | rgba(0,0,0,.62) | Sticky toolbar |

Status tints are `color-mix(in srgb, <status> 14%, transparent)` backgrounds with the status colour as text.
Light-mode status colours are the *accessible* (darker) Apple variants so tinted pills pass 4.5:1.

### Typography

Font stack `--font`: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Inter", "Segoe UI Variable", system-ui, sans-serif`.
*Why:* this is meant to look like an Apple product, so on macOS it renders SF Pro; on Windows/Linux Inter is the
closest open metric match (loaded from Google Fonts with `opsz`). Mono `--mono`: `"SF Mono", ui-monospace, "Cascadia Mono", Menlo, monospace`.
All numbers use `font-variant-numeric: tabular-nums`.

| Token | Size / line / weight / tracking | Usage |
|---|---|---|
| `--t-large-title` | 28 / 34 / 700 / -0.022em | Page title |
| `--t-title-2` | 20 / 25 / 600 / -0.017em | KPI values, dialog titles |
| `--t-title-3` | 17 / 22 / 600 / -0.01em | Card titles |
| `--t-headline` | 14 / 19 / 600 | Row primary text, timeline node title |
| `--t-body` | 13.5 / 19 / 400 | Default |
| `--t-callout` | 13 / 18 / 400 | Secondary copy |
| `--t-footnote` | 12 / 16 / 400 | Meta lines |
| `--t-caption` | 11 / 13 / 500 / +0.02em | Table headers, chip labels (sentence case, not uppercase) |

### 3d. Revision 5: "Slate studio" (supersedes the ground and panel material of 3c)

Direction: adapted from a reference finance dashboard the product owner supplied: matte, grainy slate surfaces,
a roomy navigation rail with one lit item, a big greeting, a hero card holding the next decision, and data shown as
ring gauges, a donut and a smooth trend line. The house rules stay: square corners, one blue family, red/orange
only for risk, no people imagery. Implemented as a layer in `design/studio.css`, loaded after `material.css`.

| Layer | Treatment |
|---|---|
| Ground | Matte charcoal slate (`#1b1d25` dark, `#e7e9ef` light), two faint blue glows at opposite corners, and a fixed film-grain overlay (SVG fractal noise, 5–7.5 % opacity). |
| Panels | Opaque matte slate, slightly lighter than the ground, with a top-to-bottom gradient, a 1 px lit top edge, a hairline rim and a long soft shadow. No backdrop blur. |
| Shell | Sidebar and toolbar sit on the ground, split from the content by hairlines. Nav rows are 40 px; the active page is a lit blue gradient block with a glow and white text. The sidebar ends in an "Advisory only" card with brand art and, for roles that can open it, an Audit trail button straddling its lower edge. |
| Home | Greeting by sim-clock time of day ("Good morning, Maintenance Manager"), then a hero card: what is waiting on this role, the first item and its action, with the brand art (logo blades, floating chips, blurred reflection). Fleet roles get a main column (watch list with health rings, 48 h trend of the most at-risk machine, plant floor, jobs) and a 360 px rail (fleet-risk donut, queue). |
| Data visuals (`components/gauges.tsx`) | Ring: a gradient disc with the value inside a thin progress ring. Donut: segments with gaps and a white marker at each start, the share of normal machines in the centre, a legend with counts. Trend: Catmull-Rom curve with a fading area fill, dashed grid, "now" in a pill and a hover tooltip. Tone: blue normal, orange watch, red high risk. |
| Corners | Still square. Rings and donuts are charts, so they are round. |
| Readability (5.1) | White text only on fills that reach 4.5:1 or more (lit blue `#3a63d8 → #4b55d6`, darker ring discs). Body 14 px, small text 12.5 px, nothing under 12 px. Labels in sentence case, no tiny letter-spaced capitals. Grain sits behind the panels, never over text. Figures (sim clock, high risk, waiting, Plant 2 link) live inside the hero card. Locked controls keep full-strength text and show the reason ("Product Owner only"). |
| Layout and overflow (5.3) | Menus and listboxes render at the top level (portal, fixed position) against their trigger: they flip upward when there is more room above, stay inside the window and scroll internally, so no container can clip them. Widths: ≥ 1024 px full sidebar; 768–1023 px icon rail (approvals count as a corner badge, safety card hidden); < 768 px slim 56 px icon rail (navigation is never removed). Toolbar drops chip labels, then low-priority chips, and truncates the role name; it is never wider than the window. Wide tables scroll inside their panel; IDs never wrap mid-code. The sign-in page fits a phone. Checked with an automated clipping scan of every role's pages at 1440, 1280, 1024, 800 and 375 px. |
| Status colour (5.2) | Replaces the ISA-101 grey-first rule at the product owner's request: healthy states (Online, Up, Approved, Done) are green, waiting or watch states orange, faults and high risk red, informational blue. Colour always comes with a word. All status text passes 4.5:1 in both themes. |

Fallbacks: reduced transparency → no grain. Reduced motion → the brand art does not float.

### 3c. Revision 4: "Glass control room" (supersedes the glass limits of 3a/3b)

Direction: the app is a control room seen through glass. Every panel is a slab of liquid glass over a calm floor-grid
ground; the one 3D element is the live plant floor itself, where depth carries information. Controls are physical: buttons are raised pillows you press down into,
inputs and tracks are wells pressed into the glass. Status colour discipline from revision 3 stays: grey unless
abnormal, red/orange only for risk, accent only for the thing you act on.

| Layer | Treatment |
|---|---|
| Ground | Static, heavily blurred field in one colour family: steel-blue light from the top left fading through slate into deep navy (light theme: a soft steel-blue wash). No teal, violet or amber. (Tried and removed: a moving three.js backdrop, a floor grid, a multi-colour field.) |
| Palette | Navy, steel blue, ice blue and neutrals. Red and orange only for alarms. |
| Plant floor (three.js, `components/three/PlantFloor3D.tsx`) | Orthographic isometric view of each plant: one slab per plant, a strip per line, one block per machine shaped by class (VMC tall, IMM long, TURN low, GRIND drum). Normal = ceramic grey; HIGH risk = red cap + pulsing floor ring; MEDIUM = orange cap; planned / active work = accent cap. Hover lifts the block and shows a label; click opens the machine. A Grid view (the previous 2D map) stays one click away and is the accessible list. |
| Liquid glass panels | Translucent surface (dark 0.6 / light 0.56) + blur 26 px + saturation; a 1 px specular rim on the top and left edges and a fixed diagonal sheen. (A pointer-following highlight was tried and removed at the product owner's request.) |
| Soft press controls | Buttons, chips and segmented thumbs are raised: light top edge, soft drop shadow. On press they sink 1 px and the shadow turns inward. Inputs, selects, segmented tracks, tabs and table headers are inset wells. Primary buttons glow faintly in the accent. |
| 2.5D tilt | KPI tiles, role cards and job cards tilt up to 4° toward the pointer (perspective transform), settling back on leave. |
| Sound | Events, not interactions: success for consequential decisions, error for refusals, a "needs you" ping for new items in your own queue, a sign-in chime. Routine input is silent. Mute in the toolbar. Details: `docs/design/sfx_prompt_package.md` §4. |
| Type | Space Grotesk for page titles and big numbers; Inter for everything else; mono for IDs. |
| Corners | Still square (product decision from revision 2). Softness comes from light and shadow, not radius. |
| Gradients | Inside materials (glass sheen, pillow shading) and the blurred ground only. |

Fallbacks: no WebGL → the plant floor opens in Grid view.
Reduced transparency → solid surfaces. Reduced motion → no parallax, tilt, drift or pulses.

### 3b. Revision 3: from generic to plant-specific (supersedes parts of 3a, 4, 5 and 8)

1. **Glass only on the navigation layer** (Apple HIG: Liquid Glass belongs to controls/navigation, not content). Sidebar,
   toolbar, menus, dialogs and toasts stay frosted; cards, tables, notices and inputs are solid `--surface`. The ambient
   colour layer is removed — content scrolling under the sticky toolbar is what the glass refracts.
2. **Grey first (ISA-101 high-performance HMI).** Normal and informational states (`b-ok`, `b-info`, `b-teal`, `b-stub`,
   `b-muted`) render grey with a hollow marker; only abnormal states use colour (orange = needs attention, red = alarm /
   refused / failed). Completed workflow stages are graphite, not green. Accent blue is reserved for interaction and for
   the thing being acted on (booked window, active parts route).
3. **Home is a desk, not a dashboard.** `/` shows a "Needs you now" decision queue (items for your role first, other teams
   below) next to a role panel: plant floor map (Maintenance Manager, VP, Admin, Technician), shift loading + booked
   windows (Planner), SOP 12-month validity + recent refusals (EHS), requisitions (Procurement). KPI tiles are replaced
   by a one-line status sentence.
4. **Domain visuals.** 48-hour vibration / temperature sparklines in the machine table (`fleet.spark`), a time-proportional
   shift timeline with a "now" marker and the maintenance window (Planning page, workflow Planning tab, Planner desk), and
   a parts journey (own store → transfer in → buy) on the workflow Spares tab and Spares page.
5. **Icons:** IBM Carbon (`@carbon/icons-react`) via `components/icons.tsx`, plus custom square-cap glyphs for VMC, IMM,
   TURN and GRIND used on the floor map and machine table.
6. **Plant language and less label noise.** `PLANT_WORDS` maps system states to shop-floor wording ("Needs EHS sign-off",
   "On hold · system down", "From own store"). Machines show one status per row. "Stub" is a quiet italic note, not a pill.
7. **Motion on frequent screens:** no staggered card/row reveals on page load; rows fade in 140 ms without movement; chart
   draw-in kept only on first mount. Route transitions, tabs, status crossfades, approvals, menus, dialogs and toasts keep
   their animations (they explain a change).

### 3a. Corners and glass material (revision 2)

**Square corners everywhere.** Product decision: no rounded edges. All `--radius-*` tokens are `0`, and a global
`border-radius: 0 !important` rule also squares inline radii (charts, component styles). The logo tile, its stroke ends
and the favicon are square too. Values in the radius table below are superseded.

**Glass material.** Translucency only reads as glass when something sits behind it, so the window has an ambient layer:
four large *flat-colour* fields (blue, teal, indigo, a small amber accent) softened with `filter: blur(110px)`, fixed
behind the app. No CSS gradient functions are used, but the result does look like soft colour washes; this softens the
original "no gradients" rule for the backdrop only, at the product owner's request for an Apple glass look.

| Token | Light | Dark | Usage |
|---|---|---|---|
| `--glass` | rgba(255,255,255,.56) | rgba(36,36,40,.50) | Cards, KPI tiles, notices |
| `--glass-strong` | rgba(255,255,255,.80) | rgba(36,36,40,.78) | Popovers, dialogs, toasts, inputs, sticky table headers, segmented thumb |
| `--glass-blur` | saturate(180%) blur(28px) | same | Card backdrop; overlays use blur(40px) |
| `--glass-rim` | inset 0 1px 0 white .9 + inset 0.5px white .5 | white .16 / .08 | Specular top edge + inner rim light |
| `--glass-edge` | 0 0 0 .5px black .08 | black .6 | Outer hairline separating glass from glass |
| `--glass-float` | 0 12px 32px rgba(17,24,39,.08) | rgba(0,0,0,.45) | Lift off the backdrop |

Sidebar and toolbar materials are lighter (≈ .55–.60 alpha) so the ambient colour shows through, with a rim highlight.
**Reduce transparency** (`prefers-reduced-transparency`) swaps every glass token for the opaque surface and hides the
ambient layer. Deliberately not added: noise/grain, animated backdrop, refraction/distortion effects — they cost
performance and legibility without making the material more recognisable.

### Spacing, radius, elevation

| Token | Value | Usage |
|---|---|---|
| `--space-1..8` | 4, 8, 12, 16, 20, 24, 32, 40 | Gaps / padding |
| `--radius-s` | 6px | Pills, inputs |
| `--radius-m` | 10px | Buttons, segmented, list rows |
| `--radius-l` | 14px | Cards |
| `--radius-xl` | 20px | Dialogs, app icon |
| `--shadow-card` | 0 0 0 .5px separator, 0 1px 2px rgba(0,0,0,.04), 0 4px 12px rgba(0,0,0,.03) | Cards |
| `--shadow-pop` | 0 0 0 .5px separator, 0 10px 30px rgba(0,0,0,.12), 0 2px 6px rgba(0,0,0,.06) | Menus, popovers |
| `--shadow-dialog` | 0 24px 60px rgba(0,0,0,.25) | Dialogs |

---

## 4. Brand

* **Logo mark — "the tolerance gap"** (`components/Logo.tsx`, `public/favicon.svg`, revision 4): a V made of two
  identical machined blades that meet at the base but never touch. It stands for precision parts fitted to a
  tolerance, and for what predictive maintenance protects: catching wear before two parts make contact. One flat
  colour (`currentColor`, the label colour), no gradient, glow or badge. Favicon: white mark on a navy square.
* **Wordmark:** "Vantara" in Space Grotesk 600, with "MAINTENANCE" in small tracked capitals beneath. Sidebar header and sign-in page.
* **Icons:** `lucide-react` line icons at 1.75 stroke, 16px in lists / 18px in nav — closest open set to SF Symbols.
  Never use Bot, Brain, Sparkles, Wand icons.

| Nav item | Icon |
|---|---|
| Operations Overview | `LayoutGrid` |
| Machines | `Factory` |
| Active Workflows | `Workflow` |
| Maintenance Planning | `CalendarClock` |
| Work Orders | `ClipboardList` |
| Spares & Inventory | `Boxes` |
| Procurement | `ShoppingCart` |
| Approvals | `ShieldCheck` (+ red count badge) |
| Technician Assistant | `Wrench` |
| Observability | `Activity` |
| Audit Trail | `ScrollText` |
| Demo / Failure Lab | `FlaskConical` |
| Settings / Integrations | `Settings2` |

Timeline node icons: Sensor `Gauge`, ML `LineChart`, Diagnosis `Stethoscope`, Evidence `FileText`, Safety `ShieldAlert`,
Work order `ClipboardCheck`, Planning `CalendarClock`, Spares `Package`, Procurement `ShoppingCart`, Approvals `UserCheck`, Actions `Send`.

---

## 5. Components

| Component | Variants | Props | Notes |
|---|---|---|---|
| `Card` (`.panel`) | default, `tight` (no padding, for tables), `inset` | `title`, `icon`, `trailing` | Title row: 17/600 + optional icon chip + trailing meta. Enters with stagger (§8) |
| `Button` | `primary` (accent fill), default (fill), `plain` (text), `danger` (red text on fill) | `icon`, `loading`, `disabled` | Height 30, radius `--radius-m`, 0 12px. Loading → spinner crossfades in place of icon; width animates via `layout` |
| `StatusPill` (`Badge`) | ok / warn / bad / info / muted / stub | `s`, `t` | Leading 6px dot, tinted bg; **value changes crossfade** (key = status) |
| `Chip` (toolbar) | neutral, ok, warn, bad | `icon`, `label`, `value` | Toolbar status items: sim clock, Plant 2 link, API state |
| `SegmentedControl` | — | `options`, `value`, `onChange` | Track `--fill`, thumb `--surface` + shadow; **thumb slides with shared layout** |
| `Tabs` | underline | `tabs`, `value` | Indicator slides (shared layout); content swaps with direction-aware slide (§8) |
| `Menu` (popover) | — | `trigger`, `items` | Used for role switcher. Scale+fade from its anchor corner |
| `Listbox` | searchable | `options`, `value` | Replaces native `<select>` for machine picker (40 items, filterable) |
| `Dialog` | confirm, destructive | `title`, `body`, `confirmLabel`, `tone` | Replaces `window.confirm`. Backdrop + sheet animation |
| `Toast` | success, error, info | `title`, `detail` | Bottom-right stack; replaces inline "Done"/success notices |
| `Notice` | info / warn / bad / ok / stub | `icon` | Inline persistent messages (waiting reasons, stubs). Enters/exits with height collapse |
| `Kpi` | — | `label`, `value`, `note`, `tone`, `icon` | Value is `AnimatedNumber` when numeric |
| `AnimatedNumber` | — | `value`, `format` | Tweens old→new over 450ms ease-out |
| `Skeleton` | line, block, row | — | Breathing placeholder while loading; crossfades to content |
| `Swap` | — | `k` (key) | Generic crossfade for any text/value/region whose identity changes |
| `Collapse` | — | `open` | Height + opacity disclosure (timeline events, details) |
| `EmptyState` | — | `icon`, `title`, `hint` | Centered icon in a tinted circle, 14/600 title, footnote hint |
| `Timeline` | — | `nodes` | Node = 28px icon disc coloured by state + title + meta; connector line fills in sequentially |
| `ApprovalCard` | pending, decided | `a` | Left accent bar by state; decision buttons; planner options as radio list; exits with height collapse when decided |

---

## 6. States and interactions

| Element | State | Behaviour |
|---|---|---|
| Buttons | Hover | Fill → `--fill-hover` (150ms ease). Primary darkens 8% |
| Buttons | Active | `scale(.97)` 100ms ease-out |
| Buttons | Disabled | 40% opacity, no pointer, no press scale |
| Buttons | Loading | Spinner replaces icon (crossfade), label stays, button disabled |
| Nav row | Hover | `--fill` background 150ms |
| Nav row | Selected | Tinted pill (`--fill-hover`), icon in accent; **pill slides between rows** (shared layout, spring 0.35s / bounce 0.15) |
| Table row | Hover | `--surface-2` background 120ms; whole row clickable where it navigates (cursor pointer) |
| Inputs | Focus | 3px accent ring `color-mix(accent 35%)`, 150ms |
| Status pill | Value change | Old pill fades/scales out (0.96), new fades/scales in, 180ms |
| Approve/Reject | Server refuses (wrong role) | Error notice expands under the buttons + error toast; card stays |
| Approve/Reject | Success | Toast "Approved – Work-order release"; the pending card collapses out, workflow timeline advances |
| Role menu | Open | Popover scales from 0.96 at top-right origin; items listed with role icons |
| Destructive actions | Click | Confirmation `Dialog` (never `window.confirm`) |

---

## 7. Content specifications & edge cases

* **Loading:** every page shows skeletons shaped like the final layout (KPI tiles, card, 6 table rows) and crossfades to content. Never a bare "Loading…".
* **Empty:** `EmptyState` with an icon and a one-line hint telling the user the next action ("Start one from Operations Overview").
* **Error (dependency down):** `Notice` bad + `WifiOff`/`ServerCrash` icon, message names the dependency; never blank.
* **Long text:** waiting reasons and snippets wrap (max 3 lines in tables, `-webkit-line-clamp`), full text in `title`.
* **IDs:** monospaced, `user-select: all` so a click selects the whole ID.
* **Big numbers:** INR in Indian grouping (₹2,72,40,000), tabular numerals, right-aligned.
* **Stubs:** always visible as purple STUB pills — honesty is a feature.
* **Slow connections:** polling never blanks content; stale data stays with no flicker; only changed values animate.

---

## 8. Motion specification

Library: `framer-motion` for presence/layout/springs; CSS keyframes for simple mount reveals. Only `transform`
and `opacity` animate, except `Collapse` (height) which is used for rare disclosures.

### Tokens (`design/motion.ts`, mirrored as CSS vars)

| Token | Value | Use |
|---|---|---|
| `--ease-out` | cubic-bezier(0.23, 1, 0.32, 1) | All enters/exits |
| `--ease-in-out` | cubic-bezier(0.645, 0.045, 0.355, 1) | On-screen movement/morph |
| `--ease` | ease | Hover/colour |
| `dur.micro` | 120ms | Press, hover |
| `dur.fast` | 180ms | Pills, swaps, tooltips, menu exit |
| `dur.base` | 240ms | Cards, rows, menus, tabs |
| `dur.slow` | 320ms | Route transitions, dialogs |
| `spring.ui` | `{ type: "spring", duration: 0.35, bounce: 0.15 }` | Selection pills, segmented thumb, tab underline, layout shifts |

Exits are ~25% faster than enters.

### Choreography

| Element | Trigger | Animation | Duration | Easing |
|---|---|---|---|---|
| Page | Route change | Out: opacity 1→0, y 0→-6. In: opacity 0→1, y 10→0 | out 140 / in 280ms | ease-out |
| Cards / KPI tiles | Mount | opacity 0→1, y 12→0, scale .985→1; stagger 35ms (max 10) | 320ms | ease-out |
| Table rows | Mount (incl. rows added by polling) | opacity 0→1, y 6→0; stagger 18ms (first 20 rows) | 220ms | ease-out |
| Table rows | Removal (approvals list) | opacity →0, height collapse | 180ms | ease-out |
| Sidebar selection pill | Navigate | Shared-layout slide | spring.ui | spring |
| Tabs underline | Tab change | Shared-layout slide | spring.ui | spring |
| Tab content | Tab change | Out: opacity 0, x ∓12. In: opacity 1, x ±12→0 (direction = tab index delta) | 120 / 220ms | ease-out |
| Segmented thumb | Change | Shared-layout slide | spring.ui | spring |
| Status pill | Value change | Crossfade + scale .96↔1 | 180ms | ease-out |
| KPI number | Value change | Count tween | 450ms | ease-out |
| Text values (clock, link state) | Change | `Swap`: crossfade + y 4 | 180ms | ease-out |
| Notice / error / banner | Appear / disappear | Height 0↔auto + opacity; content y -4→0 | 240 / 180ms | ease-out |
| Approval card (pending → decided) | Decision | Collapse out; siblings slide up via layout | 240ms | ease-out / spring.ui |
| Timeline node | State change | Icon disc colour crossfade 240ms; connector segment fills top→bottom (scaleY 0→1) | 400ms | ease-in-out |
| Timeline event list | Expand | `Collapse` | 240ms | ease-out |
| Menu / popover / listbox | Open / close | scale .96→1 + opacity from anchor origin; close reverse | 180 / 140ms | ease-out |
| Dialog | Open / close | Backdrop opacity 0→1; sheet opacity 0→1, scale .96→1, y 8→0 | 260 / 180ms | ease-out (paired) |
| Toast | Show / dismiss | In: y 16→0 + opacity; out: opacity + scale .96; stack reflows via layout | 260 / 180ms | ease-out |
| Skeleton → content | Data arrives | Crossfade (`Swap`) | 200ms | ease-out |
| Skeleton breathe | Loading | Opacity 0.45↔1 on a flat fill (no gradient sweep — product rule) | 1.4s alternate loop | ease-in-out |
| Charts | First mount only | Line draw-in | 600ms | ease-out; polling updates do **not** re-animate |
| Buttons | Press | scale .97 | 120ms | ease-out |
| Chaos banner | Conditions on/off | Height reveal from top + opacity | 240ms | ease-out |
| Live status dot | Plant 2 online / API up | Soft 2s opacity pulse ring (ambient) | 2s loop | ease-in-out |

**Frequency rule:** hover effects on rows/nav are colour-only (no movement) because users hit them hundreds of times a day.

---

## 9. Accessibility

* **Reduced motion:** `MotionConfig reducedMotion="user"` plus a global `@media (prefers-reduced-motion: reduce)` that sets
  `animation: none; transition: none` on every animated class; framer transitions get `duration: 0` via a reduced-motion context.
  Content still appears — just without movement.
* **Focus order:** sidebar → toolbar (chips are not focusable, role menu is) → page header actions → content in DOM order.
  Visible focus ring on every interactive element (`:focus-visible`, 3px accent ring).
* **ARIA:** nav has `aria-label="Primary"`, current page `aria-current="page"`; segmented control is `role="radiogroup"` with
  `role="radio"`/`aria-checked`; tabs are `role="tablist"`/`tab`/`tabpanel` with arrow-key navigation; Menu is `role="menu"`,
  Listbox `role="listbox"`; Dialog `role="dialog" aria-modal` with focus trap, Esc closes, focus returns to trigger;
  toasts live in an `aria-live="polite"` region (errors `assertive`); status pills include text, never colour alone.
* **Contrast:** all text ≥ 4.5:1 on its surface in both themes (light status colours are the accessible variants).
* **Keyboard:** Esc closes menus/dialogs/listbox; ↑/↓/Enter in menus and listbox; ←/→ in tabs and segmented controls.

---

## 10. Implementation notes for the developer

1. `npm i framer-motion lucide-react` (pin exact versions).
2. Replace `styles.css` with `design/tokens.css` (tokens, base, components, keyframes, reduced-motion block).
3. Build primitives in `components/motion.tsx` (`Page`, `Swap`, `Collapse`, `AnimatedNumber`, `Reveal`) and
   `components/ui.tsx` (`Badge`, `Notice`, `Err`, `EmptyState`, `Skeleton`, `Kpi`, `Card`), plus
   `SegmentedControl`, `Tabs`, `Menu`, `Listbox`, `Dialog`, `Toast`.
4. Wrap routes in `AnimatePresence mode="wait"` keyed by pathname; wrap the app in `MotionConfig` + `ToastProvider`.
5. Keep keys stable on polled lists so rows don't re-animate every poll; only genuinely new rows animate.
6. Replace every `window.confirm`, inline "Done" message, native role/machine `<select>` and bare "Loading…" per §5–7.
7. Never animate layout properties except inside `Collapse`; prefer `layout` on parents so siblings glide instead of jump.
