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
