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
  // Printed rules and pencil lines are grey; pen ink is much darker. Keep a
  // loose mask, but only where it connects to something genuinely dark, so a
  // ruled line never becomes a box edge or a stroke.
  const weak = new Uint8Array(width * height);
  const strong = new Uint8Array(width * height);
  for (let i = 0; i < weak.length; i++) {
    const v = warped[i];
    weak[i] = v < 165 ? 1 : 0;
    strong[i] = v < 132 ? 1 : 0;
  }

  const components = findComponents(weak, width, height, 6);
  const mask = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const seen = new Uint8Array(width * height);

  for (const c of components) {
    let dark = 0;
    for (let y = c.minY; y <= c.maxY; y++) {
      for (let x = c.minX; x <= c.maxX; x++) {
        if (strong[y * width + x]) dark += 1;
      }
    }
    if (dark < 12) continue;
    // copy this component across
    let top = 0;
    stack[top++] = c.minY * width + c.minX;
    seen[stack[0]] = 1;
    let guard = 0;
    while (top > 0 && guard < 400000) {
      guard += 1;
      const idx = stack[--top];
      mask[idx] = 1;
      const x = idx % width;
      const y = (idx / width) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (!weak[n] || seen[n]) continue;
          seen[n] = 1;
          stack[top++] = n;
        }
      }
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
  const components = findComponents(mask, width, height, 14);
  if (components.length === 0) return [];

  const boxes = components.map(boxOf);
  const diags = boxes.map((b) => Math.hypot(b.w, b.h)).sort((a, b) => a - b);
  const median = diags[Math.floor(diags.length / 2)] ?? 0;

  const contains = (outer: Box, inner: Box): boolean =>
    inner.x > outer.x - 1 &&
    inner.y > outer.y - 1 &&
    inner.x + inner.w < outer.x + outer.w + 1 &&
    inner.y + inner.h < outer.y + outer.h + 1;

  const keys: { box: Box; glyphs: Box[] }[] = [];
  const used = new Array(components.length).fill(false);

  // strokes that surround other strokes are boxes
  for (let i = 0; i < components.length; i++) {
    const outer = boxes[i];
    const inside: number[] = [];
    for (let j = 0; j < components.length; j++) {
      if (i === j) continue;
      if (!contains(outer, boxes[j])) continue;
      const inner = boxes[j];
      const innerArea = inner.w * inner.h;
      if (innerArea > outer.w * outer.h * 0.7) continue;
      inside.push(j);
    }
    if (inside.length === 0) continue;

    const aspect = outer.w / outer.h;
    if (aspect < 0.3 || aspect > 3.2) continue;
    if (outer.w < width * 0.025 || outer.h < height * 0.015) continue;

    const glyphs = inside
      .map((index) => boxes[index])
      .filter((inner) => inner.w * inner.h < outer.w * outer.h * 0.7)
      .sort((a, b) => a.x - b.x);
    if (glyphs.length === 0) continue;

    keys.push({ box: { ...outer }, glyphs });
    used[i] = true;
    for (const index of inside) used[index] = true;
  }

  // a character with no box around it is still a key
  for (let i = 0; i < components.length; i++) {
    if (used[i]) continue;
    const box = boxes[i];
    const aspect = box.w / box.h;
    if (aspect < 0.3 || aspect > 3.3) continue;
    if (Math.hypot(box.w, box.h) < Math.max(12, median * 0.45)) continue;
    if (Math.hypot(box.w, box.h) > median * 2.4) continue;
    if (components[i].area / (box.w * box.h) < 0.1) continue;
    keys.push({ box, glyphs: [{ ...box }] });
    used[i] = true;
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
