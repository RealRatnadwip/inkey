# inkey

A paper keyboard. You draw keys on a sheet of A4, point your phone camera at it, and tap the paper with your finger. Whatever you tap gets typed into a text box on the screen, which you can copy from.

Live at https://inkey.745482.xyz

## Why

A friend asked whether this was actually possible, so I built it to find out. The idea is simple: a keyboard you can draw in ten minutes with a pen, that needs no battery, no pairing and no hardware. Print nothing. Draw a box, write a letter in it, and the camera works out where your finger landed.

The reel that got me started showed the same idea driving a HID keyboard through a Raspberry Pi. This version stays in the browser: the characters appear in a text box you can edit and copy, which is far more useful on a phone.

## How it works

1. The camera runs in the browser. No frames leave the device, and there is no backend.
2. The sheet is found as the largest bright region in a small 160x120 grayscale copy of the frame, twelve times a second, and its corners are smoothed over time. Move the phone and the keys stay on the drawn boxes.
3. A homography maps the camera view onto a flat A4 rectangle, so the sheet can sit at any angle and move around.
4. The warped sheet is thresholded against a local mean. Ink becomes dark, paper becomes light, and every region of paper fully enclosed by ink is a key. Nothing assumes a grid or fixed positions, so wonky boxes, uneven spacing and a hand drawn grid all work.
5. You label each key once. The layout is remembered against the paper, so scanning the same sheet again restores the labels.
6. Keys live in paper coordinates, so the overlay and the hit test both go through the current sheet transform every frame.
7. MediaPipe tracks your index fingertip. Its position is projected into paper space, and three weak cues decide whether you are touching: the finger straightens, the tip sits further from the lens than the knuckle, and the paper under it darkens. A tap fires once per touch.

## What you get

- Any number of keys, anywhere on the sheet, in any arrangement.
- Letters, digits and punctuation, plus drawn keys for space, enter, backspace, tab, shift, caps lock and a symbol layer.
- A text box you can select, edit and copy from.
- Screen tap mode: tap the key on the screen instead of the paper. Useful when the phone is close and your hand covers the sheet.
- Layouts saved in the browser, matched back to the same sheet.
- No accounts, no network calls after load, no tracking.

## What it does not do

- One camera cannot measure how far your fingertip is from the paper. Contact is inferred, so it needs a little tuning for your light and your paper. The touch threshold in the menu is the knob.
- Pencil on white paper in a dim room is hard. Dark ink on a sheet that contrasts with the desk works best.
- The hand model and its runtime are about 17 MB the first time finger mode starts. Nothing under /models loads on first paint, and it is cached after the first use. Screen tap mode never downloads it.
- It is built for a phone. It runs on a desktop browser with a webcam, but holding a sheet up to a laptop camera is awkward.

## Run it

```bash
npm install
npm run dev
```

The dev server runs over HTTPS with a self-signed certificate, because browsers only give out the camera on https or localhost. Open the printed https URL on your phone, accept the certificate warning once, and allow the camera.

Production build:

```bash
npm run build
npm run preview
```

Tests and type check:

```bash
npm test
npm run typecheck
```

## Where things are

```
src/core/        homography and geometry, no DOM
src/vision/      sheet detection, warp, key extraction, hand tracking, frame sampling
src/input/       contact scoring and the tap gate
src/keyboard/    key model, modifier layers, typing state machine
src/ui/          overlay drawing and the bottom sheet panels
src/app.ts       the two loops and all the wiring
```

`technical.md` has the detail. `deployment.md` covers hosting and the domain.

## Status

Automatic character recognition is in progress on the `read` branch and is not part of this build. This build labels keys by hand, once per sheet, and remembers them. Everything below about reading the sheet refers to finding and tracking it, not to reading what is written on it.


Working, and tested end to end against a rendered sheet with a fake camera: 29 hand drawn keys found, labels restored, taps typed the right characters, copy and clear work. The part that needs a real phone is the fingertip contact score, which is tuned by hand on device.
