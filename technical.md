# Inkey Technical Documentation

This document describes the architecture and implementation actually present in the Inkey codebase.

## 1. Architecture Overview

Inkey is a static client-side TypeScript application built with Vite. It has no backend, no API routes, and no server-side inference.

Core modules under `src/`:
- `src/camera/cameraManager.ts`: `getUserMedia` lifecycle, camera enumeration, track-end disconnection handling, and error mapping.
- `src/vision/opencvLoader.ts`: Lazy singleton loader for `@techstark/opencv-js`.
- `src/vision/perspective.ts`: Pure TypeScript 4-point DLT homography solver, matrix inversion, point projection, corner ordering, and polygon geometry helpers.
- `src/vision/paperDetection.ts`: OpenCV.js A4 quadrilateral detector with EMA corner smoothing and short-term occlusion recovery.
- `src/vision/keyDetection.ts`: Perspective-warped key region extractor using adaptive thresholding, morphological closing, contour filtering, and overlap deduplication.
- `src/vision/keyOcr.ts`: Optional on-demand OCR helper (`tesseract.js` loaded from jsDelivr CDN only when requested).
- `src/vision/handTracking.ts`: MediaPipe Tasks Vision `HandLandmarker` wrapper (`VIDEO` mode).
- `src/vision/touchDetection.ts`: Monocular contact estimator combining finger extension, paper-space velocity, dwell frames, and relative Z-depth.
- `src/keyboard/keyMap.ts`, `keyboardState.ts`, `inputHandler.ts`: Hit testing, modifier state machine, and release-gated debounced key registration.
- `src/calibration/calibrationManager.ts`, `storage.ts`: Interactive calibration state and `localStorage` persistence (`inkey.calibration.v1`).
- `src/editor/textEditor.ts`: Native `<textarea>` controller using `setRangeText()` and Clipboard API with `execCommand` fallback.
- `src/ui/overlayRenderer.ts`: DPR-aware canvas overlay rendering paper corners, projected key polygons, and finger skeleton.
- `src/performance/diagnostics.ts`: Rolling-window FPS/latency monitor and adaptive processing interval selector.

## 2. Camera Lifecycle

1. `CameraManager.isSupported()` checks `navigator.mediaDevices.getUserMedia`.
2. `start(deviceId?)` stops any active stream, requests `{ facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } }` (or `deviceId: { exact }`), attaches to `<video>`, and listens for `ended` on the video track to detect hardware disconnection.
3. `stop()` removes listeners, calls `track.stop()` on all tracks, and clears `video.srcObject`.
4. `pagehide` triggers `cleanup()` to release camera and MediaPipe resources.

## 3. Computer Vision Pipeline

Rendering and inference run on decoupled loops in `src/main.ts`:
- **Render loop (`requestAnimationFrame`)**: Redraws `overlayCanvas` at display refresh rate using the latest paper, key, and hand state.
- **Processing loop (`setTimeout` with adaptive delay 45–110 ms)**: Draws the current video frame into a reusable `400x300` offscreen `<canvas>` (`willReadFrequently: true`) and runs paper detection + hand tracking.

### Paper Detection & Perspective Correction

1. `PaperDetector.detect()` converts the `400x300` RGBA frame to grayscale, applies a `5x5` Gaussian blur, Canny edge detection (`45, 140`), and `3x3` dilation.
2. `findContours(RETR_EXTERNAL)` + `approxPolyDP` searches for convex 4-vertex polygons covering 12%–96% of the frame with aspect ratio `< 2.6`.
3. `orderQuadCorners()` orders corners `[TL, TR, BR, BL]`. Corners are temporally smoothed via EMA (`alpha = 0.35`, snapping to `0.75` on large jumps).
4. `computeHomography()` solves the 8x8 linear system via partial-pivoted Gaussian elimination to produce `frameToPaper` (normalized `[0..1]` video frame -> `[0..1]` A4 paper) and `invertHomography()` produces `paperToFrame`.
5. **Tracking recovery**: If the paper is temporarily lost (e.g., hand occlusion), `PaperDetector` holds the last valid homography for up to 8 processing frames (`recovered: true`, decaying confidence) before reporting `detected: false`. It never falls back to treating the full camera frame as the paper.

### Key Detection & Calibration

1. `detectHandDrawnKeys()` warps the detected paper quad to a `420x594` top-down canvas using `cv.warpPerspective`.
2. Adaptive Gaussian thresholding (`blockSize = 19, C = 7`, `THRESH_BINARY_INV`) + `3x3` morphological closing bridges small gaps in hand-drawn ink lines.
3. Contours are filtered by area (`0.22%` to `32%` of paper), minimum pixel dimensions (`18x18`), aspect ratio (`<= 8.5`), and bounding-box fill ratio (`>= 0.45`) to reject handwriting strokes.
4. `deduplicateOverlappingKeys()` removes duplicate inner/outer stroke contours (>65% intersection over candidate area).
5. All stored key polygons and bounds use normalized `[0..1]` paper coordinates, so layouts remain valid when the paper moves or tilts.

### Hand Tracking & Touch Estimation

1. `HandTracker` initializes MediaPipe `HandLandmarker` (`numHands: 1`, GPU delegate with CPU fallback). It probes `/models/mediapipe-wasm` and `/models/hand_landmarker.task` locally first, falling back to jsDelivr / Google Cloud Storage if local files are absent.
2. Index finger landmarks (`MCP=5, PIP=6, DIP=7, TIP=8`) are extracted. `indexTip` is projected into paper space via `applyHomography(frameToPaper, indexTip)`.
3. `TouchEstimator.estimate()` computes a weighted confidence score:
   - `extensionScore` (0.25): direct MCP-to-tip distance vs sum of bone lengths.
   - `velocityScore` (0.38): inverse of smoothed paper-space fingertip speed (`maxContactVelocity = 0.55` units/sec).
   - `dwellScore` (0.27): consecutive frames hovering over the same key (up to 4).
   - `depthScore` (0.10): relative MediaPipe Z (`indexMcpZ - indexTipZ`).
4. **Limitation**: Monocular 2D+Z landmarks cannot measure true physical Z-distance to the paper plane. Stationary hovering above a key can trigger a press if held long enough; `KeyInputHandler` mitigates repeat firing by requiring `minReleaseFrames` (2) before the next press can occur.

## 4. Keyboard State Machine & Text Insertion

- `KeyboardStateMachine` separates physical `KeyRegion` hits from logical state (`shift`, `capsLock`, `symbol`, `tabMode`).
- `Shift` is one-shot for the next character key and combines with `Caps Lock` (`shift !== capsLock`).
- `TextEditorController` inserts and deletes characters via `textarea.setRangeText()`, preserving cursor position and replacing active selections cleanly.
- Clipboard copy uses `navigator.clipboard.writeText()` with a `document.execCommand('copy')` fallback.

## 5. Model & Asset Locations

- **OpenCV.js**: Bundled by Vite from `@techstark/opencv-js` (self-contained JS/WASM).
- **MediaPipe WASM**: Copied to `public/models/mediapipe-wasm/` (served at `/models/mediapipe-wasm/`), with CDN fallback to `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm`.
- **MediaPipe Hand Landmarker Model**: Loaded from `/models/hand_landmarker.task` if present in `public/models/`, otherwise fetched from `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`.
- **Tesseract.js (optional OCR)**: Loaded on demand from `https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js` only when the user clicks **Auto-read labels**.

## 6. Browser Compatibility

- Designed for **Android Chrome** and modern mobile/desktop browsers supporting ES2022, WebAssembly, WebGL2 (for MediaPipe GPU delegate, with CPU fallback), and `navigator.mediaDevices.getUserMedia` over HTTPS.
- Tested logic modules run in Vitest + `jsdom`. Real-device camera testing is required to validate physical touch thresholds under your specific lighting and paper setup.
