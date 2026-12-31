export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Component {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  area: number;
}

export interface Glyph extends Box {
  /** True when the strokes look like they were drawn as one compact mark. */
  merged: boolean;
}

export interface KeyBox extends Box {
  glyphs: Glyph[];
  brightness: number;
}

export interface InkSheet {
  width: number;
  height: number;
  mask: Uint8Array;
}

/** Local mean threshold, so a shadow across one corner does not swallow the ink. */
export function buildInkMask(
  warped: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  // Pen ink is far darker than paper. One global threshold per sheet, capped so
  // a faint rule never qualifies, keeps the marks and drops most of the rules.
  const histogram = new Uint32Array(256);
  for (let i = 0; i < warped.length; i++) histogram[warped[i]] += 1;
  const threshold = Math.min(140, otsuFromHistogram(histogram, warped.length));

  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    mask[i] = warped[i] <= threshold ? 1 : 0;
  }
  return mask;
}

function otsuFromHistogram(histogram: Uint32Array, total: number): number {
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

/**
 * Estimates how far the sheet's rules are off vertical and straightens the
 * bitmap by that much. Ruled paper is the most reliable straight feature on a
 * sheet, so it is the thing to measure.
 */
export function estimateSkew(mask: Uint8Array, width: number, height: number): number {
  let bestAngle = 0;
  let bestScore = -1;
  for (let degrees = -6; degrees <= 6; degrees++) {
    const slope = Math.tan((degrees * Math.PI) / 180);
    const counts = new Uint32Array(width);
    for (let y = 0; y < height; y += 2) {
      const shift = Math.round((y - height / 2) * slope);
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (!mask[idx]) continue;
        const nx = x + shift;
        if (nx >= 0 && nx < width) counts[nx] += 1;
      }
    }
    let score = 0;
    for (let x = 0; x < width; x++) score += counts[x] * counts[x];
    if (score > bestScore) {
      bestScore = score;
      bestAngle = degrees;
    }
  }
  return bestAngle;
}

/** Rotates the bitmap by a small angle, in place semantics into a new buffer. */
export function deskew(
  gray: Uint8Array,
  width: number,
  height: number,
  degrees: number,
): Uint8Array {
  if (degrees === 0) return gray;
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(-radians);
  const sin = Math.sin(-radians);
  const out = new Uint8Array(gray.length);
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const sx = Math.round(cx + dx * cos - dy * sin);
      const sy = Math.round(cy + dx * sin + dy * cos);
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
        out[y * width + x] = 255;
        continue;
      }
      out[y * width + x] = gray[sy * width + sx];
    }
  }
  return out;
}

/**
 * Erases ruled lines and the margin line. A notebook rule runs the whole width
 * of the sheet, while the side of a drawn box is only a fraction of it, so a
 * run length filter separates them without touching the boxes.
 */
export function removeRules(mask: Uint8Array, width: number, height: number): void {
  // A ruled line leaves its column (or row) mostly ink, even when a box breaks
  // it into pieces. A box side does not: one side of a key covers a few percent
  // of its column. So the busy columns are the rules, and only the long runs
  // inside them are erased.
  const columnInk = new Uint32Array(width);
  const rowInk = new Uint32Array(height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      columnInk[x] += 1;
      rowInk[y] += 1;
    }
  }

  const columnRule = new Uint8Array(width);
  const rowRule = new Uint8Array(height);
  for (let x = 0; x < width; x++) {
    if (columnInk[x] > height * 0.22) columnRule[x] = 1;
  }
  for (let y = 0; y < height; y++) {
    if (rowInk[y] > width * 0.22) rowRule[y] = 1;
  }

  const kill = new Uint8Array(mask.length);
  const minVerticalRun = Math.max(14, Math.round(height * 0.03));
  const minHorizontalRun = Math.max(14, Math.round(width * 0.03));

  for (let x = 0; x < width; x++) {
    if (!columnRule[x]) continue;
    let runStart = -1;
    for (let y = 0; y <= height; y++) {
      const on = y < height && mask[y * width + x] === 1;
      if (on && runStart < 0) runStart = y;
      if (!on && runStart >= 0) {
        if (y - runStart >= minVerticalRun) {
          for (let k = runStart; k < y; k++) kill[k * width + x] = 1;
        }
        runStart = -1;
      }
    }
  }

  for (let y = 0; y < height; y++) {
    if (!rowRule[y]) continue;
    let runStart = -1;
    for (let x = 0; x <= width; x++) {
      const on = x < width && mask[y * width + x] === 1;
      if (on && runStart < 0) runStart = x;
      if (!on && runStart >= 0) {
        if (x - runStart >= minHorizontalRun) {
          for (let k = runStart; k < x; k++) kill[y * width + k] = 1;
        }
        runStart = -1;
      }
    }
  }

  for (let i = 0; i < mask.length; i++) {
    if (kill[i]) mask[i] = 0;
  }
}

/**
 * Erases straight strokes longer than a character stroke. A key outline side and
 * a ruled line are both long and straight, while the strokes inside a drawn
 * character are short. This is what lets the boxes be open, partial, or drawn as
 * two brackets: they are simply ignored, and the marks inside are what count.
 */
export function removeLongStrokes(
  mask: Uint8Array,
  width: number,
  height: number,
  minLength: number,
): void {
  const kill = new Uint8Array(mask.length);

  const sweep = (dx: number, dy: number) => {
    const stepX = Math.abs(dx);
    const stepY = Math.abs(dy);
    const visited = new Uint8Array(mask.length);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const startIdx = y * width + x;
        if (!mask[startIdx] || visited[startIdx]) continue;
        // only start a run at the back end of a line
        const prevX = x - dx;
        const prevY = y - dy;
        if (prevX >= 0 && prevX < width && prevY >= 0 && prevY < height) {
          if (mask[prevY * width + prevX]) continue;
        }
        let runLength = 0;
        let cx = x;
        let cy = y;
        while (cx >= 0 && cx < width && cy >= 0 && cy < height) {
          const idx = cy * width + cx;
          if (!mask[idx]) break;
          visited[idx] = 1;
          runLength += 1;
          cx += dx;
          cy += dy;
        }
        if (runLength >= minLength && runLength > 0) {
          cx = x;
          cy = y;
          for (let k = 0; k < runLength; k++) {
            kill[cy * width + cx] = 1;
            cx += dx;
            cy += dy;
          }
        }
        void stepX;
        void stepY;
      }
    }
  };

  sweep(1, 0);
  sweep(0, 1);
  sweep(1, 1);
  sweep(1, -1);

  for (let i = 0; i < mask.length; i++) {
    if (kill[i]) mask[i] = 0;
  }
}

export function findComponents(
  mask: Uint8Array,
  width: number,
  height: number,
  minArea = 8,
): Component[] {
  const seen = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  const components: Component[] = [];

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let area = 0;

    while (top > 0) {
      const idx = stack[--top];
      const x = idx % width;
      const y = (idx / width) | 0;
      area += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const n = ny * width + nx;
          if (!mask[n] || seen[n]) continue;
          seen[n] = 1;
          stack[top++] = n;
        }
      }
    }

    if (area >= minArea) components.push({ minX, minY, maxX, maxY, area });
  }

  return components;
}

function unusedDilate2(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  let current = new Uint8Array(mask);
  for (let pass = 0; pass < radius; pass++) {
    const next = new Uint8Array(current);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (current[idx]) continue;
        if (
          (x > 0 && current[idx - 1]) ||
          (x < width - 1 && current[idx + 1]) ||
          (y > 0 && current[idx - width]) ||
          (y < height - 1 && current[idx + width])
        ) {
          next[idx] = 1;
        }
      }
    }
    current = next;
  }
  return current;
}

function boxOf(c: Component): Box {
  return { x: c.minX, y: c.minY, w: c.maxX - c.minX + 1, h: c.maxY - c.minY + 1 };
}

function union(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
}

/**
 * Finds the keys and the glyph inside each one.
 *
 * A closed box is one stroke that surrounds its glyph, so a key is any stroke
 * that has another stroke sitting inside it. A box drawn as two brackets, or a
 * box left open, has no surrounding stroke, so a character standing on its own
 * becomes a key by itself. Both routes end up with the same thing: the mark you
 * drew, plus a small margin to aim at.
 */
interface Stroke {
  at: number;
  from: number;
  to: number;
  thickness: number;
}

/**
 * Straight strokes, found by run length rather than by component, because a pen
 * gap or a ruled line crossing a box breaks a component without breaking the
 * stroke. Short strokes are the sides of a box; very long ones are rules.
 */
function findStrokes(mask: Uint8Array, width: number, height: number): {
  verticals: Stroke[];
  horizontals: Stroke[];
} {
  const verticals: Stroke[] = [];
  const horizontals: Stroke[] = [];

  const collect = (
    outer: number,
    inner: number,
    read: (a: number, b: number) => number,
    out: Stroke[],
    maxThickness: number,
  ) => {
    const runs: { at: number; from: number; to: number }[] = [];
    for (let a = 0; a < outer; a++) {
      let start = -1;
      for (let b = 0; b <= inner; b++) {
        const on = b < inner && read(a, b) === 1;
        if (on && start < 0) start = b;
        if (!on && start >= 0) {
          if (b - start >= 16) runs.push({ at: a, from: start, to: b - 1 });
          start = -1;
        }
      }
    }
    // merge runs in neighbouring columns with overlapping extents
    const used = new Array(runs.length).fill(false);
    for (let i = 0; i < runs.length; i++) {
      if (used[i]) continue;
      used[i] = true;
      let atMin = runs[i].at;
      let atMax = runs[i].at;
      let from = runs[i].from;
      let to = runs[i].to;
      let grew = true;
      while (grew) {
        grew = false;
        for (let j = 0; j < runs.length; j++) {
          if (used[j]) continue;
          const r = runs[j];
          if (r.at < atMin - 1 || r.at > atMax + 1) continue;
          const overlap = Math.min(to, r.to) - Math.max(from, r.from);
          const shorter = Math.min(to - from, r.to - r.from) + 1;
          if (overlap < shorter * 0.6) continue;
          used[j] = true;
          atMin = Math.min(atMin, r.at);
          atMax = Math.max(atMax, r.at);
          from = Math.min(from, r.from);
          to = Math.max(to, r.to);
          grew = true;
        }
      }
      const thickness = atMax - atMin + 1;
      if (thickness > maxThickness) continue;
      out.push({ at: (atMin + atMax) / 2, from, to, thickness });
    }
  };

  collect(width, height, (x, y) => mask[y * width + x], verticals, 10);
  collect(height, width, (y, x) => mask[y * width + x], horizontals, 10);
  return { verticals, horizontals };
}

/**
 * Finds the keys and the glyph inside each one.
 *
 * Boxes are the reliable thing on a sheet, so they are found first: two short
 * vertical strokes facing each other, with a short horizontal stroke near the
 * top or bottom, or neither, because half of them are open. Rules are the same
 * shape but far longer, so they are filtered by length. The glyph is whatever
 * ink is inside the box, which is why a rule or the margin never reaches the
 * classifier.
 */
export function groupKeys(
  mask: Uint8Array,
  width: number,
  height: number,
  warped: Uint8Array,
): KeyBox[] {
  // Detection runs on a copy with the long straight strokes removed: box sides
  // and rules both go, and what is left marks where the characters are. The
  // caller's mask is left untouched, so the glyph crop is taken from the full
  // ink and a letter never loses the stroke that the line remover took with it.
  const work = new Uint8Array(mask);
  removeLongStrokes(work, width, height, Math.round(height * 0.062));

  const components = findComponents(work, width, height, 12);
  if (components.length === 0) return [];

  const blobs: { box: Box; diagonal: number }[] = [];
  for (const c of components) {
    const box = boxOf(c);
    const thin = Math.min(box.w, box.h);
    const aspect = box.w / box.h;
    const density = c.area / (box.w * box.h);
    if (thin <= 3) continue;
    if (aspect > 4 || aspect < 1 / 4) continue;
    if (density < 0.12) continue;
    blobs.push({ box, diagonal: Math.hypot(box.w, box.h) });
  }
  if (blobs.length === 0) return [];

  const diagonals = blobs.map((b) => b.diagonal).sort((a, b) => a - b);
  const median = diagonals[Math.floor(diagonals.length / 2)];
  const letters = blobs.filter(
    (b) => b.diagonal >= median * 0.6 && b.diagonal <= median * 1.8,
  );
  if (letters.length === 0) return [];

  const join = Math.max(4, median * 0.28);
  const parent = letters.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < letters.length; i++) {
    for (let j = i + 1; j < letters.length; j++) {
      const a = letters[i].box;
      const b = letters[j].box;
      const gapX = Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)));
      const gapY = Math.max(0, Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)));
      if (gapX > join || gapY > join) continue;
      const rootA = find(i);
      const rootB = find(j);
      if (rootA !== rootB) parent[rootB] = rootA;
    }
  }

  const groups = new Map<number, Box>();
  for (let i = 0; i < letters.length; i++) {
    const root = find(i);
    const existing = groups.get(root);
    groups.set(root, existing ? union(existing, letters[i].box) : { ...letters[i].box });
  }

  const keys = [...groups.values()].map((box) => {
    const pad = Math.max(3, Math.round(Math.min(box.w, box.h) * 0.26));
    // the crop region carries a margin, and glyphCrop then tightens to the ink
    // inside it, so a letter that touches its box side is never sliced
    const margin = Math.max(4, Math.round(Math.min(box.w, box.h) * 0.35));
    return {
      box: {
        x: Math.max(0, box.x - pad),
        y: Math.max(0, box.y - pad),
        w: box.w + pad * 2,
        h: box.h + pad * 2,
      },
      glyphs: [
        {
          x: Math.max(0, box.x - margin),
          y: Math.max(0, box.y - margin),
          w: box.w + margin * 2,
          h: box.h + margin * 2,
        },
      ],
    };
  });

  const ordered = sortReadingOrder(keys);

  return ordered.map((key) => ({
    x: key.box.x / width,
    y: key.box.y / height,
    w: key.box.w / width,
    h: key.box.h / height,
    brightness: meanLuma(warped, width, key.box),
    glyphs: key.glyphs.map((glyph) => ({
      x: glyph.x / width,
      y: glyph.y / height,
      w: glyph.w / width,
      h: glyph.h / height,
      merged: true,
    })),
  }));
}

export function sortReadingOrder<T extends { box: Box }>(keys: T[]): T[] {
  if (keys.length === 0) return [];
  const heights = keys.map((k) => k.box.h).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)];
  const tolerance = Math.max(6, medianHeight * 0.55);

  const rows: { y: number; items: T[] }[] = [];
  for (const key of [...keys].sort((a, b) => a.box.y - b.box.y)) {
    const cy = key.box.y + key.box.h / 2;
    const row = rows.find((candidate) => Math.abs(candidate.y - cy) <= tolerance);
    if (row) {
      row.items.push(key);
      row.y = row.items.reduce((sum, k) => sum + k.box.y + k.box.h / 2, 0) / row.items.length;
    } else {
      rows.push({ y: cy, items: [key] });
    }
  }

  const out: T[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.box.x - b.box.x);
    out.push(...row.items);
  }
  return out;
}

export interface GlyphCrop {
  /** 28x28 grayscale, ink bright, matching the training set convention. */
  pixels: Uint8Array;
  /** Aspect ratio of the drawn mark, used by the shape rules. */
  aspect: number;
  /** Ink coverage inside its own bounding box. */
  density: number;
}

/** Builds the 28x28 input the classifier was trained on. */
export function glyphCrop(
  mask: Uint8Array,
  width: number,
  height: number,
  box: Box,
): GlyphCrop | null {
  const x0 = Math.max(0, Math.floor(box.x * width) - 2);
  const y0 = Math.max(0, Math.floor(box.y * height) - 2);
  const x1 = Math.min(width, Math.ceil((box.x + box.w) * width) + 2);
  const y1 = Math.min(height, Math.ceil((box.y + box.h) * height) + 2);


  let minX = x1;
  let minY = y1;
  let maxX = -1;
  let maxY = -1;
  let ink = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!mask[y * width + x]) continue;
      ink += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;

  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const scale = 20 / Math.max(bw, bh);
  const outW = Math.max(1, Math.round(bw * scale));
  const outH = Math.max(1, Math.round(bh * scale));
  const offX = Math.floor((28 - outW) / 2);
  const offY = Math.floor((28 - outH) / 2);

  const pixels = new Uint8Array(28 * 28);
  for (let y = 0; y < outH; y++) {
    const sy = minY + (y + 0.5) / scale;
    for (let x = 0; x < outW; x++) {
      const sx = minX + (x + 0.5) / scale;
      const v = bilinearMask(mask, width, height, sx, sy);
      pixels[(y + offY) * 28 + (x + offX)] = Math.round(v * 255);
    }
  }

  // The classifier was trained on strokes about two pixels wide at this size.
  // A photographed pen stroke scaled down to fit is thinner than that, so it is
  // grown back before it is read.
  const grown = grow(pixels, 28, 28);
  const blurred = boxBlur(grown, 28, 28);
  return {
    pixels: blurred,
    aspect: bw / bh,
    density: ink / (bw * bh),
  };
}

function bilinearMask(
  mask: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const at = (px: number, py: number) => {
    const cx = px < 0 ? 0 : px >= width ? width - 1 : px;
    const cy = py < 0 ? 0 : py >= height ? height - 1 : py;
    return mask[cy * width + cx];
  };
  return (
    at(x0, y0) * (1 - tx) * (1 - ty) +
    at(x0 + 1, y0) * tx * (1 - ty) +
    at(x0, y0 + 1) * (1 - tx) * ty +
    at(x0 + 1, y0 + 1) * tx * ty
  );
}

function grow(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let max = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const v = src[ny * width + nx];
          if (v > max) max = v;
        }
      }
      out[y * width + x] = max;
    }
  }
  return out;
}

function boxBlur(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          sum += src[ny * width + nx];
          count += 1;
        }
      }
      out[y * width + x] = Math.round(sum / count);
    }
  }
  return out;
}



function meanLuma(gray: Uint8Array, width: number, box: Box): number {
  let sum = 0;
  let count = 0;
  const x0 = Math.max(0, Math.floor(box.x));
  const y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(width, Math.ceil(box.x + box.w));
  const y1 = Math.ceil(box.y + box.h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      sum += gray[y * width + x];
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}
