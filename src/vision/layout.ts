export interface DrawnKey {
  id: string;
  /** Normalized paper coordinates. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Mean brightness inside the box at scan time, used for the shadow cue. */
  brightness: number;
}

export interface LayoutScanOptions {
  /** Minimum hole area as a fraction of the sheet. */
  minArea?: number;
  maxArea?: number;
  /** Threshold offset below the local mean that counts as ink. */
  inkBias?: number;
}

const DEFAULTS: Required<LayoutScanOptions> = {
  minArea: 0.0012,
  maxArea: 0.3,
  inkBias: 16,
};

interface Hole {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
}

/**
 * Finds the boxes somebody drew on the sheet.
 *
 * The warped sheet is thresholded against a local mean so uneven lighting does
 * not swallow one corner. Pencil and ink strokes become "ink"; every region of
 * paper that the ink fully encloses is a key. That handles wonky rectangles,
 * double strokes, and grids, because nothing here assumes a shape.
 */
export function extractDrawnKeys(
  warped: Uint8Array,
  width: number,
  height: number,
  options: LayoutScanOptions = {},
): DrawnKey[] {
  const opts = { ...DEFAULTS, ...options };
  const total = width * height;

  const integral = buildIntegral(warped, width, height);
  const ink = new Uint8Array(total);
  const radius = Math.max(6, Math.round(width * 0.028));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const mean = windowMean(integral, width, height, x, y, radius);
      const v = warped[idx];
      ink[idx] = v < mean - opts.inkBias || v < 70 ? 1 : 0;
    }
  }

  dilate3(ink, width, height);

  const outside = new Uint8Array(total);
  const stack = new Int32Array(total);
  let top = 0;
  for (let x = 0; x < width; x++) {
    pushSeed(x, 0);
    pushSeed(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    pushSeed(0, y);
    pushSeed(width - 1, y);
  }
  while (top > 0) {
    const idx = stack[--top];
    const x = idx % width;
    const y = (idx / width) | 0;
    if (x > 0) visit(idx - 1);
    if (x < width - 1) visit(idx + 1);
    if (y > 0) visit(idx - width);
    if (y < height - 1) visit(idx + width);
  }

  const seen = new Uint8Array(total);
  const holes: Hole[] = [];

  for (let start = 0; start < total; start++) {
    if (ink[start] || outside[start] || seen[start]) continue;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let area = 0;

    top = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const idx = stack[--top];
      const x = idx % width;
      const y = (idx / width) | 0;
      area += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0) step(idx - 1);
      if (x < width - 1) step(idx + 1);
      if (y > 0) step(idx - width);
      if (y < height - 1) step(idx + width);
    }

    holes.push({ minX, minY, maxX, maxY, area });
  }

  const minArea = opts.minArea * total;
  const maxArea = opts.maxArea * total;
  const candidates: DrawnKey[] = [];

  for (const hole of holes) {
    if (hole.area < minArea || hole.area > maxArea) continue;
    const bw = hole.maxX - hole.minX + 1;
    const bh = hole.maxY - hole.minY + 1;
    if (bw < Math.max(10, width * 0.03) || bh < Math.max(10, height * 0.02)) continue;
    if (bw > width * 0.94 || bh > height * 0.94) continue;
    const fill = hole.area / (bw * bh);
    if (fill < 0.4) continue;
    const aspect = Math.max(bw / bh, bh / bw);
    if (aspect > 6) continue;

    candidates.push({
      id: '',
      x: hole.minX / width,
      y: hole.minY / height,
      w: bw / width,
      h: bh / height,
      brightness: meanRegion(warped, width, hole),
    });
  }

  const merged = mergeOverlapping(candidates);
  const ordered = sortReadingOrder(merged);
  return ordered.map((key, index) => ({ ...key, id: `k${index + 1}` }));

  function visit(idx: number): void {
    if (outside[idx] || ink[idx]) return;
    outside[idx] = 1;
    stack[top++] = idx;
  }

  function step(idx: number): void {
    if (seen[idx] || outside[idx] || ink[idx]) return;
    seen[idx] = 1;
    stack[top++] = idx;
  }

  function pushSeed(x: number, y: number): void {
    const idx = y * width + x;
    if (outside[idx] || ink[idx]) return;
    outside[idx] = 1;
    stack[top++] = idx;
  }
}

function buildIntegral(gray: Uint8Array, width: number, height: number): Uint32Array {
  const integral = new Uint32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      rowSum += gray[y * width + x];
      integral[(y + 1) * (width + 1) + (x + 1)] =
        integral[y * (width + 1) + (x + 1)] + rowSum;
    }
  }
  return integral;
}

function windowMean(
  integral: Uint32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  radius: number,
): number {
  const x0 = Math.max(0, x - radius);
  const y0 = Math.max(0, y - radius);
  const x1 = Math.min(width, x + radius + 1);
  const y1 = Math.min(height, y + radius + 1);
  const stride = width + 1;
  const sum =
    integral[y1 * stride + x1] -
    integral[y0 * stride + x1] -
    integral[y1 * stride + x0] +
    integral[y0 * stride + x0];
  return sum / ((x1 - x0) * (y1 - y0));
}

function dilate3(mask: Uint8Array, width: number, height: number): void {
  const copy = new Uint8Array(mask);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (copy[idx]) continue;
      if (
        (x > 0 && copy[idx - 1]) ||
        (x < width - 1 && copy[idx + 1]) ||
        (y > 0 && copy[idx - width]) ||
        (y < height - 1 && copy[idx + width])
      ) {
        mask[idx] = 1;
      }
    }
  }
}

function meanRegion(gray: Uint8Array, width: number, hole: Hole): number {
  let sum = 0;
  let count = 0;
  for (let y = hole.minY; y <= hole.maxY; y++) {
    for (let x = hole.minX; x <= hole.maxX; x++) {
      sum += gray[y * width + x];
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}

function mergeOverlapping(keys: DrawnKey[]): DrawnKey[] {
  const sorted = [...keys].sort((a, b) => b.w * b.h - a.w * a.h);
  const kept: DrawnKey[] = [];
  for (const key of sorted) {
    let duplicate = false;
    for (const existing of kept) {
      const ix = Math.max(key.x, existing.x);
      const iy = Math.max(key.y, existing.y);
      const ax = Math.min(key.x + key.w, existing.x + existing.w);
      const ay = Math.min(key.y + key.h, existing.y + existing.h);
      if (ax <= ix || ay <= iy) continue;
      const inter = (ax - ix) * (ay - iy);
      const smaller = Math.min(key.w * key.h, existing.w * existing.h);
      if (inter / smaller > 0.6) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) kept.push(key);
  }
  return kept;
}

export function sortReadingOrder(keys: DrawnKey[]): DrawnKey[] {
  if (keys.length === 0) return [];
  const heights = keys.map((k) => k.h).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)];
  const rowTolerance = Math.max(0.02, medianHeight * 0.6);

  const rows: { y: number; keys: DrawnKey[] }[] = [];
  for (const key of [...keys].sort((a, b) => a.y - b.y)) {
    const cy = key.y + key.h / 2;
    const row = rows.find((r) => Math.abs(r.y - cy) <= rowTolerance);
    if (row) {
      row.keys.push(key);
      row.y = row.keys.reduce((sum, k) => sum + k.y + k.h / 2, 0) / row.keys.length;
    } else {
      rows.push({ y: cy, keys: [key] });
    }
  }

  const out: DrawnKey[] = [];
  for (const row of rows) {
    row.keys.sort((a, b) => a.x - b.x);
    out.push(...row.keys);
  }
  return out;
}
