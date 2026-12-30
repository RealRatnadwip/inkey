import type { Mat3, Pt } from '../core/homography';
import {
  clamp,
  convexHull,
  distance,
  isConvexQuad,
  lerpPt,
  maxAreaQuad,
  orderQuad,
  polygonArea,
  type Quad,
} from '../core/geometry';
import { invertMat3, projectPoint, solveHomography } from '../core/homography';

export interface PaperLock {
  /** Sheet corners in frame normalized coordinates, TL TR BR BL. */
  corners: Quad;
  frameToPaper: Mat3;
  paperToFrame: Mat3;
  confidence: number;
  at: number;
  manual: boolean;
}

export interface PaperDetectorOptions {
  /** Fraction of the frame the sheet must cover. */
  minArea?: number;
  maxArea?: number;
  /** How long a lost sheet keeps its last lock, in ms. */
  holdMs?: number;
}

const PAPER_UNIT: readonly [Pt, Pt, Pt, Pt] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

const DEFAULTS: Required<PaperDetectorOptions> = {
  minArea: 0.08,
  maxArea: 0.96,
  holdMs: 700,
};

/**
 * Finds the sheet as the largest bright, convex region in a small grayscale
 * frame and keeps a smoothed perspective lock on it. Runs a handful of times
 * per second, not per frame.
 */
export class PaperTracker {
  private readonly options: Required<PaperDetectorOptions>;

  private scratch: Uint8Array | null = null;
  private visited: Uint8Array | null = null;
  private stack: Int32Array | null = null;
  private rowMin: Int32Array | null = null;
  private rowMax: Int32Array | null = null;
  private colMin: Int32Array | null = null;
  private colMax: Int32Array | null = null;
  private histogram = new Uint32Array(256);

  private smoothed: Quad | null = null;
  private lock: PaperLock | null = null;
  private lastSeenAt = 0;
  private misses = 0;

  constructor(options: PaperDetectorOptions = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  get current(): PaperLock | null {
    return this.lock;
  }

  reset(): void {
    this.smoothed = null;
    this.lock = null;
    this.lastSeenAt = 0;
    this.misses = 0;
  }

  /** Sets a lock from four taps instead of detection. */
  setManual(corners: Quad, nowMs: number): PaperLock | null {
    const ordered = orderQuad(corners);
    if (!ordered) return null;
    const lock = buildLock(ordered, 1, nowMs, true);
    if (!lock) return null;
    this.smoothed = ordered;
    this.lock = lock;
    this.lastSeenAt = nowMs;
    this.misses = 0;
    return lock;
  }

  detect(gray: Uint8Array, width: number, height: number, nowMs: number): PaperLock | null {
    const quad = this.findQuad(gray, width, height);
    if (!quad) return this.holdOrDrop(nowMs);

    const normalized: Quad = [
      { x: quad[0].x / width, y: quad[0].y / height },
      { x: quad[1].x / width, y: quad[1].y / height },
      { x: quad[2].x / width, y: quad[2].y / height },
      { x: quad[3].x / width, y: quad[3].y / height },
    ];

    if (!this.accepts(normalized, gray, width, height)) {
      return this.holdOrDrop(nowMs);
    }

    const smoothed = this.smooth(normalized);
    const confidence = clamp(
      0.4 + polygonArea(smoothed) / 0.6,
      0.4,
      0.99,
    );
    const lock = buildLock(smoothed, confidence, nowMs, false);
    if (!lock) return this.holdOrDrop(nowMs);

    this.lock = lock;
    this.lastSeenAt = nowMs;
    this.misses = 0;
    return lock;
  }

  private holdOrDrop(nowMs: number): PaperLock | null {
    this.misses += 1;
    if (this.lock && nowMs - this.lastSeenAt <= this.options.holdMs) {
      return this.lock;
    }
    this.lock = null;
    this.smoothed = null;
    return null;
  }

  private smooth(next: Quad): Quad {
    if (!this.smoothed) {
      this.smoothed = next;
      return next;
    }
    let jump = 0;
    for (let i = 0; i < 4; i++) {
      jump = Math.max(jump, distance(this.smoothed[i], next[i]));
    }
    const alpha = jump > 0.12 ? 0.85 : jump > 0.05 ? 0.55 : 0.28;
    const out: Quad = [
      lerpPt(this.smoothed[0], next[0], alpha),
      lerpPt(this.smoothed[1], next[1], alpha),
      lerpPt(this.smoothed[2], next[2], alpha),
      lerpPt(this.smoothed[3], next[3], alpha),
    ];
    this.smoothed = out;
    return out;
  }

  private accepts(quad: Quad, gray: Uint8Array, width: number, height: number): boolean {
    const area = polygonArea(quad);
    if (area < this.options.minArea || area > this.options.maxArea) return false;

    const sides = [
      distance(quad[0], quad[1]),
      distance(quad[1], quad[2]),
      distance(quad[2], quad[3]),
      distance(quad[3], quad[0]),
    ];
    const longest = Math.max(...sides);
    const shortest = Math.min(...sides);
    if (shortest < 0.08 || longest / shortest > 6) return false;

    const h = solveHomography(quad, PAPER_UNIT);
    if (!h) return false;

    let inside = 0;
    let insideCount = 0;
    for (let v = 1; v <= 4; v++) {
      for (let u = 1; u <= 4; u++) {
        const p = projectPoint(h, { x: u / 5, y: v / 5 });
        if (!p) continue;
        inside += sampleLuma(gray, width, height, p.x, p.y);
        insideCount += 1;
      }
    }
    if (insideCount === 0) return false;
    inside /= insideCount;

    let outside = 0;
    let outsideCount = 0;
    for (let i = 0; i < 4; i++) {
      const a = quad[i];
      const b = quad[(i + 1) % 4];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const center = {
        x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4,
        y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4,
      };
      const out = {
        x: mid.x + (mid.x - center.x) * 0.18,
        y: mid.y + (mid.y - center.y) * 0.18,
      };
      if (out.x < 0.01 || out.x > 0.99 || out.y < 0.01 || out.y > 0.99) continue;
      outside += sampleLuma(gray, width, height, out.x, out.y);
      outsideCount += 1;
    }

    if (outsideCount > 0) {
      outside /= outsideCount;
      if (inside - outside < 5 && inside < 165) return false;
    }

    return inside > 70;
  }

  private findQuad(gray: Uint8Array, width: number, height: number): Quad | null {
    const scratch = this.ensureScratch(width, height);
    blur3(gray, scratch, width, height);

    const threshold = Math.max(95, Math.min(215, otsu(scratch, this.histogram)));

    const visited = this.visited!;
    visited.fill(0);
    const stack = this.stack!;
    const rowMin = this.rowMin!;
    const rowMax = this.rowMax!;
    const colMin = this.colMin!;
    const colMax = this.colMax!;

    const total = width * height;
    let bestArea = 0;
    let bestStart = -1;
    let bestLabel = 0;
    const labels = this.labelsFor(total);

    let nextLabel = 0;
    for (let start = 0; start < total; start++) {
      if (visited[start] || scratch[start] <= threshold) continue;
      nextLabel += 1;
      let top = 0;
      stack[top++] = start;
      visited[start] = 1;
      let area = 0;

      while (top > 0) {
        const idx = stack[--top];
        labels[idx] = nextLabel;
        area += 1;
        const x = idx % width;
        const y = (idx / width) | 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = ny * width + nx;
            if (visited[nIdx] || scratch[nIdx] <= threshold) continue;
            visited[nIdx] = 1;
            stack[top++] = nIdx;
          }
        }
      }

      if (area > bestArea) {
        bestArea = area;
        bestStart = start;
        bestLabel = nextLabel;
      }
    }

    if (bestStart < 0 || bestArea < total * this.options.minArea) return null;

    rowMin.fill(width);
    rowMax.fill(-1);
    colMin.fill(height);
    colMax.fill(-1);

    for (let idx = 0; idx < total; idx++) {
      if (labels[idx] !== bestLabel) continue;
      const x = idx % width;
      const y = (idx / width) | 0;
      if (x < rowMin[y]) rowMin[y] = x;
      if (x > rowMax[y]) rowMax[y] = x;
      if (y < colMin[x]) colMin[x] = y;
      if (y > colMax[x]) colMax[x] = y;
    }

    const boundary: Pt[] = [];
    for (let y = 0; y < height; y++) {
      if (rowMax[y] < 0) continue;
      boundary.push({ x: rowMin[y], y });
      boundary.push({ x: rowMax[y], y });
    }
    for (let x = 0; x < width; x++) {
      if (colMax[x] < 0) continue;
      boundary.push({ x, y: colMin[x] });
      boundary.push({ x, y: colMax[x] });
    }

    const hull = convexHull(boundary);
    const quad = maxAreaQuad(hull);
    if (!quad) return null;

    const ordered = orderQuad(quad);
    if (!ordered || !isConvexQuad(ordered)) return null;
    return ordered;
  }

  private labels: Int32Array | null = null;

  private labelsFor(total: number): Int32Array {
    if (!this.labels || this.labels.length !== total) {
      this.labels = new Int32Array(total);
    } else {
      this.labels.fill(0);
    }
    return this.labels;
  }

  private ensureScratch(width: number, height: number): Uint8Array {
    const total = width * height;
    if (!this.scratch || this.scratch.length !== total) {
      this.scratch = new Uint8Array(total);
      this.visited = new Uint8Array(total);
      this.stack = new Int32Array(total);
      this.rowMin = new Int32Array(height);
      this.rowMax = new Int32Array(height);
      this.colMin = new Int32Array(width);
      this.colMax = new Int32Array(width);
      this.labels = new Int32Array(total);
    }
    this.scratch.set(this.graySource ?? this.scratch);
    return this.scratch;
  }

  private graySource: Uint8Array | null = null;

  setSource(gray: Uint8Array): void {
    this.graySource = gray;
  }
}

function buildLock(corners: Quad, confidence: number, at: number, manual: boolean): PaperLock | null {
  const frameToPaper = solveHomography(corners, PAPER_UNIT);
  if (!frameToPaper) return null;
  const paperToFrame = invertMat3(frameToPaper);
  if (!paperToFrame) return null;
  return { corners, frameToPaper, paperToFrame, confidence, at, manual };
}

export function sampleLuma(
  gray: Uint8Array,
  width: number,
  height: number,
  nx: number,
  ny: number,
): number {
  const x = Math.round(nx * (width - 1));
  const y = Math.round(ny * (height - 1));
  if (x < 0 || y < 0 || x >= width || y >= height) return 0;
  return gray[y * width + x];
}

function blur3(src: Uint8Array, dst: Uint8Array, width: number, height: number): void {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? src[row + x - 1] : src[row];
      const right = x < width - 1 ? src[row + x + 1] : src[row + x];
      dst[row + x] = (left + src[row + x] * 2 + right) >> 2;
    }
  }
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      const up = y > 0 ? dst[idx - width] : dst[idx];
      const down = y < height - 1 ? dst[idx + width] : dst[idx];
      src[idx] = (up + dst[idx] * 2 + down) >> 2;
    }
  }
  dst.set(src);
}

export function otsu(gray: Uint8Array, histogram: Uint32Array): number {
  histogram.fill(0);
  for (let i = 0; i < gray.length; i++) histogram[gray[i]] += 1;

  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i];

  let sumB = 0;
  let weightB = 0;
  let best = 0;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    weightB += histogram[t];
    if (weightB === 0) continue;
    const weightF = total - weightB;
    if (weightF === 0) break;
    sumB += t * histogram[t];
    const meanB = sumB / weightB;
    const meanF = (sum - sumB) / weightF;
    const between = weightB * weightF * (meanB - meanF) * (meanB - meanF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }

  return threshold;
}
