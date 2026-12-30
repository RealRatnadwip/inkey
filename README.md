# Inkey

**A paper keyboard, powered by your camera.**

Production URL: [https://inkey.745482.xyz](https://inkey.745482.xyz)

Inkey turns an ordinary A4 sheet of paper into a customizable physical keyboard. Draw boxes on a sheet of paper, label them, point your phone's rear camera at the sheet, and tap the drawn keys with your finger. Inkey tracks the paper's perspective, maps your fingertip into paper coordinates, estimates physical contact, and types into an on-screen text editor.

Everything runs locally in your browser. No backend, no accounts, no database, and no video frames ever leave your device.

## Why it exists

Keyboards are usually rigid slabs of plastic or glass. Inkey is an experiment in treating a blank piece of paper as a programmable input surface—useful if you want a custom macro pad, a minimal writing layout, or just want to see how far browser-based computer vision can go with a single mobile camera.

## How it works

1. **Camera feed**: Opens your rear camera (`facingMode: environment`) via `navigator.mediaDevices.getUserMedia()`.
2. **Paper detection**: Downscales frames to `400x300` and uses OpenCV.js edge detection and polygon approximation to locate the four corners of the A4 sheet.
3. **Homography**: Computes a 3x3 projective transformation between camera space and normalized `[0..1]` paper space. Once locked, all key regions and fingertip coordinates live in paper space, so moving or tilting the paper doesn't break your layout.
4. **Key detection & calibration**: Warps the paper top-down, extracts enclosed hand-drawn boxes with adaptive thresholding and contour filtering, and lets you label, add, or delete keys manually (with an optional lazy-loaded OCR pass). Layouts are saved in `localStorage`.
5. **Hand tracking & touch estimation**: Runs MediaPipe Hand Landmarker (`VIDEO` mode) on the live feed, projects the index fingertip onto the paper plane, and estimates contact from finger extension, fingertip deceleration, dwell stability, and relative Z-depth.
6. **Typing**: Debounced key registration feeds a keyboard state machine (`Shift`, `Caps Lock`, `Symbol` mode, `Space`, `Enter`, `Backspace`, `Tab`) and inserts text into a native `<textarea>` using `setRangeText()`.

## How to use it

1. Draw clear, enclosed key boxes on a plain A4 sheet of paper with dark ink and write labels inside them.
2. Place the sheet on a contrasting surface (e.g., a wooden or dark desk) in even lighting.
3. Open Inkey on your phone, tap **Start Camera**, and grant camera permission.
4. Tap **Calibrate** once the green paper outline locks onto the sheet.
5. Tap any detected key outline to set its label and action, tap empty paper to add missing keys, or try **Auto-read labels**.
6. Tap **Save & Use Keyboard**, then tap the drawn keys with your index finger.

## Current features

- Rear camera selection and switching when multiple cameras are available.
- Perspective-corrected A4 paper tracking with brief occlusion recovery.
- Automatic hand-drawn key region extraction + manual region add/edit/delete.
- Optional client-side OCR label suggestion (`tesseract.js`, loaded only on demand).
- Full special key support: `Space`, `Enter`, `Backspace`, `Tab` (2 spaces, 4 spaces, or `\t`), `Shift`, `Caps Lock`, and `Symbol` mode.
- Native `<textarea>` editor with cursor/selection preservation, copy to clipboard, clear, character count, and word count.
- Configurable touch confidence threshold and repeat cooldown.
- Hidden-by-default performance diagnostics (camera FPS, processing FPS, frame time, tracking status).

## Current limitations

- **Monocular touch estimation**: A single phone camera cannot measure true millimeter distance between your fingertip and the paper. Inkey estimates contact using fingertip slowdown, dwell time, finger extension, and relative Z-depth. Hovering still over a key for several frames can trigger a false press; raising the touch confidence threshold in **Settings** helps.
- **Lighting and contrast**: Strong shadows, glare on glossy paper, or a white desk under white paper can break paper edge detection.
- **Hand occlusion**: Covering two or more paper corners with your hand or arm for longer than ~8 frames will drop paper tracking until the corners are visible again.
- **Mobile CPU/GPU load**: Running OpenCV.js and MediaPipe simultaneously is demanding on older phones. Inkey downscales vision frames and adapts its processing interval automatically.

## Local development

```bash
npm install
npm run dev
```

Run tests and production typecheck/build:

```bash
npm test
npm run build
```
