import type { GlyphCrop, KeyBox } from './glyphs';
import { CROP_TUNING, glyphCropFromGray, type CropTuning } from './glyphs';
import type { KeyKind } from '../keyboard/keys';

export interface Candidate {
  label: string;
  p: number;
}

export interface GlyphGuess {
  label: string;
  confidence: number;
  candidates: Candidate[];
}

export interface KeyGuess {
  label: string;
  kind: KeyKind;
  confidence: number;
  flagged: boolean;
  candidates: string[];
  note: string;
}

const SPECIAL_WORDS = [
  'space',
  'enter',
  'tab',
  'shift',
  'caps',
  'sym',
  'symbol',
  'bksp',
  'backspace',
  'return',
  'delete',
  'del',
];

const WORD_TO_KIND: Record<string, KeyKind> = {
  space: 'space',
  enter: 'enter',
  return: 'enter',
  tab: 'tab',
  shift: 'shift',
  caps: 'caps',
  sym: 'symbol',
  symbol: 'symbol',
  bksp: 'backspace',
  backspace: 'backspace',
  delete: 'backspace',
  del: 'backspace',
};

/** Pairs a single camera should never be sure about on its own. */
const CONFUSABLE: [string, string][] = [
  ['0', 'o'],
  ['1', 'l'],
  ['1', 'i'],
  ['l', 'i'],
  ['5', 's'],
  ['2', 'z'],
  ['8', 'b'],
  ['6', 'b'],
  ['9', 'g'],
  ['q', '9'],
  ['u', 'v'],
  ['c', 'e'],
  ['w', 'v'],
  ['m', 'n'],
];

interface Meta {
  classes: string[];
  hidden: number;
  input: number;
  layers: { name: string; shape: number[]; dtype: string; scale?: number }[];
  testAccuracy?: number;
}

export class Recognizer {
  readonly classes: string[];
  readonly testAccuracy: number;
  private readonly hidden: number;
  private readonly w1: Float32Array;
  private readonly b1: Float32Array;
  private readonly w2: Float32Array;
  private readonly b2: Float32Array;
  private readonly activations: Float32Array;
  private readonly logits: Float32Array;
  private readonly input: Float32Array;

  constructor(meta: Meta, buffer: ArrayBuffer) {
    this.classes = meta.classes;
    this.hidden = meta.hidden;
    this.testAccuracy = meta.testAccuracy ?? 0;

    const inputSize = meta.input;
    const w1Count = this.hidden * inputSize;
    const w2Count = meta.classes.length * this.hidden;

    const int8 = new Int8Array(buffer, 0, w1Count);
    const scale1 = meta.layers[0].scale ?? 1;
    this.w1 = new Float32Array(w1Count);
    for (let i = 0; i < w1Count; i++) this.w1[i] = int8[i] * scale1;

    let offset = w1Count;
    this.b1 = new Float32Array(buffer.slice(offset, offset + this.hidden * 4));
    offset += this.hidden * 4;

    const int8b = new Int8Array(buffer, offset, w2Count);
    const scale2 = meta.layers[2].scale ?? 1;
    this.w2 = new Float32Array(w2Count);
    for (let i = 0; i < w2Count; i++) this.w2[i] = int8b[i] * scale2;
    offset += w2Count;

    this.b2 = new Float32Array(buffer.slice(offset, offset + meta.classes.length * 4));

    this.activations = new Float32Array(this.hidden);
    this.logits = new Float32Array(meta.classes.length);
    this.input = new Float32Array(inputSize);
  }

  static async load(base = '/models'): Promise<Recognizer> {
    const [metaResponse, weightsResponse] = await Promise.all([
      fetch(`${base}/glyphs.json`),
      fetch(`${base}/glyphs.bin`),
    ]);
    if (!metaResponse.ok || !weightsResponse.ok) {
      throw new Error('glyph model is missing');
    }
    const meta = (await metaResponse.json()) as Meta;
    const buffer = await weightsResponse.arrayBuffer();
    return new Recognizer(meta, buffer);
  }

  classify(crop: GlyphCrop): GlyphGuess {
    const input = this.input;
    for (let i = 0; i < input.length; i++) input[i] = crop.pixels[i] / 255;

    const hidden = this.hidden;
    const w1 = this.w1;
    for (let h = 0; h < hidden; h++) {
      const row = h * input.length;
      let sum = this.b1[h];
      for (let i = 0; i < input.length; i++) sum += w1[row + i] * input[i];
      this.activations[h] = sum > 0 ? sum : 0;
    }

    const classes = this.classes;
    for (let c = 0; c < classes.length; c++) {
      const row = c * hidden;
      let sum = this.b2[c];
      for (let h = 0; h < hidden; h++) sum += this.w2[row + h] * this.activations[h];
      this.logits[c] = sum;
    }

    let max = -Infinity;
    for (let c = 0; c < classes.length; c++) if (this.logits[c] > max) max = this.logits[c];
    let total = 0;
    for (let c = 0; c < classes.length; c++) {
      const e = Math.exp(this.logits[c] - max);
      this.logits[c] = e;
      total += e;
    }

    const ranked: Candidate[] = [];
    for (let c = 0; c < classes.length; c++) {
      ranked.push({ label: classes[c], p: this.logits[c] / total });
    }
    ranked.sort((a, b) => b.p - a.p);

    return {
      label: ranked[0].label,
      confidence: ranked[0].p,
      candidates: ranked.slice(0, 3),
    };
  }
}

export function isConfusable(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return CONFUSABLE.some(
    ([p, q]) => (p === x && q === y) || (p === y && q === x),
  );
}

export function judge(guess: GlyphGuess): { flagged: boolean; note: string } {
  const second = guess.candidates[1];
  const margin = second ? guess.confidence - second.p : 1;
  if (guess.confidence < 0.55) {
    return { flagged: true, note: `low confidence ${guess.confidence.toFixed(2)}` };
  }
  if (margin < 0.18) {
    return { flagged: true, note: `close call ${guess.label} or ${second?.label ?? ''}` };
  }
  if (second && isConfusable(guess.label, second.label) && margin < 0.32) {
    return { flagged: true, note: `${guess.label} against ${second.label}` };
  }
  return { flagged: false, note: 'read' };
}

/**
 * Shape rules for the keys people draw as a symbol rather than a letter.
 * A wide flat bar is space. An arrow is read by the end its head sits on:
 * left is backspace, right is tab, up is shift, down is enter.
 */
export function shapeRule(crop: GlyphCrop): { kind: KeyKind; confidence: number } | null {
  if (crop.aspect >= 2.6 && crop.density >= 0.4) {
    return { kind: 'space', confidence: 0.8 };
  }
  if (crop.aspect <= 1 / 2.6 && crop.density >= 0.4) {
    return { kind: 'shift', confidence: 0.55 };
  }

  const arrow = arrowDirection(crop.pixels);
  if (arrow) return { kind: arrow.kind, confidence: arrow.confidence };
  return null;
}

function arrowDirection(pixels: Uint8Array): { kind: KeyKind; confidence: number } | null {
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      const v = pixels[y * 28 + x];
      if (v < 90) continue;
      sumX += x;
      sumY += y;
      count += 1;
    }
  }
  if (count < 24) return null;
  const cx = sumX / count;
  const cy = sumY / count;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      if (pixels[y * 28 + x] < 90) continue;
      const dx = x - cx;
      const dy = y - cy;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ax = Math.cos(angle);
  const ay = Math.sin(angle);

  let extent = 0;
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      if (pixels[y * 28 + x] < 90) continue;
      extent = Math.max(extent, Math.abs((x - cx) * ax + (y - cy) * ay));
    }
  }
  if (extent < 5) return null;

  let headNeg = 0;
  let headPos = 0;
  let shaftNeg = 0;
  let shaftPos = 0;
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      if (pixels[y * 28 + x] < 90) continue;
      const along = (x - cx) * ax + (y - cy) * ay;
      const across = Math.abs(-(x - cx) * ay + (y - cy) * ax);
      if (along < -extent * 0.45) {
        headNeg += across;
        shaftNeg += 1;
      } else if (along > extent * 0.45) {
        headPos += across;
        shaftPos += 1;
      }
    }
  }
  if (shaftNeg < 4 || shaftPos < 4) return null;

  const spreadNeg = headNeg / shaftNeg;
  const spreadPos = headPos / shaftPos;
  const headAtNeg = spreadNeg > spreadPos * 1.8;
  const headAtPos = spreadPos > spreadNeg * 1.8;
  if (!headAtNeg && !headAtPos) return null;

  const spread = headAtNeg ? spreadNeg : spreadPos;
  if (spread < 2.2) return null;

  const dirX = headAtNeg ? -ax : ax;
  const dirY = headAtNeg ? -ay : ay;

  if (Math.abs(dirX) >= Math.abs(dirY)) {
    return dirX < 0
      ? { kind: 'backspace', confidence: 0.62 }
      : { kind: 'tab', confidence: 0.5 };
  }
  return dirY < 0
    ? { kind: 'shift', confidence: 0.55 }
    : { kind: 'enter', confidence: 0.6 };
}

function levenshtein(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp: number[] = new Array(rows * cols).fill(0);
  for (let i = 0; i < rows; i++) dp[i * cols] = i;
  for (let j = 0; j < cols; j++) dp[j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i * cols + j] = Math.min(
        dp[(i - 1) * cols + j] + 1,
        dp[i * cols + j - 1] + 1,
        dp[(i - 1) * cols + j - 1] + cost,
      );
    }
  }
  return dp[rows * cols - 1];
}

export function readKey(
  recognizer: Recognizer | null,
  key: KeyBox,
  warped: Uint8Array,
  width: number,
  height: number,
  paper: number,
  tuning: CropTuning = CROP_TUNING,
): KeyGuess {
  if (key.glyphs.length === 0) {
    return {
      label: '',
      kind: 'char',
      confidence: 0,
      flagged: true,
      candidates: [],
      note: 'nothing drawn in this box',
    };
  }

  if (key.glyphs.length === 1) {
    const crop = glyphCropFromGray(warped, width, height, key.glyphs[0], paper, tuning);
    if (!crop) {
      return {
        label: '',
        kind: 'char',
        confidence: 0,
        flagged: true,
        candidates: [],
        note: 'empty box',
      };
    }
    const shape = shapeRule(crop);
    if (shape && shape.confidence >= 0.6) {
      return {
        label: labelForKind(shape.kind),
        kind: shape.kind,
        confidence: shape.confidence,
        flagged: shape.confidence < 0.7,
        candidates: [],
        note: 'read as a shape',
      };
    }
    if (!recognizer) {
      return {
        label: '',
        kind: 'char',
        confidence: 0,
        flagged: true,
        candidates: [],
        note: 'reader still loading',
      };
    }
    const guess = recognizer.classify(crop);
    const verdict = judge(guess);
    return {
      label: guess.label,
      kind: 'char',
      confidence: guess.confidence,
      flagged: verdict.flagged,
      candidates: guess.candidates.map((c) => c.label),
      note: verdict.note,
    };
  }

  // several marks in one box: either a letter drawn in parts, or a written word
  const wide = isWordLike(key.glyphs);
  if (!wide) {
    const merged = mergeGlyphs(key.glyphs);
    const crop = glyphCropFromGray(warped, width, height, merged, paper, tuning);
    if (!crop || !recognizer) {
      return {
        label: '',
        kind: 'char',
        confidence: 0,
        flagged: true,
        candidates: [],
        note: 'reader still loading',
      };
    }
    const guess = recognizer.classify(crop);
    const verdict = judge(guess);
    return {
      label: guess.label,
      kind: 'char',
      confidence: guess.confidence,
      flagged: verdict.flagged,
      candidates: guess.candidates.map((c) => c.label),
      note: verdict.note,
    };
  }

  if (!recognizer) {
    return {
      label: '',
      kind: 'char',
      confidence: 0,
      flagged: true,
      candidates: [],
      note: 'reader still loading',
    };
  }

  let word = '';
  let worst = 1;
  for (const glyph of key.glyphs) {
    const crop = glyphCropFromGray(warped, width, height, glyph, paper, tuning);
    if (!crop) continue;
    const guess = recognizer.classify(crop);
    word += guess.label;
    worst = Math.min(worst, guess.confidence);
  }

  let best: { word: string; distance: number } | null = null;
  for (const candidate of SPECIAL_WORDS) {
    const distance = levenshtein(word, candidate);
    if (!best || distance < best.distance) best = { word: candidate, distance };
  }

  if (!best) {
    return {
      label: '',
      kind: 'char',
      confidence: 0,
      flagged: true,
      candidates: [],
      note: 'nothing readable',
    };
  }
  const allowed = Math.max(1, Math.floor(best.word.length * 0.34));
  if (best.distance <= allowed) {
    const confidence = Math.min(0.9, 0.55 + 0.35 * (1 - best.distance / allowed));
    return {
      label: labelForKind(WORD_TO_KIND[best.word]),
      kind: WORD_TO_KIND[best.word],
      confidence,
      flagged: best.distance > 0 || worst < 0.5,
      candidates: [],
      note: `read as the word ${word}`,
    };
  }

  return {
    label: word,
    kind: 'char',
    confidence: worst * 0.6,
    flagged: true,
    candidates: [],
    note: `unclear word ${word}`,
  };
}

function isWordLike(glyphs: { x: number; y: number; w: number; h: number }[]): boolean {
  if (glyphs.length < 2) return false;
  let minX = 1;
  let maxX = 0;
  let maxW = 0;
  let overlap = false;
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    minX = Math.min(minX, g.x);
    maxX = Math.max(maxX, g.x + g.w);
    maxW = Math.max(maxW, g.w);
    for (let j = i + 1; j < glyphs.length; j++) {
      const other = glyphs[j];
      if (g.x < other.x + other.w && other.x < g.x + g.w) overlap = true;
    }
  }
  const span = maxX - minX;
  return !overlap && span > maxW * 2.1;
}

function mergeGlyphs(glyphs: { x: number; y: number; w: number; h: number }[]) {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const g of glyphs) {
    minX = Math.min(minX, g.x);
    minY = Math.min(minY, g.y);
    maxX = Math.max(maxX, g.x + g.w);
    maxY = Math.max(maxY, g.y + g.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, merged: true };
}

export function labelForKind(kind: KeyKind): string {
  switch (kind) {
    case 'enter':
      return 'Enter';
    case 'backspace':
      return 'Bksp';
    case 'tab':
      return 'Tab';
    case 'space':
      return 'Space';
    case 'shift':
      return 'Shift';
    case 'caps':
      return 'Caps';
    case 'symbol':
      return 'Sym';
    default:
      return '';
  }
}
