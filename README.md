# inkey

A paper keyboard. You draw keys on a sheet of A4, point your phone camera at it, and tap the paper with your finger. Whatever you tap gets typed into a text box on the screen, which you can copy from.

Live at https://inkey.745482.xyz

## Why

A friend asked whether this was actually possible, so I built it to find out. The idea is simple: a keyboard you can draw in ten minutes with a pen, that needs no battery, no pairing and no hardware. Print nothing. Draw a box, write a letter in it, and the camera works out where your finger landed.

The reel that got me started showed the same idea driving a HID keyboard through a Raspberry Pi. This version stays in the browser: the characters appear in a text box you can edit and copy, which is far more useful on a phone.

## How it works

1. The camera runs in the browser. No frames leave the device, and there is no backend.
2. The sheet is found as the largest bright region in a small grayscale copy of the frame, about seven times a second.
3. A homography maps the camera view onto a flat A4 rectangle, so the sheet can sit at any angle and move around.
4. The warped sheet is thresholded against a local mean. Ink becomes dark, paper becomes light, and every region of paper fully enclosed by ink is a key. Nothing assumes a grid or fixed positions, so wonky boxes, uneven spacing and a hand drawn grid all work.
5. You label each key once. The layout is remembered against the paper, so scanning the same sheet again restores the labels.
6. MediaPipe tracks your index fingertip. Its position is projected into paper space, and three weak cues decide whether you are touching: the finger straightens, the tip sits further from the lens than the knuckle, and the paper under it darkens. A tap fires once per touch.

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

## The reader, and the samples it learns from

Reading the sheet is off by default. Menu, Reader, "Read keys" turns it on: the
app then guesses each key and flags the ones it is unsure about, and Fix offers
the reader's own candidates as one-tap chips.

The reader is off because it is not good on everyone's handwriting yet. On the
sheet it was built against it reads 3 of 21 letters, and everything upstream of
the classifier is measured and correct: all 21 letters are found, the crop is
taken from the right place, the drawn box and the ruled lines are removed. The
classifier is what fails, and what it needs is samples of the hand that will use
it.

So the app collects them. Every key labelled by hand (through Fix, or the Labels
list) saves one sample: the 28x28 crop the reader saw, with the character he gave
it. What that means in practice:

- **Stored on this device, in IndexedDB**, under the database `inkey-samples`.
  Nothing is uploaded. A sheet scanned on the phone keeps its samples on the
  phone.
- One sample per character per sheet, so scanning the same sheet again does not
  pile up duplicates. The better reading wins, and a fresh one replaces a stale
  one after two weeks.
- Only characters: special keys like Space and Enter are not samples.
- Menu, "Export samples" writes one JSON file to his downloads. Menu, "Clear
  samples" deletes them.
- Labelling never waits on this. If storage is full or blocked, the label still
  lands and the sample is dropped.

Turning an export into a fine-tuned model:

```bash
python3 scripts/import_samples.py ~/Downloads/inkey-samples-YYYY-MM-DD.json
python3 scripts/finetune.py
```

`finetune.py` fits the output layer on the samples, keeps the EMNIST layers, and
holds out the last whole sheet when there is more than one so the reported number
means something. With a single sheet it will overfit, which is why the samples
keep accumulating as he uses the app.

## Status

Working, and tested end to end against a rendered sheet with a fake camera: 29 hand drawn keys found, labels restored, taps typed the right characters, copy and clear work. The part that needs a real phone is the fingertip contact score, which is tuned by hand on device.
