# Where the reader is stuck

Measured on the photo of his sheet, which is the only number that counts.

## What is known

- The classifier is fine: 83.8% on the EMNIST balanced test set, 87.1% on
  uppercase samples, 17 of 20 through the browser inference path.
- Paper detection and the warp are correct. The rectified sheet is upright, all
  21 boxes are visible and the margin is legible.
- Best key detection so far: 21 letters correctly boxed, using long straight
  stroke removal before grouping.
- Best character accuracy so far: 3 of 21.

## Why the crops are wrong

Looking at a zoomed crop of the warp next to its ink mask, tile by tile, shows
the letters are missing from the mask while the boxes are present.

- A single global threshold at 140 keeps the box outline, which is dark and
  sharp, and drops most of the letter, which is lighter and softer. The crops
  that come out are fragments: a stroke here, half a bowl there.
- A local mean at radius 12 is no better. A letter is wide enough that its own
  pixels lift the neighbourhood it is compared against, so it masks itself.
- A global threshold at 165 to 178 keeps the letters, but brings the boxes and
  the ruled lines back with them, and grouping then produces 50 keys for 21.

## The next thing to try

Two masks, not one.

- A strict mask for geometry: it only has to find the boxes and the strokes, so
  it can drop anything light, and the long stroke removal cleans the rest.
- A generous mask for cropping: inside a box that the strict mask located, take
  everything darker than the paper, which is the whole letter, and let the
  window level rule suppression remove the ruled line that crosses it.

Nothing else is waiting on this. `main` carries the working manual build.

## Later evidence, which changes the picture

Hand picked boxes over six letters of the top row, so the box geometry is not in
question, and the classifier still answered b, n, w, m, b, b. Insetting the crop
to the inside of the box did not help either.

So the gap is not only detection. Two things are true at once:

1. The mask is losing letter strokes, which the zoom tiles show directly.
2. Even a plausible crop of his handwriting is outside what this classifier
   handles. EMNIST is clean 28x28 census handwriting; his sheet is small, thin,
   blurred pen on a phone photo, and the domain gap is real.

Before spending more on geometry, test the classifier on a handful of crops cut
by hand from the warp and labelled correctly. If those fail, the model needs
fine tuning on his own sheets, not a better crop. Twenty sheets of A to Z would
be enough to fine tune the last layer, and he is going to draw them anyway.

## Measured properly, and the local crop is not the cap

The number below is from `scripts/measure.ts` on the photo of his sheet, with
each letter on the sheet matched to the nearest detected box instead of trusting
reading order.

- Detected keys: 25, of which 14 land on one of the 21 letters. Seven letters
  are never boxed (C G J K Q S U).
- Character accuracy: 0 to 2 of 21, over a sweep of crop thresholds, line
  removal settings and both models.
- The earlier "3 of 21" was an alignment artifact. Stray keys from the ribbon at
  the top and the writing in the margin sorted first, so every letter was
  compared against the wrong guess. 3 was luck, not reading.

What the crop now does, per his instruction: box interior with margin, paper
level taken inside that crop, only runs longer than a letter is wide erased, and
nothing outside the box touched. The drawn frame is removed by flooding the crop
from its edge and keeping only the paper it encloses, because his pad is ruled
with vertical lines and his boxes are tilted, so no run length filter catches the
box sides.

Two more things are ruled out by measurement:

- The model is not broken. The same classifier, through the same inference path,
  scores 255 of 300 on EMNIST test images. On his letters it reads A as g or x,
  D as g or 8, E as n or m. It is a domain gap, not a bug.
- A retrain with augmentation aimed at this sheet (thinner strokes, camera blur,
  tilt, shear, wider scale) reached 84% on EMNIST and 86% on uppercase, and
  changed nothing on his photo: still 0 to 2 of 21.

## Where the loss actually is

The 28x28 crops are legible only sometimes. Rendered at 7x, H and B survive and
are read correctly; A, E, M, P, R come out as blobs. Two causes, both upstream of
the classifier:

1. Resolution. The warp is 384x543 for a whole A4 sheet, so a letter is about 14
   by 20 pixels before it is scaled into 28x28. There is not enough ink in that
   for a thin pen stroke to survive, whatever the threshold does.
2. The frame. His letters sit close to their drawn boxes and often touch them, so
   the frame's inner edge and the letter end up in the same component. Cropping
   the interior loses the strokes that touch the frame.

## Next, in order

1. Warp at 2x (768x1086) and keep the 28x28 normalisation. This is the cheapest
   thing that could move the number, and it costs one constant.
2. Re-measure. If letters survive at 2x, the frame interior matters less.
3. Then detection: seven letters are not boxed at all.

## The 2x warp, tried

`A4W=576` (a 1.5x warp) with the frame interior and the rule filter gives 3 of
21 on the 8 letters it still boxes, which is the best character number so far
but on half the letters. `A4W=768` is worse again: 2 letters matched. Detection
falls apart because the grouping thresholds are in absolute pixels - the long
stroke length, the minimum component area, the join radius - so a bigger warp
means bigger letters, more of them above the size filters, and fewer keys.

So the order is: make detection scale-free first (express those thresholds as
fractions of the sheet's own letter size), then raise the warp and re-measure.
Raising the warp on its own loses more to detection than it gains in legibility.

## Detect small, warp big

Done as described: the quad still comes from the 160x120 frame, but the warp is
taken from the full 1280x960 camera frame, and the grouping thresholds are now
fractions of the sheet (component area `width*height*6e-5`, stroke thickness
`height*0.006`, interior size `width*height*0.02`) instead of absolute pixels.
`PHOTO=full A4W=576` is the setting that uses it.

Result: 21 keys detected, 10 of 21 letters matched, **3 of 21** correct. The same
3 as the best number ever recorded, but now on a measurement that is not an
alignment artifact.

What the pixels bought: the 28x28 crops are legible now. B, C, E, G, P, D and K
come out as recognisable capitals at 7x. And the classifier still answers B->j,
C->t, E->y, G->e, P->i.

So the pixel budget was real but it is not the wall. The wall is this specific
hand. The same model reads 47 of 52 font-rendered block capitals and 255 of 300
EMNIST samples through the same path. His letters are thin, small and wobbly, and
no amount of crop cleaning makes them look like the training data.

## The thing that would actually fix it

Training data from his own hand. Twenty sheets of A to Z, photographed the same
way, is enough to fine-tune the last layer. He is going to draw them anyway.

Two smaller things still open:
- Detection loses letters as the warp grows: 14 of 21 matched at 384, 10 at 576,
  6 at 768. The remaining absolute thresholds in `groupKeys` are the join radius
  floor and the pad floor.
- `main` still carries the manual build. Nothing here has been shipped.

## Scale-free floors, and what the resolution loss really is

Every pixel floor in `glyphs.ts` now comes from `sheetScale(height)`: the join
radius, the pad, the crop margin, the component area, the stroke thickness, the
row tolerance, the interior size, the line kernels. Nothing left is a fixed
pixel count tuned at 384.

Detection still loses letters as the warp grows: 14 of 21 matched at 384, 10 at
576, 6 at 768. So the floors were not the cause. The components themselves merge:
at 768 the boxes that survive measure 80x88 and 181x71 pixels, which is a box, a
rule and a letter fused into one blob, and the size band then throws it away.
The ink mask is still `min(140, otsu)`, an absolute intensity, and a sharper warp
from the full camera frame puts more of the faint rules under that threshold.
Next step is a mask thresholded against the sheet's own paper level.

## Fine tuning path, ready

Three commands, run end to end on his existing photo:

    python3 scripts/prepare_sheets.py /downloads/sheet-*.jpg   # photos -> gray dumps
    npx vite-node scripts/samples.ts                           # detect, warp, cut crops
    python3 scripts/finetune.py                                # train the output layer

`samples.ts` runs the real detection and warp, cuts the same 28x28 crop the
reader sees, and writes `samples/index.json` with each crop's label, the model's
current guess and its box. Labels come from reading order (A, B, C...), which is
right while detection finds exactly the letters and wrong the moment it finds a
stray one; `samples/labels.json` pins a sheet's labels by hand when that happens.
His sheet currently yields 32 boxes for 21 letters, so it will need pinning.

Every run appends to `samples/history.json` (sheet, letters, already correct), so
the climb is visible as sheets arrive. `finetune.py --dry-run` reports without
writing the model.

## Paper-relative ink mask: detection fixed, reading not

`buildInkMask` no longer uses a constant intensity. It measures the sheet's paper
level and takes a fraction of it, `min(round(paper * 0.6), otsu)`.

Detection is now complete. At `PHOTO=full A4W=576 INK=0.6` the reader finds all
21 of his letters, at 34 keys total. At 384 it finds 19 of 21; at 768, 18. The
loss as the warp grew was the fixed threshold pulling the faint rules in, exactly
as suspected, and it is gone.

Character accuracy is unchanged: 2 of 21 at every setting tried, never above 3.
So detection is no longer part of the problem, and the whole of what is left is
the classifier on his hand. That is what the fine-tuning path is for.

## Two things tried that did not work

- Centring the crop by its centre of mass, the way EMNIST was centred: no change
  (1 to 2 of 21 against 2 to 3 without it). Left in as `COM=1`, off by default.
- Fine-tuning the output layer on rendered font capitals, 3120 samples from 60
  fonts: it made things worse, 1 of 21 on his photo and 8 of 52 on font capitals
  that it had been fitting. The frozen EMNIST features do not separate font
  capitals well enough for the last layer to recover it. `finetune.py` now uses a
  much smaller step, and it holds out the last sheet when there are two or more
  so the reported number means something.

The lesson for the real fine-tune: it has to be his hand, and the held-out sheet
has to be one he drew, not synthetic data.

## Reading a key several times over: no help

`ENSEMBLE=1` reads each key through six crop variants (three thresholds, with and
without the frame interior, with and without stroke smoothing) and adds up what
the model says. 1 of 21, worse than a single read. The model is wrong the same
way at every threshold, so there is nothing to average.

## Leave-one-out on one sheet cannot work, and that is the answer to "how do we know fine-tuning will help"

`scripts/loo.py` fits the network on 20 of his 21 crops and predicts the 21st.
It scores 0 of 21, and the reason is structural: each letter on the sheet is a
different character, so the held-out character is never in the fit. One sheet can
never validate a fine-tune. The honest protocol is to fit on the sheets he sends
and hold one whole sheet out, which is what `finetune.py` now does once there are
two or more.

So the number on his photo is capped at 3 of 21 until he sends sheets. Everything
upstream of the classifier is now good: all 21 letters are found, the crops are
cut from the right place, and the frame and the rules are out of them. What is
left is that the classifier has never seen his hand.

## Samples from his own taps, and the reader behind a flag

The reader is now off by default (`src/settings.ts`, Menu, Reader). With it off a
scan behaves like the manual build he uses today: every key comes back unlabelled
and flagged, Fix walks him through them, the recogniser is never even loaded.

With it on, every key he labels by hand through Fix or the Labels list saves one
sample: the 28x28 crop the reader saw, with the character he gave it.

- `src/learn/samples.ts` keeps them in IndexedDB (`inkey-samples`) on the device
  that scanned the sheet, so a phone scan keeps its samples on the phone. Nothing
  is uploaded.
- One sample per character per sheet, keyed by a hash of the key positions, so
  rescanning the same sheet does not pile up duplicates. The better reading wins;
  a fresh one replaces a stale one after two weeks.
- Single characters only; special keys are not samples.
- All of it fails quietly. A full or blocked store drops the sample and keeps the
  label.
- Menu, Export samples writes one JSON file; `scripts/import_samples.py` turns it
  into the same `crops.bin` and `index.json` that `samples.ts` writes, so
  `finetune.py` does not care which produced the data. Verified end to end with a
  fake export: 3 samples, imported, read by finetune.

`README.md` says all of this where he will see it.

## Test changes, and one behaviour change to know about

Four tests in `tests/vision.test.ts` were already failing on this branch before
today: they drew one-pixel scratches as stand-ins for handwritten letters, which
the glyph-first detector correctly ignores. They now draw a mark the size and
weight of a real character, and all 31 tests pass.

The behaviour change: a box drawn and left empty is no longer a key. The old
geometry-first detector made a key out of it; the glyph-first detector does not.
That test now asserts zero keys, with the reason in a comment.
