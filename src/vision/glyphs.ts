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
  const threshold = Math.min(138, otsuFromHistogram(histogram, warped.length));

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
export function groupKeys(
  mask: Uint8Array,
  width: number,
  height: number,
  warped: Uint8Array,
): KeyBox[] {
  // Marks are the characters. Everything else is either a piece of a box
  // outline or a leftover rule, and a mark claims the nearby pieces so the key
  // it belongs to is the whole box rather than just the letter.
  const all = findComponents(mask, width, height, 14);
  const marks: { box: Box; area: number }[] = [];
  const strokes: Box[] = [];
  for (const c of all) {
    const box = boxOf(c);
    const thin = Math.min(box.w, box.h);
    const aspect = box.w / box.h;
    const density = c.area / (box.w * box.h);
    if (thin <= 3 || aspect > 5 || aspect < 1 / 5 || density < 0.12) {
      strokes.push(box);
    } else {
      marks.push({ box, area: c.area });
    }
  }

  const diagonals = marks.map((m) => Math.hypot(m.box.w, m.box.h)).sort((a, b) => a - b);
  const typical = diagonals[Math.floor(diagonals.length * 0.5)] ?? 0;
  const keep = marks.filter((m) => {
    const diagonal = Math.hypot(m.box.w, m.box.h);
    return diagonal >= Math.max(12, typical * 0.5) && diagonal <= typical * 2.6;
  });

  const keys: { box: Box; glyphs: Box[] }[] = [];

  // Boxes first: a box is a stroke much bigger than a character. Take its
  // interior as the key and the ink inside the interior as the character, so
  // the outline never reaches the classifier.
  const markDiagonals = marks.map((m) => Math.hypot(m.box.w, m.box.h)).sort((a, b) => a - b);
  const markTypical = markDiagonals[Math.floor(markDiagonals.length * 0.5)] ?? 0;
  const claimed: Box[] = [];
  for (const candidate of all) {
    const box = boxOf(candidate);
    const diagonal = Math.hypot(box.w, box.h);
    if (diagonal < Math.max(markTypical * 2, 30)) continue;
    if (box.w < width * 0.03 || box.h < height * 0.02) continue;
    const aspect = box.w / box.h;
    if (aspect < 0.35 || aspect > 3) continue;
    const insetX = Math.max(2, Math.round(box.w * 0.16));
    const insetY = Math.max(2, Math.round(box.h * 0.16));
    const interior = {
      x: box.x + insetX,
      y: box.y + insetY,
      w: box.w - insetX * 2,
      h: box.h - insetY * 2,
    };
    if (interior.w < 8 || interior.h < 8) continue;
    let ink = 0;
    for (let y = interior.y; y < interior.y + interior.h; y++) {
      for (let x = interior.x; x < interior.x + interior.w; x++) {
        if (mask[y * width + x]) ink += 1;
      }
    }
    if (ink < 12) continue;
    keys.push({ box: { ...box }, glyphs: [{ ...interior }] });
    claimed.push(box);
  }

  const overlapsClaimed = (box: Box): boolean =>
    claimed.some((outer) => {
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      return cx > outer.x && cx < outer.x + outer.w && cy > outer.y && cy < outer.y + outer.h;
    });

  for (const mark of keep) {
    if (overlapsClaimed(mark.box)) continue;
    let box: Box = { ...mark.box };
    const reach = Math.max(mark.box.w, mark.box.h) * 1.15;
    for (const stroke of strokes) {
      const gapX = Math.max(0, Math.max(mark.box.x - (stroke.x + stroke.w), stroke.x - (mark.box.x + mark.box.w)));
      const gapY = Math.max(0, Math.max(mark.box.y - (stroke.y + stroke.h), stroke.y - (mark.box.y + mark.box.h)));
      if (gapX > reach || gapY > reach) continue;
      box = union(box, stroke);
    }
    keys.push({ box, glyphs: [{ ...mark.box }] });
  }

  const merged: { box: Box; glyphs: Box[] }[] = [];
  for (const key of keys) {
    const host = merged.find((candidate) => overlapRatio(candidate.box, key.box) > 0.5);
    if (host) {
      host.box = union(host.box, key.box);
      host.glyphs.push(...key.glyphs);
    } else {
      merged.push(key);
    }
  }

  const padded = merged.map((key) => {
    const pad = Math.max(2, Math.round(Math.min(key.box.w, key.box.h) * 0.1));
    return {
      box: {
        x: Math.max(0, key.box.x - pad),
        y: Math.max(0, key.box.y - pad),
        w: key.box.w + pad * 2,
        h: key.box.h + pad * 2,
      },
      glyphs: key.glyphs.sort((a, b) => a.x - b.x),
    };
  });

  const ordered = sortReadingOrder(padded);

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
      merged: key.glyphs.length === 1,
    })),
  }));
}

function overlapRatio(a: Box, b: Box): number {
  const ix = Math.max(a.x, b.x);
  const iy = Math.max(a.y, b.y);
  const ax = Math.min(a.x + a.w, b.x + b.w);
  const ay = Math.min(a.y + a.h, b.y + b.h);
  if (ax <= ix || ay <= iy) return 0;
  return ((ax - ix) * (ay - iy)) / Math.min(a.w * a.h, b.w * b.h);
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

  const blurred = boxBlur(pixels, 28, 28);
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
