# Role portraits for the sign-in cards

One portrait per login role. The cards show the role name, not a person's name; the portrait just makes each
role easy to spot at a glance. Until a portrait exists the card shows the role's initials.

## Where the files go

Save each image as a square JPG (at least 512 × 512) in `frontend/public/personas/` with these exact names:

| Role | File |
|---|---|
| Technician | `technician.jpg` |
| Shift Supervisor | `shift-supervisor.jpg` |
| Maintenance Manager | `maintenance-manager.jpg` |
| Production Planner | `production-planner.jpg` |
| Procurement Manager | `procurement-manager.jpg` |
| EHS Approver | `ehs-approver.jpg` |
| VP Manufacturing | `vp-manufacturing.jpg` |
| Plant Head | `plant-head.jpg` |
| Product Owner | `product-owner.jpg` |
| IT/OT Admin | `it-ot-admin.jpg` |

No code change is needed: the app picks them up on the next page load. The cards and avatars have square
corners, so keep the subject centred with some space around the head and shoulders.

## Shared style (keep the set consistent)

Add this to every prompt so the ten portraits look like one set:

> Professional head-and-shoulders portrait, square 1:1, subject centred and looking at the camera with a calm,
> confident expression. Indian automotive-components factory setting, softly blurred background, cool neutral
> grey tones, soft natural window light, shallow depth of field, 85 mm lens look. Photorealistic, natural skin
> texture, no text, no logos, no watermark, no brand names on clothing.

Negative prompt (for tools that support one):

> cartoon, illustration, 3d render, text, logo, watermark, heavy makeup, extreme smile, distorted hands,
> extra fingers, busy background, saturated colours, vignette

## Prompts

**1. Technician** — `technician.jpg`
> A maintenance technician in his late twenties wearing a navy work shirt with a reflective strip, safety glasses
> pushed up on his head and ear defenders around the neck. Behind him, out of focus, a CNC vertical machining
> centre with its door open. Practical, focused, a small smudge of grease on one sleeve. [shared style]

**2. Shift Supervisor** — `shift-supervisor.jpg`
> A shift supervisor in her late thirties wearing a high-visibility vest over a grey work shirt and a white
> safety helmet, holding a tablet against her chest. Background: a busy production aisle with injection
> moulding machines, softly blurred, yellow floor markings visible. Alert and in charge. [shared style]

**3. Maintenance Manager** — `maintenance-manager.jpg`
> A plant maintenance manager in his mid-forties in a light-blue collared shirt with a company ID lanyard and a
> pen in the pocket, sleeves rolled once. Background: a maintenance office glass wall looking onto the shop floor,
> a whiteboard with blurred schedules. Experienced, steady, approachable. [shared style]

**4. Production Planner** — `production-planner.jpg`
> A production planner in her early thirties in a smart-casual dark cardigan over a plain top, glasses, seated
> at a desk with a large monitor showing a blurred shift-schedule grid behind her. Office next to the shop
> floor. Organised, thoughtful. [shared style]

**5. Procurement Manager** — `procurement-manager.jpg`
> A procurement manager in his early forties in a crisp white shirt and dark trousers, no tie, standing in a
> spare-parts store with tall shelving and labelled bins softly blurred behind him. Composed, businesslike.
> [shared style]

**6. EHS Approver** — `ehs-approver.jpg`
> A head of environment, health and safety in her mid-forties wearing a white safety helmet with a green safety
> cross sticker, a high-visibility vest over a formal shirt, safety glasses in hand. Background: a factory
> walkway with a blurred safety signboard (no readable text). Serious, trustworthy. [shared style]

**7. VP Manufacturing** — `vp-manufacturing.jpg`
> A vice president of manufacturing in his mid-fifties with greying hair, wearing a dark blazer over an open-neck
> shirt with a visitor-style safety helmet held at his side. Background: a high mezzanine view over a large,
> clean assembly hall, softly blurred. Senior, calm authority. [shared style]

**8. Plant Head** — `plant-head.jpg`
> A plant head in her early fifties wearing a tailored jacket over a high-visibility vest, standing at the
> entrance of a manufacturing plant with the production floor softly blurred behind her. Confident, observant.
> [shared style]

**9. Product Owner** — `product-owner.jpg`
> A product owner for an operations software platform, early thirties, in a smart-casual knit polo, holding a
> laptop, standing in a modern control-room style office with blurred dashboard screens behind. Curious,
> analytical. [shared style]

**10. IT/OT Admin** — `it-ot-admin.jpg`
> An IT/OT administrator in his early thirties in a dark polo shirt with an ID badge, standing in front of an
> industrial network cabinet with neatly bundled blue and yellow cables and status lights, softly blurred.
> Technical, dependable. [shared style]

## Notes

- These are fictional, generated people. Don't use photos of real employees or teammates.
- If your image tool lets you set a seed or reuse a reference image, use the same seed or style reference for
  all ten so lighting and colour match.
- The app is dark-first: portraits with a mid-grey background read best on both the light and dark themes.
