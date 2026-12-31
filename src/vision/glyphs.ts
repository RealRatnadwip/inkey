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

/**
 * The sheet's ink, thresholded against the sheet's own paper.
 *
 * A fixed intensity is only right for one photo. The same page photographed
 * sharper, or in a different light, moves every rule across that constant: a
 * sharper warp turns faint rules into ink, and the boxes they cross fuse with
 * the letters into one blob. Measuring the paper first and taking a fraction of
 * it keeps the same marks on every photo, at every warp size.
 */
export function buildInkMask(
  warped: Uint8Array,
  width: number,
  height: number,
  inkRatio = INK_RATIO,
): Uint8Array {
  const paper = paperLevelOf(warped);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < warped.length; i++) histogram[warped[i]] += 1;
  const otsu = otsuFromHistogram(histogram, warped.length);
  // the paper-relative threshold, but never so loose that the Otsu split is
  // ignored on a sheet with heavy shadow
  const threshold = Math.min(Math.round(paper * inkRatio), otsu);

  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    mask[i] = warped[i] <= threshold ? 1 : 0;
  }
  return mask;
}

/** How dark, as a fraction of the paper's own level, a pixel must be to be ink. */
export const INK_RATIO = 0.6;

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
  const minVerticalRun = Math.max(sheetScale(height).medium, Math.round(height * 0.03));
  const minHorizontalRun = Math.max(sheetScale(height).medium, Math.round(width * 0.03));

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

  // Every threshold here is a fraction of the sheet, so the same sheet reads the
  // same at 384 pixels wide or at 768.
  const floors = sheetScale(height);
  const minArea = Math.max(floors.medium, Math.round(width * height * 6e-5));
  const minThickness = floors.small;
  const components = findComponents(work, width, height, minArea);
  if (components.length === 0) return [];

  const blobs: { box: Box; diagonal: number }[] = [];
  for (const c of components) {
    const box = boxOf(c);
    const thin = Math.min(box.w, box.h);
    const aspect = box.w / box.h;
    const density = c.area / (box.w * box.h);
    if (thin <= minThickness) continue;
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

  const join = Math.max(floors.small, median * 0.28);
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
    const pad = Math.max(floors.small, Math.round(Math.min(box.w, box.h) * 0.26));
    // the crop region carries a margin, and glyphCrop then tightens to the ink
    // inside it, so a letter that touches its box side is never sliced
    const margin = Math.max(floors.medium, Math.round(Math.min(box.w, box.h) * 0.35));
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
  const tolerance = Math.max(sheetScale(medianHeight).tiny, medianHeight * 0.55);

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

/** The paper's own brightness, so a dim photo still separates ink from paper. */
/**
 * Pixel floors that follow the sheet. A warp twice as wide has strokes, gaps and
 * glyphs twice as big, so any fixed pixel minimum that was tuned at 384 quietly
 * deletes real ink at 768. Everything that needs a minimum takes it from here.
 */
export function sheetScale(height: number): {
  tiny: number;
  small: number;
  medium: number;
} {
  return {
    tiny: Math.max(1, Math.round(height * 0.002)),
    small: Math.max(2, Math.round(height * 0.006)),
    medium: Math.max(3, Math.round(height * 0.011)),
  };
}

export function paperLevelOf(gray: Uint8Array): number {
  const histogram = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) histogram[gray[i]] += 1;
  const target = gray.length * 0.85;
  let seen = 0;
  for (let value = 0; value < 256; value++) {
    seen += histogram[value];
    if (seen >= target) return value;
  }
  return 235;
}

export interface CropTuning {
  /** How far below the paper level a pixel counts as ink. */
  darkOffset: number;
  /** A horizontal run this far across the crop is a line, not a letter. */
  lineFactor: number;
  /** Take the paper level from this crop rather than from the whole sheet. */
  localPaper: boolean;
  /** A vertical run this far down the crop is a line, not a letter. 0 keeps all. */
  verticalFactor: number;
  /** Ignore ink that runs into the edge of the crop, which is the drawn frame. */
  dropEdgeInk: boolean;
  /** Keep only the ink inside the drawn box's own interior. */
  frameInterior: boolean;
  /** Erase vertical lines that carry on past the box, which are the sheet's rules. */
  killThroughLines: boolean;
  /** 0 leaves the crop alone, 1 thickens the strokes, 2 thickens and blurs. */
  smoothing: number;
  /** Centre the mark by its ink, the way the training set was centred. */
  centerOfMass: boolean;
}

export const CROP_TUNING: CropTuning = {
  darkOffset: 44,
  lineFactor: 0.92,
  localPaper: true,
  verticalFactor: 0,
  dropEdgeInk: false,
  frameInterior: true,
  killThroughLines: true,
  smoothing: 2,
  centerOfMass: false,
};

/** The paper enclosed by the drawn box, found by flooding the crop from its edge. */
function interiorOf(
  mask: Uint8Array,
  width: number,
  height: number,
): { x0: number; y0: number; x1: number; y1: number } | null {
  const outside = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let top = 0;
  const push = (idx: number) => {
    if (outside[idx] || mask[idx]) return;
    outside[idx] = 1;
    stack[top++] = idx;
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (top > 0) {
    const idx = stack[--top];
    const x = idx % width;
    const y = (idx / width) | 0;
    if (x > 0) push(idx - 1);
    if (x < width - 1) push(idx + 1);
    if (y > 0) push(idx - width);
    if (y < height - 1) push(idx + width);
  }

  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (mask[idx] || outside[idx]) continue;
      count += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (count < Math.max(sheetScale(height).medium, Math.round(width * height * 0.02)) || x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1 };
}

export interface InkRegion {
  x0: number;
  y0: number;
  width: number;
  height: number;
  mask: Uint8Array;
  minX: number;
  minY: number;
  inkWidth: number;
  inkHeight: number;
  ink: number;
}

/**
 * The ink inside one key, cleaned locally.
 *
 * Everything here happens inside the key's own crop, so a ruled line is never
 * touched anywhere else on the sheet and the boxes keep their shape. Inside the
 * crop only long horizontal runs go: a drawn box side and a rule are
 * horizontal, while a letter's strokes are not. Verticals stay, because the
 * long down stroke of a letter is often the longest thing in its own box.
 */
export function inkRegionOf(
  warped: Uint8Array,
  width: number,
  height: number,
  box: Box,
  paper: number,
  tuning: CropTuning = CROP_TUNING,
): InkRegion | null {
  const edge = sheetScale(height).tiny;
  const x0 = Math.max(0, Math.floor(box.x * width) - edge);
  const y0 = Math.max(0, Math.floor(box.y * height) - edge);
  const x1 = Math.min(width, Math.ceil((box.x + box.w) * width) + edge);
  const y1 = Math.min(height, Math.ceil((box.y + box.h) * height) + edge);
  const cw = x1 - x0;
  const ch = y1 - y0;
  if (cw <= 0 || ch <= 0) return null;

  // A phone photo of a sheet is never evenly lit, so the paper level inside
  // this one crop beats the level of the whole sheet. The crop is small and the
  // letter fills little of it, so its bright end is paper.
  let paperLevel = paper;
  if (tuning.localPaper) {
    const histogram = new Uint32Array(256);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) histogram[warped[(y0 + y) * width + (x0 + x)]] += 1;
    }
    const target = cw * ch * 0.9;
    let seen = 0;
    for (let value = 0; value < 256; value++) {
      seen += histogram[value];
      if (seen >= target) {
        paperLevel = value;
        break;
      }
    }
  }

  const threshold = paperLevel - tuning.darkOffset;
  const mask = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      mask[y * cw + x] = warped[(y0 + y) * width + (x0 + x)] <= threshold ? 1 : 0;
    }
  }

  // Only runs longer than any letter is wide are erased. The crop is the letter
  // plus a small margin, so a run that crosses the whole crop cannot be part of
  // the letter: it is a drawn box side or a ruled line.
  const killHorizontal = Math.max(sheetScale(ch).small, Math.round(cw * tuning.lineFactor));
  for (let y = 0; y < ch; y++) {
    let start = -1;
    for (let x = 0; x <= cw; x++) {
      const on = x < cw && mask[y * cw + x] === 1;
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        if (x - start >= killHorizontal) {
          for (let k = start; k < x; k++) mask[y * cw + k] = 0;
        }
        start = -1;
      }
    }
  }

  if (tuning.verticalFactor > 0) {
    const killVertical = Math.max(sheetScale(ch).small, Math.round(ch * tuning.verticalFactor));
    for (let x = 0; x < cw; x++) {
      let start = -1;
      for (let y = 0; y <= ch; y++) {
        const on = y < ch && mask[y * cw + x] === 1;
        if (on && start < 0) start = y;
        if (!on && start >= 0) {
          if (y - start >= killVertical) {
            for (let k = start; k < y; k++) mask[k * cw + x] = 0;
          }
          start = -1;
        }
      }
    }
  }

  if (tuning.frameInterior || tuning.killThroughLines) {
    const interior = interiorOf(mask, cw, ch);
    if (interior) {
      // No margin: the frame sits just outside the paper it encloses, so the
      // interior itself is already the drawing area and the frame falls away.
      const ex0 = interior.x0;
      const ey0 = interior.y0;
      const ex1 = interior.x1;
      const ey1 = interior.y1;
      if (tuning.frameInterior) {
        for (let y = 0; y < ch; y++) {
          for (let x = 0; x < cw; x++) {
            if (x < ex0 || x > ex1 || y < ey0 || y > ey1) mask[y * cw + x] = 0;
          }
        }
      }
      if (tuning.killThroughLines) {
        const span = interior.y1 - interior.y0 + 1;
        for (let x = ex0; x <= ex1; x++) {
          let columnInk = 0;
          for (let y = interior.y0; y <= interior.y1; y++) columnInk += mask[y * cw + x];
          if (columnInk < span * 0.7) continue;
          // a rule keeps going above and below the box; a letter does not
          let carriesOn = false;
          for (const y of [interior.y0 - 2, interior.y1 + 2]) {
            if (y < 0 || y >= ch) continue;
            if (mask[y * cw + x]) carriesOn = true;
          }
          if (!carriesOn) continue;
          for (let y = interior.y0; y <= interior.y1; y++) mask[y * cw + x] = 0;
        }
      }
    }
  }

  if (tuning.dropEdgeInk) {
    const seen = new Uint8Array(cw * ch);
    const stack = new Int32Array(cw * ch);
    for (let start = 0; start < cw * ch; start++) {
      if (!mask[start] || seen[start]) continue;
      let top = 0;
      stack[top++] = start;
      seen[start] = 1;
      const cells: number[] = [];
      let touches = false;
      while (top > 0) {
        const idx = stack[--top];
        cells.push(idx);
        const x = idx % cw;
        const y = (idx / cw) | 0;
        if (x === 0 || y === 0 || x === cw - 1 || y === ch - 1) touches = true;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= ch) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= cw) continue;
            const n = ny * cw + nx;
            if (!mask[n] || seen[n]) continue;
            seen[n] = 1;
            stack[top++] = n;
          }
        }
      }
      if (touches) for (const idx of cells) mask[idx] = 0;
    }
  }

  let minX = cw;
  let minY = ch;
  let maxX = -1;
  let maxY = -1;
  let ink = 0;
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (!mask[y * cw + x]) continue;
      ink += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;

  return {
    x0,
    y0,
    width: cw,
    height: ch,
    mask,
    minX,
    minY,
    inkWidth: maxX - minX + 1,
    inkHeight: maxY - minY + 1,
    ink,
  };
}

/** Builds the 28x28 input the classifier was trained on, from the cleaned crop. */
export function glyphCropFromGray(
  warped: Uint8Array,
  width: number,
  height: number,
  box: Box,
  paper: number,
  tuning: CropTuning = CROP_TUNING,
): GlyphCrop | null {
  const region = inkRegionOf(warped, width, height, box, paper, tuning);
  if (!region) return null;

  const bw = region.inkWidth;
  const bh = region.inkHeight;
  const scale = 20 / Math.max(bw, bh);
  const outW = Math.max(1, Math.round(bw * scale));
  const outH = Math.max(1, Math.round(bh * scale));
  const offX = Math.floor((28 - outW) / 2);
  const offY = Math.floor((28 - outH) / 2);

  const pixels = new Uint8Array(28 * 28);
  for (let y = 0; y < outH; y++) {
    const sy = region.minY + (y + 0.5) / scale;
    for (let x = 0; x < outW; x++) {
      const sx = region.minX + (x + 0.5) / scale;
      const v = bilinearMask(region.mask, region.width, region.height, sx, sy);
      pixels[(y + offY) * 28 + (x + offX)] = Math.round(v * 255);
    }
  }

  // The classifier was trained on strokes about two pixels wide at this size,
  // so a photographed pen stroke may need growing back. Blurring and growing
  // both fuse the thin gaps inside a letter, which turns B, D and R into blobs,
  // so both are optional and measured.
  let finished = pixels;
  if (tuning.centerOfMass) finished = recenter(finished, 28, 28);
  if (tuning.smoothing >= 1) finished = grow(finished, 28, 28);
  if (tuning.smoothing >= 2) finished = boxBlur(finished, 28, 28);
  return {
    pixels: finished,
    aspect: bw / bh,
    density: region.ink / (bw * bh),
  };
}

/** Builds the 28x28 input the classifier was trained on. */
export function glyphCrop(
  mask: Uint8Array,
  width: number,
  height: number,
  box: Box,
): GlyphCrop | null {
  const edge = sheetScale(height).tiny;
  const x0 = Math.max(0, Math.floor(box.x * width) - edge);
  const y0 = Math.max(0, Math.floor(box.y * height) - edge);
  const x1 = Math.min(width, Math.ceil((box.x + box.w) * width) + edge);
  const y1 = Math.min(height, Math.ceil((box.y + box.h) * height) + edge);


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

  const grown = grow(pixels, 28, 28);
  const blurred = boxBlur(grown, 28, 28);
  return {
    pixels: blurred,
    aspect: bw / bh,
    density: ink / (bw * bh),
  };
}

/** Moves the ink so its centre of mass sits in the middle of the frame. */
function recenter(src: Uint8Array, width: number, height: number): Uint8Array {
  let sum = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = src[y * width + x];
      if (!v) continue;
      sum += v;
      sumX += v * x;
      sumY += v * y;
    }
  }
  if (sum === 0) return src;
  const shiftX = Math.round(width / 2 - sumX / sum);
  const shiftY = Math.round(height / 2 - sumY / sum);
  if (shiftX === 0 && shiftY === 0) return src;
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = x + shiftX;
      const ny = y + shiftY;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      out[ny * width + nx] = src[y * width + x];
    }
  }
  return out;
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
