import { readFileSync, writeFileSync } from 'node:fs';
const boxes = JSON.parse(readFileSync('/workspace/ml/dbg_boxes.json', 'utf8'));
const warp = readFileSync('/workspace/ml/dbg_warp.bin');
const mask = readFileSync('/workspace/ml/dbg_mask.bin');
const W = 384, H = 543;
// pick boxes in the middle of the sheet, likely letters
const picks = boxes.filter((b: number[]) => b[0] > 40 && b[1] > 150 && b[2] > 15).slice(0, 6);
const tiles: Buffer[] = [];
for (const [x, y, w, h] of picks) {
  const pad = 10;
  const x0 = Math.max(0, Math.round(x - pad)), y0 = Math.max(0, Math.round(y - pad));
  const x1 = Math.min(W, Math.round(x + w + pad)), y1 = Math.min(H, Math.round(y + h + pad));
  const tw = x1 - x0, th = y1 - y0;
  const tile = Buffer.alloc(tw * th);
  for (let yy = 0; yy < th; yy++) for (let xx = 0; xx < tw; xx++) {
    const v = warp[(y0 + yy) * W + (x0 + xx)];
    const m = mask[(y0 + yy) * W + (x0 + xx)] ? 255 : 0;
    // left half: grey, right half: mask
    tile[yy * tw + xx] = xx < tw / 2 ? v : m;
  }
  writeFileSync(`/workspace/ml/zoom_${tiles.length}.bin`, tile);
  tiles.push(Buffer.from(`${tw}x${th}`));
  console.log('tile', tiles.length - 1, 'box', [x, y, w, h].map(Math.round).join(','), 'size', tw, th);
}
writeFileSync('/workspace/ml/zoom_meta.json', JSON.stringify(tiles.map(String)));
