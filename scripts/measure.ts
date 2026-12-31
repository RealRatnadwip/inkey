/* Scratch harness: runs the real vision path over the photo of Ratnadwip's sheet. */
import { readFileSync, writeFileSync } from 'node:fs';
import { PaperTracker } from '../src/vision/paper';
import { buildInkMask, deskew, estimateSkew, findComponents, glyphCrop, groupKeys, removeLongStrokes, removeRules } from '../src/vision/glyphs';
import { Recognizer, readKey } from '../src/vision/recognize';
import { warpPaper } from '../src/vision/warp';
import { invertMat3, solveHomography, type Pt } from '../src/core/homography';

const W = 960;
const H = 720;
const A4_W = 384;
const A4_H = 543;

const raw = readFileSync('/workspace/ml/photo_gray.bin');
const gray = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);

// 160x120 box downsample, the same shape the app feeds the paper detector
const pw = 160;
const ph = 120;
const small = new Uint8Array(pw * ph);
for (let y = 0; y < ph; y++) {
  for (let x = 0; x < pw; x++) {
    let sum = 0;
    let n = 0;
    for (let dy = 0; dy < 6; dy++) {
      for (let dx = 0; dx < 6; dx++) {
        sum += gray[(y * 6 + dy) * W + x * 6 + dx];
        n++;
      }
    }
    small[y * pw + x] = Math.round(sum / n);
  }
}

const tracker = new PaperTracker();
const lock = tracker.detect(small, pw, ph, 0);
if (!lock) {
  console.log('NO LOCK');
  process.exit(1);
}
console.log('corners', lock.corners.map((c) => [c.x.toFixed(3), c.y.toFixed(3)]));

const [tl, tr, br, bl] = lock.corners;
const top = Math.hypot(tr.x - tl.x, tr.y - tl.y);
const side = Math.hypot(br.x - tr.x, br.y - tr.y);
const portrait = top < side;
const orders: [Pt, Pt, Pt, Pt][] = portrait
  ? [
      [tl, tr, br, bl],
      [br, bl, tl, tr],
    ]
  : [
      [bl, tl, tr, br],
      [tr, br, bl, tl],
    ];

const recognizer = await Recognizer.load('http://127.0.0.1:4173/models');
const paper: Pt[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const truth = 'ABCDEFGHIJKLMNOPQRSTU'.split('');
let best: { score: number; labels: string[]; keys: number; glyphs: number[]; crops: number[] } | null = null;

for (const corners of orders) {
  const frameToPaper = solveHomography(corners, paper);
  const paperToFrame = frameToPaper ? invertMat3(frameToPaper) : null;
  if (!paperToFrame) continue;
  const rawWarped = new Uint8Array(A4_W * A4_H);
  warpPaper(gray, W, H, paperToFrame, A4_W, A4_H, rawWarped);
  const probe = buildInkMask(rawWarped, A4_W, A4_H);
  const skew = estimateSkew(probe, A4_W, A4_H);
  const warped = deskew(rawWarped, A4_W, A4_H, skew);
  console.log('skew', skew);

  writeFileSync(`/workspace/ml/warp_${portrait ? 'p' : 'l'}_${corners === orders[0] ? 0 : 1}.bin`, warped);
  const mask = buildInkMask(warped, A4_W, A4_H);
  removeLongStrokes(mask, A4_W, A4_H, Math.round(A4_H * 0.2));
  writeFileSync(`/workspace/ml/mask_${corners === orders[0] ? 0 : 1}.bin`, mask.map((v) => v * 255));
  const keys = groupKeys(mask, A4_W, A4_H, warped);
  const labels: string[] = [];
  const crops: number[] = [];
  let score = 0;
  const glyphs: number[] = [];
  for (const key of keys) {
    if (key.glyphs[0]) {
      const c = glyphCrop(mask, A4_W, A4_H, key.glyphs[0]);
      if (c) crops.push(...Array.from(c.pixels));
    }
    const guess = readKey(recognizer, key, mask, A4_W, A4_H);
    labels.push(guess.label);
    glyphs.push(key.glyphs.length);
    score += guess.confidence;
  }
  score = keys.length === 0 ? -1 : score / keys.length + keys.length * 0.001;
  const comps = findComponents(mask, A4_W, A4_H);
  const diags = comps.map((c) => Math.hypot(c.maxX - c.minX + 1, c.maxY - c.minY + 1)).sort((a, b) => a - b);
  console.log(`\ncomponents ${comps.length} diagonal median ${diags[Math.floor(diags.length / 2)]?.toFixed(1)} max ${diags[diags.length - 1]?.toFixed(1)}`);
  console.log(`\norder ${portrait ? 'portrait' : 'landscape'} keys=${keys.length} score=${score.toFixed(3)}`);
  console.log('labels:', labels.join(' '));
  console.log('glyphs:', glyphs.join(' '));
  console.log(
    'boxes:',
    keys.map((k) => `${(k.x * A4_W).toFixed(0)},${(k.y * A4_H).toFixed(0)},${(k.w * A4_W).toFixed(0)}x${(k.h * A4_H).toFixed(0)}`).join(' '),
  );
  if (!best || score > best.score) best = { score, labels, keys: keys.length, glyphs, crops };
}

if (best) {
  writeFileSync('/workspace/ml/crops.bin', Uint8Array.from(best.crops));
  const n = Math.min(best.labels.length, truth.length);
  let correct = 0;
  const wrong: string[] = [];
  for (let i = 0; i < n; i++) {
    if (best.labels[i].toLowerCase() === truth[i].toLowerCase()) correct++;
    else wrong.push(`${truth[i]}->${best.labels[i]}`);
  }
  console.log(`\nDETECTED ${best.keys} keys, TRUTH ${truth.length}`);
  console.log(`CHAR ACC ${correct}/${truth.length} = ${(correct / truth.length).toFixed(3)}`);
  console.log('wrong:', wrong.join(' '));
}
