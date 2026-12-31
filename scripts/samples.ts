/*
 * Cuts labelled training samples out of photographed sheets.
 *
 * He sends photos, not cropped data, so this does the whole front half itself:
 * find the sheet, warp it at the working resolution, find the keys, and cut the
 * same 28x28 crop the reader will see at scan time. Each crop is written out
 * with the character it should be, taken from the order the boxes are found in,
 * and overridable per sheet in labels.json when a box is missed.
 *
 *   python3 scripts/prepare_sheets.py /downloads/*.jpg
 *   npx vite-node scripts/samples.ts
 *   python3 scripts/finetune.py
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PaperTracker } from '../src/vision/paper';
import {
  CROP_TUNING,
  buildInkMask,
  glyphCropFromGray,
  groupKeys,
  paperLevelOf,
  removeLongStrokes,
} from '../src/vision/glyphs';
import { Recognizer, readKey } from '../src/vision/recognize';
import { warpPaper } from '../src/vision/warp';
import { invertMat3, solveHomography, type Pt } from '../src/core/homography';

const SHEETS = process.env.SHEETS ?? '/workspace/ml/sheets';
const OUT = process.env.SAMPLES ?? '/workspace/ml/samples';
const A4_W = Number(process.env.A4W ?? 576); // 576 finds all 21 of his letters
const A4_H = Math.round((A4_W * 543) / 384);
const DETECT_W = 160;
const DETECT_H = 120;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

mkdirSync(OUT, { recursive: true });

// A sheet's labels can be pinned by hand when detection misses a box, e.g.
// {"sheet-2": "ABCDEFGHIJKLMNOPQRSTUVWXYZ"}.
let pinned: Record<string, string> = {};
try {
  pinned = JSON.parse(readFileSync(join(OUT, 'labels.json'), 'utf8'));
} catch {
  pinned = {};
}

const recognizer = await Recognizer.load('http://127.0.0.1:4173/models');
const files = readdirSync(SHEETS).filter((f) => f.endsWith('.bin') && !f.includes('.size.'));
const crops: number[] = [];
const index: {
  sheet: string;
  position: number;
  label: string;
  guess: string;
  box: number[];
  offset: number;
}[] = [];
const perSheet: { sheet: string; letters: number; correct: number }[] = [];

for (const file of files) {
  const name = file.replace(/\.bin$/, '');
  const size = JSON.parse(readFileSync(join(SHEETS, `${name}.size.json`), 'utf8'));
  const W = size.width as number;
  const H = size.height as number;
  const raw = readFileSync(join(SHEETS, file));
  const gray = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);

  const small = new Uint8Array(DETECT_W * DETECT_H);
  const sx = W / DETECT_W;
  const sy = H / DETECT_H;
  for (let y = 0; y < DETECT_H; y++) {
    for (let x = 0; x < DETECT_W; x++) {
      let sum = 0;
      let n = 0;
      for (let dy = 0; dy < sy; dy++) {
        for (let dx = 0; dx < sx; dx++) {
          sum += gray[Math.min(H - 1, (y * sy + dy) | 0) * W + Math.min(W - 1, (x * sx + dx) | 0)];
          n++;
        }
      }
      small[y * DETECT_W + x] = Math.round(sum / n);
    }
  }

  const lock = new PaperTracker().detect(small, DETECT_W, DETECT_H, 0);
  if (!lock) {
    console.log(`${name}: no sheet found, skipped`);
    continue;
  }
  const [tl, tr, br, bl] = lock.corners;
  const portrait = Math.hypot(tr.x - tl.x, tr.y - tl.y) < Math.hypot(br.x - tr.x, br.y - tr.y);
  const corners: [Pt, Pt, Pt, Pt] = portrait ? [tl, tr, br, bl] : [bl, tl, tr, br];
  const frameToPaper = solveHomography(corners, [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]);
  const paperToFrame = frameToPaper ? invertMat3(frameToPaper) : null;
  if (!paperToFrame) {
    console.log(`${name}: could not solve the sheet, skipped`);
    continue;
  }

  const warped = new Uint8Array(A4_W * A4_H);
  warpPaper(gray, W, H, paperToFrame, A4_W, A4_H, warped);
  const paperLevel = paperLevelOf(warped);
  // the same detection mask the harness measures with
  const mask = buildInkMask(warped, A4_W, A4_H);
  removeLongStrokes(mask, A4_W, A4_H, Math.round(A4_H * 0.2));
  const keys = groupKeys(mask, A4_W, A4_H, warped);
  const labels = pinned[name] ?? ALPHABET.join('');
  let correct = 0;
  let seen = 0;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const glyph = key.glyphs[0];
    if (!glyph) continue;
    const crop = glyphCropFromGray(warped, A4_W, A4_H, glyph, paperLevel, CROP_TUNING);
    if (!crop) continue;
    const label = labels[i] ?? '';
    const guess = readKey(recognizer, key, warped, A4_W, A4_H, paperLevel, CROP_TUNING).label;
    if (label) {
      seen += 1;
      if (guess.toLowerCase() === label.toLowerCase()) correct += 1;
    }
    const offset = crops.length;
    crops.push(...Array.from(crop.pixels));
    index.push({
      sheet: name,
      position: i,
      label,
      guess,
      box: [key.x * A4_W, key.y * A4_H, key.w * A4_W, key.h * A4_H].map(Math.round),
      offset,
    });
  }
  perSheet.push({ sheet: name, letters: seen, correct });
  console.log(`${name}: ${keys.length} keys, ${seen} labelled, ${correct} already right`);
}

writeFileSync(join(OUT, 'crops.bin'), Uint8Array.from(crops));
writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1));

// the history is what shows the samples working as they accumulate
let history: { sheet: string; letters: number; correct: number; at: string }[] = [];
try {
  history = JSON.parse(readFileSync(join(OUT, 'history.json'), 'utf8'));
} catch {
  history = [];
}
const at = new Date().toISOString();
for (const row of perSheet) history.push({ ...row, at });
writeFileSync(join(OUT, 'history.json'), JSON.stringify(history, null, 1));
console.log(`samples: ${index.length} crops from ${files.length} sheets -> ${OUT}`);
