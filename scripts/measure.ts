/* Scratch harness: runs the real vision path over the photo of Ratnadwip's sheet. */
import { readFileSync, writeFileSync } from 'node:fs';
import { PaperTracker } from '../src/vision/paper';
import { INK_RATIO, buildInkMask, deskew, estimateSkew, findComponents, glyphCropFromGray, groupKeys, inkRegionOf, paperLevelOf, removeLongStrokes, removeRules, type CropTuning } from '../src/vision/glyphs';
import { Recognizer, readKey } from '../src/vision/recognize';
import { warpPaper } from '../src/vision/warp';
import { invertMat3, solveHomography, type Pt } from '../src/core/homography';

// PHOTO=full warps from the camera's own frame instead of a downsampled copy,
// which is where the pixels for a readable letter come from.
const full = process.env.PHOTO === 'full';
const W = full ? 1280 : 960;
const H = full ? 960 : 720;
// The warp size decides how much ink a letter carries into the 28x28 crop.
const A4_W = Number(process.env.A4W ?? 384);
const A4_H = Math.round((A4_W * 543) / 384);

const raw = readFileSync(full ? '/workspace/ml/photo_gray_full.bin' : '/workspace/ml/photo_gray.bin');
const gray = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);

// 160x120 box downsample, the same shape the app feeds the paper detector
const pw = 160;
const ph = 120;
const stepX = W / pw;
const stepY = H / ph;
const small = new Uint8Array(pw * ph);
for (let y = 0; y < ph; y++) {
  for (let x = 0; x < pw; x++) {
    let sum = 0;
    let n = 0;
    for (let dy = 0; dy < stepY; dy++) {
      for (let dx = 0; dx < stepX; dx++) {
        sum += gray[(y * stepY + dy) * W + x * stepX + dx];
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

const ratio = Number(process.env.INK ?? INK_RATIO);

const tuning: CropTuning = {
  darkOffset: Number(process.env.DARK ?? 16),
  lineFactor: Number(process.env.LINE ?? 1.15),
  localPaper: process.env.LOCAL !== '0',
  verticalFactor: Number(process.env.VERT ?? 0),
  dropEdgeInk: process.env.EDGE === '1',
  frameInterior: process.env.FRAME !== '0',
  killThroughLines: process.env.RULE !== '0',
  smoothing: Number(process.env.SMOOTH ?? 2),
  centerOfMass: process.env.COM === '1',
};
console.log('tuning', JSON.stringify(tuning));

// ENSEMBLE reads every key several times, over the crop settings that are close
// calls, and adds up what the model says. A weak model is often wrong once and
// right across a small spread of thresholds.
const VARIANTS: CropTuning[] =
  process.env.ENSEMBLE === '1'
    ? [
        { ...tuning },
        { ...tuning, darkOffset: tuning.darkOffset - 8 },
        { ...tuning, darkOffset: tuning.darkOffset + 8 },
        { ...tuning, frameInterior: false },
        { ...tuning, smoothing: 1 },
        { ...tuning, smoothing: 0 },
      ]
    : [tuning];

const recognizer = await Recognizer.load('http://127.0.0.1:4173/models');
const paper: Pt[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const truth = 'ABCDEFGHIJKLMNOPQRSTU'.split('');
let best: { score: number; labels: string[]; keys: number; glyphs: number[]; crops: number[]; regions: number[]; meta: number[][]; centers: number[][] } | null = null;

// Where each letter actually sits on the rectified sheet, read off the warp by
// eye. Used only by this harness, to match a detected key to the letter it
// belongs to instead of trusting reading order.
const TRUTH_POS: Record<string, [number, number]> = {
  A: [65, 235], B: [120, 228], C: [178, 228], D: [233, 218], E: [285, 213], F: [335, 213],
  G: [93, 313], H: [138, 308], I: [185, 303], J: [233, 303], K: [278, 295], L: [330, 298],
  M: [125, 385], N: [173, 383], O: [220, 380], P: [273, 370], Q: [315, 373],
  R: [115, 450], S: [178, 445], T: [233, 443], U: [295, 433],
};

// ORDER picks which corner assignment is measured. The harness measures the
// reader, so it is pinned to the upright warp; choosing an orientation is a
// separate problem from reading a letter.
const ORDER = Number(process.env.ORDER ?? 0);
for (const corners of [orders[ORDER] ?? orders[0]]) {
  const frameToPaper = solveHomography(corners, paper);
  const paperToFrame = frameToPaper ? invertMat3(frameToPaper) : null;
  if (!paperToFrame) continue;
  const rawWarped = new Uint8Array(A4_W * A4_H);
  warpPaper(gray, W, H, paperToFrame, A4_W, A4_H, rawWarped);
  const probe = buildInkMask(rawWarped, A4_W, A4_H, ratio);
  const skew = estimateSkew(probe, A4_W, A4_H);
  const warped = deskew(rawWarped, A4_W, A4_H, skew);
  console.log('skew', skew);

  writeFileSync(`/workspace/ml/warp_${portrait ? 'p' : 'l'}_${ORDER}.bin`, warped);
  const mask = buildInkMask(warped, A4_W, A4_H, ratio);
  const paperLevel = paperLevelOf(warped);
  console.log('paper level', paperLevel);
  removeLongStrokes(mask, A4_W, A4_H, Math.round(A4_H * 0.2));
  writeFileSync(`/workspace/ml/mask_${ORDER}.bin`, mask.map((v) => v * 255));
  const keys = groupKeys(mask, A4_W, A4_H, warped);
  const labels: string[] = [];
  const centers: number[][] = [];
  const crops: number[] = [];
  const regions: number[] = [];
  const meta: number[][] = [];
  let score = 0;
  const glyphs: number[] = [];
  for (const key of keys) {
    if (key.glyphs[0]) {
      const c = glyphCropFromGray(warped, A4_W, A4_H, key.glyphs[0], paperLevel, tuning);
      if (c) crops.push(...Array.from(c.pixels));
      const r = inkRegionOf(warped, A4_W, A4_H, key.glyphs[0], paperLevel, tuning);
      if (r) {
        meta.push([r.width, r.height, regions.length / 1]);
        regions.push(...Array.from(r.mask));
        meta[meta.length - 1][2] = regions.length - r.width * r.height;
      }
    }
    const guess = readKey(recognizer, key, warped, A4_W, A4_H, paperLevel, tuning);
    if (VARIANTS.length > 1 && key.glyphs.length === 1) {
      const totals = new Map<string, number>();
      for (const variant of VARIANTS) {
        const crop = glyphCropFromGray(warped, A4_W, A4_H, key.glyphs[0], paperLevel, variant);
        if (!crop) continue;
        for (const candidate of recognizer.classify(crop).candidates) {
          totals.set(candidate.label, (totals.get(candidate.label) ?? 0) + candidate.p);
        }
      }
      let bestLabel = guess.label;
      let bestTotal = -1;
      for (const [label, total] of totals) {
        if (total > bestTotal) {
          bestTotal = total;
          bestLabel = label;
        }
      }
      labels.push(bestLabel);
    } else {
      labels.push(guess.label);
    }
    centers.push([(key.x + key.w / 2) * A4_W, (key.y + key.h / 2) * A4_H]);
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
  if (!best || score > best.score) best = { score, labels, keys: keys.length, glyphs, crops, regions, meta, centers };
}

if (best) {
  writeFileSync('/workspace/ml/crops.bin', Uint8Array.from(best.crops));
  writeFileSync('/workspace/ml/regions.bin', Uint8Array.from(best.regions));
  writeFileSync('/workspace/ml/regions.json', JSON.stringify(best.meta));
  // Match each letter on the sheet to the nearest detected key, so a stray key
  // from the ribbon or the margin does not shift every letter after it.
  let matched = 0;
  let correct = 0;
  const matchedPairs: { letter: string; guess: string; index: number; dist: number }[] = [];
  const wrong: string[] = [];
  const missing: string[] = [];
  for (const letter of truth) {
    const scale = A4_W / 384;
    const base = TRUTH_POS[letter];
    const at = base ? [base[0] * scale, base[1] * scale] : undefined;
    if (!at) continue;
    let bestDist = Infinity;
    let bestIdx = -1;
    for (let i = 0; i < best.centers.length; i++) {
      const d = Math.hypot(best.centers[i][0] - at[0], best.centers[i][1] - at[1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx < 0 || bestDist > 22 * scale) {
      missing.push(letter);
      continue;
    }
    matched++;
    matchedPairs.push({ letter, guess: best.labels[bestIdx], index: bestIdx, dist: Math.round(bestDist) });
    if (best.labels[bestIdx].toLowerCase() === letter.toLowerCase()) correct++;
    else wrong.push(`${letter}->${best.labels[bestIdx]}(${bestDist.toFixed(0)}px)`);
  }
  console.log(`\nDETECTED ${best.keys} keys, TRUTH ${truth.length}, MATCHED ${matched}`);
  console.log(`CHAR ACC ${correct}/${truth.length} = ${(correct / truth.length).toFixed(3)}`);
  writeFileSync('/workspace/ml/matched.json', JSON.stringify(matchedPairs));
  console.log('missing:', missing.join(' ') || 'none');
  console.log('wrong:', wrong.join(' '));
}
