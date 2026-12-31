import { readFileSync } from 'node:fs';
import { buildInkMask, glyphCrop } from '../src/vision/glyphs';
import { Recognizer } from '../src/vision/recognize';
const W = 384, H = 543;
const warp = new Uint8Array(readFileSync('/workspace/ml/dbg_warp.bin').buffer.slice(0));
const mask = buildInkMask(warp, W, H);
const rec = await Recognizer.load('http://127.0.0.1:4173/models');
// hand picked from the boxed overlay image: letters A B C D in the top row
const picks: [string, number, number, number, number][] = [
  ['A', 66, 200, 42, 42],
  ['B', 122, 198, 42, 42],
  ['C', 172, 196, 42, 42],
  ['D', 228, 192, 44, 46],
  ['E', 278, 190, 42, 44],
  ['F', 326, 186, 40, 44],
];
for (const [name, x, y, w, h] of picks) {
  const insetX = w * 0.18;
  const insetY = h * 0.18;
  const crop = glyphCrop(mask, W, H, {
    x: (x + insetX) / W,
    y: (y + insetY) / H,
    w: (w - insetX * 2) / W,
    h: (h - insetY * 2) / H,
  });
  if (!crop) { console.log(name, 'no crop'); continue; }
  const guess = rec.classify(crop);
  const ink = crop.pixels.reduce((a, v) => a + (v > 60 ? 1 : 0), 0);
  console.log(name, '->', guess.label, guess.confidence.toFixed(2), 'ink pixels', ink, 'aspect', crop.aspect.toFixed(2), 'density', crop.density.toFixed(2));
}
