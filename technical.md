# inkey technical notes

Everything here runs in the browser. No frame is uploaded, no request is made after the first load, and there is no server side inference.

## Stack

TypeScript and Vite, no framework. Two runtime dependencies: `@mediapipe/tasks-vision` for hand landmarks, and nothing else. The vision code is plain TypeScript over `Uint8Array` buffers. The old OpenCV.js and Tesseract builds were removed: the app bundle is 38 kB before the hand model.

## Loops

Two loops run at different rates, because the two problems have different costs.

**Sheet loop, 12 Hz.** Grabs a 160x120 grayscale frame, finds the sheet, updates the lock, every 80 ms. A tick costs about 1.8 ms median and 7 ms worst case on a desktop, so the loop has room. Corners are smoothed with an exponential moving average and the lock is held for 700 ms when detection misses, which is what keeps the overlay steady instead of twitching.

**Render loop, every animation frame.** Runs the hand model on the video element, projects the fingertip into paper space, scores contact, gates taps, draws the overlay. This is the loop that has to feel immediate.

Both stop on `visibilitychange` and when the camera stream ends.

Measured on rendered video with a fake camera, 90 samples at 80 ms: render loop 60 fps, sheet loop 12 Hz, no lost locks, and with a still sheet the corner movement between samples is exactly zero. With a moving sheet the corner moves 0.28% of the frame width between samples at the median, which is the sheet moving rather than jitter.

## Coordinate spaces

There are three, and mixing them up is the main source of bugs.

1. **Frame space**, normalized `[0..1]` over the camera frame. MediaPipe landmarks arrive here.
2. **Paper space**, normalized `[0..1]` over the sheet, x to the right, y down, A4 proportions. Keys, the fingertip and all saved layouts live here, which is why moving or tilting the sheet does not break anything.
3. **Stage space**, CSS pixels inside the viewfinder element. Only the overlay and pointer handling care.

`frameToPaper` maps 1 to 2, `paperToFrame` maps back, and `computeStageLayout` handles 1 to 3 with the same `object-fit: cover` maths the video element uses, so overlay drawing and pointer input agree.

## Sheet detection

`src/vision/paper.ts`, on a 160x120 frame.

1. Separable 3x3 box blur.
2. Otsu threshold over the histogram, clamped to `[95, 215]` so a dark room or a blown out frame does not produce nonsense.
3. Flood fill every bright region, keep the largest connected component. Reject it if it covers less than 8% or more than 96% of the frame.
4. Collect boundary points: the leftmost and rightmost pixel of each row and the topmost and bottommost of each column. That gives a cheap outline of the blob without walking every pixel.
5. Convex hull, then the largest area quadrilateral inscribed in the hull, which is O(n^3) over hull points and fine at this size.
6. Order the corners top left, top right, bottom right, bottom left, and check the quad is convex, no side is degenerate, and the longest side is under 6x the shortest.
7. Contrast check: mean luma of the interior against a ring just outside the sheet. A bright wall behind the desk fails this.
8. Smooth corners with an exponential moving average, alpha 0.28 normally, 0.55 and 0.85 on larger jumps so it snaps when you move the phone quickly.
9. Hold the last lock for 700 ms when detection misses, which covers a hand passing over a corner.

`Set corners by hand` bypasses all of it and builds the same lock from four taps. Both paths produce a `PaperLock` with the same shape.

## Warp

`src/vision/warp.ts` maps the sheet to a fixed 384x543 bitmap using the inverse homography and bilinear sampling. 208k pixels, once per scan, roughly 5 ms on a phone. Keys are extracted from this flat bitmap, so the drawn boxes are axis aligned regardless of camera angle.

## Key extraction

`src/vision/layout.ts`, on the warped bitmap.

1. Integral image, then a local mean over a radius of about 11 pixels.
2. A pixel is ink if it is more than 16 levels darker than its local mean, or darker than 70 outright. Local mean handles a shadow across one corner of the sheet.
3. Dilate ink by one pixel to close gaps where a pen skipped.
4. Flood fill from the border to mark paper that is reachable from outside.
5. Every remaining non-ink region is enclosed by ink, so it is a key candidate. This is the whole trick: no template, no grid, no contour approximation. A wobbly rectangle, a double stroke, a grid of cells and a 300 pixel space bar are all handled by the same rule.
6. Filters: area between 0.12% and 30% of the sheet, bounding box at least 3% of the width, fill ratio at least 0.4 (rejects thin rings left between a double stroke), aspect under 6, and nothing that covers the whole sheet.
7. Merge boxes whose overlap is more than 60% of the smaller box.
8. Sort into reading order by clustering row centres with a tolerance of 0.6x the median key height.

Each key stores its normalized box and the mean brightness inside it, which the shadow cue uses later.

## Hand tracking

`src/vision/hand.ts` wraps the MediaPipe `HandLandmarker` in `VIDEO` mode, one hand, GPU delegate with a CPU fallback. The wasm and the model are served from `/models`, so there is no CDN dependency and no network call at runtime.

Landmarks 5 (index knuckle), 6, 7 and 8 (fingertip) are used. Straightness is the direct knuckle to tip distance over the sum of the three bone lengths, so a curled finger reads near 0 and a pointing finger near 1. Palm width (knuckle to middle knuckle) is kept as a scale reference.

## Contact scoring

`src/input/contact.ts`. A single camera cannot measure the distance between a fingertip and a sheet, so this is inference from three weak signals:

- **Straightness gate.** Below 0.55 the score is zero. A curled finger is not tapping.
- **Depth.** `(tipZ - mcpZ) / palmWidth`. When the finger points down at the paper, the tip is further from the lens than the knuckle, so this goes positive. Weight 0.65.
- **Shadow.** The paper under the fingertip is darker than it was at scan time, compared against the key's stored brightness. Weight 0.35.

The two weighted cues are averaged and multiplied by the gate. Missing cues drop out and the weights renormalize. The result is a 0 to 1 score, shown live in the menu so it can be tuned against a real hand.

## Tap gate

`src/input/tap.ts` behaviour lives in `contact.ts` as `TapGate`.

- A press needs the score above `enter` while the fingertip is inside a key.
- The finger has to leave the sheet before the same key fires again, so resting a fingertip never repeats.
- Sliding to another key while down does not type. This kills the accidental character when you drag across the sheet.
- Backspace, space and enter repeat slowly while held: 520 ms before the first repeat, then every 90 ms.
- A 90 ms cooldown separates independent taps.

## Typing

`src/keyboard/keys.ts` holds the key model and the modifier layers. A key is a character or one of enter, backspace, tab, space, shift, caps, symbol. Labels parse from words or symbols, so `enter`, `Enter`, `ret` and a drawn return arrow all become the same action.

Shift is one shot and is spent by the next character. Caps is a toggle. When both are on they cancel, the way a real keyboard behaves. The symbol layer maps letters to digits and punctuation, and a key can carry an explicit symbol override.

`displayLabel` returns what the overlay draws for the current layer, so the sheet shows the symbol layer while it is active.

## Layout storage

`src/store.ts`, `localStorage` under `inkey.layouts.v2`. Up to six layouts. A layout is a list of boxes with labels. On scan, the fresh boxes are compared to saved ones by average centre distance, under 0.045 of the sheet diagonal and the same key count. A match restores labels without a labelling pass, which is what makes the same sheet reusable.

## Performance budget

- Sheet loop: 160x120 grayscale, one blur, one threshold, one flood fill, one hull. A few milliseconds, seven times a second.
- Render loop: one MediaPipe inference on the video element, then arithmetic. The overlay redraws every frame but only touches a few dozen rectangles.
- Buffers for grayscale, masks, flood fill stacks and hull points are allocated once and reused. The hot path allocates nothing except the `ImageData` the 2D context hands back.

The menu shows loop fps and the live contact score. On a mid range Android phone the loop sits near the display refresh rate.

## Failure modes

- **Sheet not found.** No lock, no typing. The status line says so, and the manual corner picker is one tap away.
- **Sheet found, keys wrong.** Usually faint ink or heavy shadow. Rescan under steadier light.
- **Hand model fails to load.** The app switches itself to screen tap mode and says so. Typing still works.
- **Camera refused or busy.** Mapped to a specific message with the fix, not a raw `DOMException`.
- **Phone locks.** The loop stops and the overlay freezes. A wake lock is requested while the app is open.

## Not in this build

Automatic character recognition. There is a trained glyph classifier and a browser side inference path on the `read` branch, but the crop geometry that turns a photographed key into a 28x28 input is still wrong, so it is not wired into this build and accuracy on a real sheet is zero. Keys here are labelled by hand.

## Testing

`npm test` runs Vitest over the pure modules: homography round trips, quad ordering, hull and max area quad, sheet detection on synthetic frames, key extraction on a synthetic sheet including a wonky quadrilateral, warp direction, label parsing, modifier layers, hit testing, contact scoring and the tap gate. 30 tests, no DOM needed except the storage one.

There is also an end to end pass run during development: Chrome with a fake camera fed a rendered video of a sheet with 29 hand drawn keys, which drives the real app, labels the keys, taps paper coordinates and checks the typed text, copy and clear. The harness is not part of the repo.

## Debug hook

`window.__inkey` exposes `state()`, `tapPaper(x, y)`, `labelAll(labels)`, `scan()`, `start()`, `setMode()` and `save()`. It exists for that end to end pass and for poking at the app from a phone's remote inspector. It is harmless in production and costs one object.
