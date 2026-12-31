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
