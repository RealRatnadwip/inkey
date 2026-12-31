import { readFileSync, writeFileSync } from 'node:fs';
import { PaperTracker } from '../src/vision/paper';
import { buildInkMask, glyphCropFromGray, groupKeys, paperLevelOf, removeLongStrokes } from '../src/vision/glyphs';
import { Recognizer, readKey } from '../src/vision/recognize';
import { warpPaper } from '../src/vision/warp';
import { invertMat3, solveHomography, type Pt } from '../src/core/homography';

const W = 960, H = 720, A4_W = 384, A4_H = 543;
const raw = readFileSync('/workspace/ml/photo_gray.bin');
const gray = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);

const pw = 160, ph = 120;
const small = new Uint8Array(pw * ph);
for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) {
  let sum = 0;
  for (let dy = 0; dy < 6; dy++) for (let dx = 0; dx < 6; dx++) sum += gray[(y*6+dy)*W + x*6+dx];
  small[y*pw+x] = Math.round(sum/36);
}
const lock = new PaperTracker().detect(small, pw, ph, 0)!;
const [tl, tr, br, bl] = lock.corners;
const portrait = Math.hypot(tr.x-tl.x, tr.y-tl.y) < Math.hypot(br.x-tr.x, br.y-tr.y);
const corners: [Pt,Pt,Pt,Pt] = portrait ? [tl,tr,br,bl] : [bl,tl,tr,br];
const paper: Pt[] = [{x:0,y:0},{x:1,y:0},{x:1,y:1},{x:0,y:1}];
const f2p = solveHomography(corners, paper)!;
const p2f = invertMat3(f2p)!;
const warped = new Uint8Array(A4_W*A4_H);
warpPaper(gray, W, H, p2f, A4_W, A4_H, warped);
writeFileSync('/workspace/ml/dbg_warp.bin', warped);

const mask = buildInkMask(warped, A4_W, A4_H);
writeFileSync('/workspace/ml/dbg_mask.bin', mask.map(v => v*255));
const paperLevel = paperLevelOf(warped);
const keys = groupKeys(mask, A4_W, A4_H, warped);
const rec = await Recognizer.load('http://127.0.0.1:4173/models');
const boxes: number[][] = [];
const crops: number[] = [];
for (const key of keys) {
  boxes.push([key.x*A4_W, key.y*A4_H, key.w*A4_W, key.h*A4_H]);
  const g = readKey(rec, key, warped, A4_W, A4_H, paperLevel);
  console.log(`${boxes.length}: box=${boxes[boxes.length-1].map(v=>v.toFixed(0)).join(',')} glyphs=${key.glyphs.length} label=${g.label} conf=${g.confidence.toFixed(2)} note=${g.note}`);
  if (key.glyphs[0]) {
    const c = glyphCropFromGray(warped, A4_W, A4_H, key.glyphs[0], paperLevel);
    if (c) crops.push(...Array.from(c.pixels));
  }
}
writeFileSync('/workspace/ml/dbg_boxes.json', JSON.stringify(boxes));
writeFileSync('/workspace/ml/dbg_crops.bin', Uint8Array.from(crops));
