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
