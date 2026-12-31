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

const INK_BIAS = 16;

/** Local mean threshold, so a shadow across one corner does not swallow the ink. */
export function buildInkMask(
  warped: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const integral = buildIntegral(warped, width, height);
  const radius = Math.max(6, Math.round(width * 0.028));
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const mean = windowMean(integral, width, height, x, y, radius);
      const v = warped[idx];
      mask[idx] = v < mean - INK_BIAS || v < 70 ? 1 : 0;
    }
  }
  return mask;
}

/**
 * Erases ruled lines and the margin line. A notebook rule runs the whole width
 * of the sheet, while the side of a drawn box is only a fraction of it, so a
 * run length filter separates them without touching the boxes.
 */
export function removeRules(mask: Uint8Array, width: number, height: number): void {
  const minHorizontal = Math.round(width * 0.22);
  const minVertical = Math.round(height * 0.25);
  const kill = new Uint8Array(mask.length);

  for (let y = 0; y < height; y++) {
    let runStart = -1;
    for (let x = 0; x <= width; x++) {
      const on = x < width && mask[y * width + x] === 1;
      if (on && runStart < 0) runStart = x;
      if (!on && runStart >= 0) {
        if (x - runStart >= minHorizontal) {
          for (let k = runStart; k < x; k++) kill[y * width + k] = 1;
        }
        runStart = -1;
      }
    }
  }

  for (let x = 0; x < width; x++) {
    let runStart = -1;
    for (let y = 0; y <= height; y++) {
      const on = y < height && mask[y * width + x] === 1;
      if (on && runStart < 0) runStart = y;
      if (!on && runStart >= 0) {
        if (y - runStart >= minVertical) {
          for (let k = runStart; k < y; k++) kill[k * width + x] = 1;
        }
        runStart = -1;
      }
    }
  }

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

const isStructure = (c: Component, glyphSpan: number): boolean => {
  const w = c.maxX - c.minX + 1;
  const h = c.maxY - c.minY + 1;
  const diagonal = Math.hypot(w, h);
  const density = c.area / (w * h);
  const aspect = w / h;
  return (
    diagonal > glyphSpan * 1.45 &&
    density < 0.34 &&
    aspect > 0.12 &&
    aspect < 8
  );
};

function edgeDistance(a: Box, b: Box): number {
  const dx = Math.max(0, Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w)));
  const dy = Math.max(0, Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h)));
  return Math.hypot(dx, dy);
}

function toBox(c: Component): Box {
  return {
    x: c.minX,
    y: c.minY,
    w: c.maxX - c.minX + 1,
    h: c.maxY - c.minY + 1,
  };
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

function overlapRatio(a: Box, b: Box): number {
  const ix = Math.max(a.x, b.x);
  const iy = Math.max(a.y, b.y);
  const ax = Math.min(a.x + a.w, b.x + b.w);
  const ay = Math.min(a.y + a.h, b.y + b.h);
  if (ax <= ix || ay <= iy) return 0;
  const inter = (ax - ix) * (ay - iy);
  return inter / Math.min(a.w * a.h, b.w * b.h);
}

/**
 * Finds the keys and the glyphs inside them.
 *
 * Keys are not assumed to be closed. A closed box is one structure stroke that
 * surrounds its glyph, and a pair of brackets is two strokes flanking it, so
 * both are handled by the same rule: a glyph claims the structure strokes near
 * it, and the key is the union of that glyph and those strokes.
 */
export function groupKeys(
  mask: Uint8Array,
  width: number,
  height: number,
  warped: Uint8Array,
): KeyBox[] {
  const components = findComponents(mask, width, height);
  if (components.length === 0) return [];

  const diagonals = components
    .map((c) => Math.hypot(c.maxX - c.minX + 1, c.maxY - c.minY + 1))
    .sort((a, b) => a - b);
  const median = diagonals[Math.floor(diagonals.length / 2)];
  const glyphSpan = Math.max(8, Math.min(median, Math.min(width, height) * 0.12));

  const structures: Box[] = [];
  const glyphs: Box[] = [];
  for (const c of components) {
    const box = toBox(c);
    if (isStructure(c, glyphSpan)) structures.push(box);
    else glyphs.push(box);
  }

  const keys: { box: Box; glyphs: Glyph[] }[] = [];

  for (const glyph of glyphs) {
    const reach = Math.max(glyph.h * 0.9, glyphSpan * 0.7);
    let box: Box = { ...glyph };
    let claimed = 0;
    for (const structure of structures) {
      if (edgeDistance(glyph, structure) > reach) continue;
      // do not let one glyph pull in a structure that is far wider than the key
      if (structure.w > glyph.w * 4.5 || structure.h > glyph.h * 4.5) continue;
      box = union(box, structure);
      claimed += 1;
    }
    keys.push({ box, glyphs: [{ ...glyph, merged: claimed === 0 }] });
  }

  // merge glyphs that belong to the same key, for example the dot of an i
  const merged: { box: Box; glyphs: Glyph[] }[] = [];
  for (const key of keys) {
    const host = merged.find((candidate) => overlapRatio(candidate.box, key.box) > 0.45);
    if (host) {
      host.box = union(host.box, key.box);
      host.glyphs.push(...key.glyphs);
    } else {
      merged.push(key);
    }
  }

  // a box with nothing drawn in it is still a key
  for (const structure of structures) {
    const taken = merged.some((key) => overlapRatio(key.box, structure) > 0.45);
    if (taken) continue;
    const aspect = structure.w / structure.h;
    if (structure.w < glyphSpan * 0.9 || structure.h < glyphSpan * 0.9) continue;
    if (aspect < 0.35 || aspect > 3) continue;
    merged.push({ box: structure, glyphs: [] });
  }

  const sized = merged.filter(
    (key) =>
      key.box.w >= width * 0.02 &&
      key.box.h >= height * 0.012 &&
      key.box.w <= width * 0.9 &&
      key.box.h <= height * 0.9,
  );

  const sorted = sortReadingOrder(
    sized.map((key) => ({
      ...key,
      brightness: meanLuma(warped, width, key.box),
    })),
  );

  return sorted.map((key, index) => ({
    x: key.box.x / width,
    y: key.box.y / height,
    w: key.box.w / width,
    h: key.box.h / height,
    brightness: key.brightness,
    glyphs: key.glyphs
      .map((glyph) => ({
        x: glyph.x / width,
        y: glyph.y / height,
        w: glyph.w / width,
        h: glyph.h / height,
        merged: glyph.merged,
      }))
      .sort((a, b) => a.x - b.x),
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
