# Prompt for Antigravity

Paste the block below into Antigravity as the task description. It describes the product, the hard constraints and the acceptance criteria. Change the repo path if you fork it.

---

Build a client side web app called inkey. It turns a sheet of A4 paper into a keyboard using a phone camera. This is a rewrite of an existing, partly working prototype, so read the repository first and keep whatever is worth keeping, but do not preserve an architecture just because it is already there.

## The product

A person draws a grid of boxes on a sheet of A4 with a pen and writes one character inside each box. They prop the phone so the rear camera sees the sheet. They tap a drawn box with an index finger. The character for that box appears in a text box on the screen. The text box can be selected, edited and copied.

Three things must hold:

1. Nothing depends on a printed template or on fixed coordinates. The drawings are wonky, the spacing is uneven, the number of keys is unknown, and the paper sits at an angle and moves while it is used.
2. The camera feed stays on the device. No uploads, no backend, no analytics, no account.
3. It has to feel instant on a mid range Android phone. Per frame cost is the main engineering constraint.

Support these keys: letters, digits, punctuation, plus drawn keys for space, enter, backspace, tab, shift, caps lock and a symbol layer. Enter and backspace may be drawn as symbols only.

## Non goals

No HID emulation, no Bluetooth, no Raspberry Pi. The output is a text box in the page, not a system keyboard. Do not copy the reference reel's implementation; only its idea.

## Architecture that works for this problem

Use TypeScript with Vite and no UI framework. Keep the vision code as plain TypeScript over typed arrays so it can be unit tested without a DOM.

Two loops, at different rates:

- Sheet loop, around 7 Hz, on a 160x120 grayscale copy of the frame. Find the sheet and update a lock.
- Render loop, every animation frame. Hand landmarks, fingertip to paper projection, contact scoring, tap gating, overlay drawing.

Three coordinate spaces, kept strictly separate: frame normalized, paper normalized, and CSS pixels inside the viewfinder. Write the conversion functions once and use them everywhere.

## Sheet detection

Do not pull in OpenCV for this. On a 160x120 grayscale frame: 3x3 box blur, Otsu threshold, largest connected bright component, boundary points from row and column extremes, convex hull, largest inscribed quadrilateral, corner ordering, then validation by area fraction, side ratio and a contrast check between the interior and a ring just outside the sheet. Smooth corners with an exponential moving average and hold the last lock for about 700 ms when detection drops, so a hand passing over a corner does not kill it.

Also offer four tap manual corners. It is the escape hatch when lighting defeats detection, and it produces the same lock object.

## Key extraction

Warp the sheet to a fixed A4 bitmap with the inverse homography and bilinear sampling. Then, on the warped bitmap: integral image, local mean over roughly 11 pixels, ink where a pixel is 16 levels darker than its local mean, one pixel of dilation, flood fill from the border, and every remaining non ink region is a key. This is the whole idea and it must stay this simple. It handles wonky boxes, double strokes and grids without any shape assumptions. Filter by area, bounding box size, fill ratio and aspect ratio, merge heavy overlaps, then sort into reading order by clustering row centres.

Store each key's box and its mean brightness. The brightness is used later for the shadow cue.

## Hand tracking and taps

Use MediaPipe Tasks Vision `HandLandmarker` in VIDEO mode, one hand, GPU with a CPU fallback, served from `/models` so there is no CDN dependency at runtime.

A single camera cannot measure the fingertip to paper distance, so score contact from weak cues: the index finger straightens (gate), the tip sits further from the lens than the knuckle because it points down at the sheet (weight 0.65), and the paper under the fingertip is darker than at scan time (weight 0.35). Show the live score in a diagnostics panel so it can be tuned on a real hand, and put one sensitivity slider in the menu.

Gate taps hard: one press per touch, the finger must leave the sheet before the same key fires again, sliding between keys while down does not type, and only backspace, space and enter repeat while held. This is what stops a resting finger from typing a wall of characters.

Also provide a screen tap input mode that runs the same hit test from pointer coordinates. It is the fallback when the hand model is unavailable, and it makes the app testable without a real hand.

## Labelling and persistence

Detected keys start unlabelled. Give the user a labelling pass: keys numbered in reading order, a text field per key, and a dropdown for special keys. Save the labelled layout in `localStorage` and match a fresh scan back to a saved layout by average centre distance, so the same sheet only needs labelling once.

## UI

Mobile first, full bleed camera, a thin status bar, a text dock at the bottom with copy and clear, and one bottom sheet for setup, labelling and settings. The overlay draws the sheet outline, the key boxes, the current layer label and the fingertip. Nothing else.

The design must look like a person built it. No gradients, no glassmorphism, no neon, no glow, no emoji, no em dashes, no decorative flourishes. One accent colour, thin one pixel borders, small radii, system font stack, generous tap targets. Plain words in the labels. If a screen looks like a generated template, redo it.

## Performance rules

- Small working resolution for sheet detection. Never process full camera resolution per frame.
- Reuse buffers: grayscale, masks, flood fill stacks, hull point arrays. No allocation in the hot path.
- Downscale with `drawImage` on a canvas, not with a hand written scaler.
- Cap and measure: show loop fps in diagnostics.
- No dependency over 200 kB unless it is the hand model.

## Testing

Unit test the pure modules with Vitest: homography round trips, quad ordering, hull and largest inscribed quad, sheet detection on synthetic frames, key extraction on a synthetic sheet including a wonky quadrilateral, warp direction, label parsing, modifier layers, hit testing, contact scoring and the tap gate.

Then verify end to end in a real browser with a fake camera: render a video of a sheet with hand drawn keys, feed it to Chrome with `--use-file-for-fake-video-capture`, drive the app, label the keys, tap paper coordinates, and assert the typed text. Report exactly what could not be verified without a physical phone.

## Documentation to produce

- `README.md`: what it is, why it exists, how it works, what it does not do, how to run it. Written like a person, not a marketing page.
- `technical.md`: coordinate spaces, algorithms with their actual parameters, performance budget, failure modes, testing.
- `deployment.md`: local HTTPS dev, phone testing on a LAN, Vercel, custom domain, checklist, troubleshooting.

## Definition of done

- A sheet with 25 or more hand drawn keys is detected in one scan, with every box in the right place within 2% of the sheet.
- Labelling once and rescanning the same sheet restores the labels.
- Tapping a drawn key types the right character, and holding a finger on a key does not repeat it.
- The text box supports selection, editing, copy and clear.
- The app works with the hand model unavailable, in screen tap mode.
- The build is under 60 kB of app JavaScript before the hand model.
- Tests pass, type check passes, production build passes.
