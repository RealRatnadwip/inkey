import { describe, expect, it } from 'vitest';
import { PaperTracker } from '../src/vision/paper';
import { buildInkMask, groupKeys, removeRules, sortReadingOrder } from '../src/vision/glyphs';
import { warpPaper } from '../src/vision/warp';
import { invertMat3, solveHomography, type Pt } from '../src/core/homography';
import { polygonArea } from '../src/core/geometry';

function frame(width: number, height: number, background: number): Uint8Array {
  const gray = new Uint8Array(width * height);
  gray.fill(background);
  return gray;
}

function fillQuad(
  gray: Uint8Array,
  width: number,
  height: number,
  quad: Pt[],
  value: number,
): void {
  const inside = (x: number, y: number): boolean => {
    let positive = false;
    let negative = false;
    for (let i = 0; i < quad.length; i++) {
      const a = quad[i];
      const b = quad[(i + 1) % quad.length];
      const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
      if (cross > 0) positive = true;
      else if (cross < 0) negative = true;
    }
    return !(positive && negative);
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (inside(x + 0.5, y + 0.5)) gray[y * width + x] = value;
    }
  }
}

describe('paper detection', () => {
  it('locks onto a bright sheet inside a dark frame', () => {
    const width = 160;
    const height = 120;
    const gray = frame(width, height, 55);
    const quad: Pt[] = [
      { x: 22, y: 14 },
      { x: 138, y: 22 },
      { x: 130, y: 104 },
      { x: 16, y: 96 },
    ];
    fillQuad(gray, width, height, quad, 215);

    const tracker = new PaperTracker();
    const lock = tracker.detect(gray, width, height, 0);
    expect(lock).not.toBeNull();

    const corners = lock!.corners.map((c) => ({ x: c.x * width, y: c.y * height }));
    for (let i = 0; i < 4; i++) {
      expect(Math.hypot(corners[i].x - quad[i].x, corners[i].y - quad[i].y)).toBeLessThan(4);
    }
    expect(polygonArea(corners)).toBeGreaterThan(8000);
  });

  it('ignores a small bright sticker', () => {
    const width = 160;
    const height = 120;
    const gray = frame(width, height, 60);
    fillQuad(
      gray,
      width,
      height,
      [
        { x: 10, y: 10 },
        { x: 40, y: 10 },
        { x: 40, y: 34 },
        { x: 10, y: 34 },
      ],
      210,
    );
    const tracker = new PaperTracker();
    expect(tracker.detect(gray, width, height, 0)).toBeNull();
  });

  it('holds the last lock briefly after the sheet disappears', () => {
    const width = 160;
    const height = 120;
    const gray = frame(width, height, 55);
    fillQuad(
      gray,
      width,
      height,
      [
        { x: 20, y: 12 },
        { x: 140, y: 18 },
        { x: 132, y: 106 },
        { x: 14, y: 98 },
      ],
      220,
    );
    const tracker = new PaperTracker();
    expect(tracker.detect(gray, width, height, 0)).not.toBeNull();

    const blank = frame(width, height, 60);
    expect(tracker.detect(blank, width, height, 200)).not.toBeNull();
    expect(tracker.detect(blank, width, height, 2000)).toBeNull();
  });

  it('accepts four manual taps', () => {
    const tracker = new PaperTracker();
    const lock = tracker.setManual(
      [
        { x: 0.1, y: 0.1 },
        { x: 0.9, y: 0.12 },
        { x: 0.88, y: 0.9 },
        { x: 0.12, y: 0.88 },
      ],
      0,
    );
    expect(lock).not.toBeNull();
    expect(lock!.manual).toBe(true);
  });
});


/**
 * A mark the size and weight of a real handwritten character on an A4 warp:
 * about 20 by 24 pixels with strokes three pixels wide. The detector keys off
 * the mark itself, so a one pixel scratch is not a stand-in for a letter.
 */
function drawMark(
  gray: Uint8Array,
  width: number,
  x: number,
  y: number,
  height = 22,
): void {
  for (let i = 0; i < height; i++) {
    const lean = Math.round((i / height) * 6);
    for (let t = 0; t < 3; t++) {
      gray[(y + i) * width + x + lean + t] = 40;
      gray[(y + i) * width + x + 12 - lean + t] = 40;
    }
  }
  for (let i = 0; i < 10; i++) {
    for (let t = 0; t < 3; t++) {
      gray[(y + height - 8 + t) * width + x + 2 + i] = 40;
    }
  }
}

function drawSheet(width: number, height: number, boxes: [number, number, number, number][]): Uint8Array {
  const gray = new Uint8Array(width * height);
  gray.fill(232);
  for (const [x, y, w, h] of boxes) {
    for (let i = 0; i < w; i++) {
      gray[y * width + x + i] = 40;
      gray[(y + h) * width + x + i] = 40;
    }
    for (let j = 0; j < h; j++) {
      gray[(y + j) * width + x] = 40;
      gray[(y + j) * width + x + w] = 40;
    }
    // a mark inside, standing in for a handwritten label
    drawMark(gray, width, x + 10, y + 9);
  }
  return gray;
}

describe('key box extraction', () => {
  const width = 384;
  const height = 543;

  function scan(warped: Uint8Array) {
    const mask = buildInkMask(warped, width, height);
    removeRules(mask, width, height);
    return groupKeys(mask, width, height, warped);
  }

  it('finds closed boxes and the glyph inside each', () => {
    const boxes: [number, number, number, number][] = [
      [20, 20, 40, 40],
      [80, 22, 40, 40],
      [140, 18, 40, 40],
    ];
    const warped = drawSheet(width, height, boxes);
    const keys = scan(warped);
    expect(keys.length).toBe(3);
    for (const key of keys) expect(key.glyphs.length).toBe(1);
    expect(keys[0].x).toBeLessThan(keys[1].x);
  });

  it('finds keys drawn as two separate brackets', () => {
    const warped = new Uint8Array(width * height);
    warped.fill(232);
    const draw = (x: number, y: number) => {
      for (let i = 0; i < 6; i++) warped[y * width + x + i] = 40;
      for (let i = 0; i < 40; i++) warped[(y + i) * width + x] = 40;
      for (let i = 0; i < 6; i++) warped[(y + 40) * width + x + i] = 40;
    };
    draw(20, 20);
    const drawRight = (x: number, y: number) => {
      for (let i = 0; i < 6; i++) warped[y * width + x + i] = 40;
      for (let i = 0; i < 40; i++) warped[(y + i) * width + x + 6] = 40;
      for (let i = 0; i < 6; i++) warped[(y + 40) * width + x + i] = 40;
    };
    drawRight(70, 20);
    // the letter between the brackets
    drawMark(warped, width, 32, 32);

    const keys = scan(warped);
    expect(keys.length).toBe(1);
    expect(keys[0].glyphs.length).toBe(1);
    // a key is the mark plus a margin for the fingertip, not the drawn brackets
    expect(keys[0].w * width).toBeGreaterThan(12);
    expect(keys[0].w * width).toBeLessThan(60);
  });

  it('ignores ruled lines', () => {
    const warped = new Uint8Array(width * height);
    warped.fill(232);
    for (let y = 30; y < height; y += 40) {
      for (let x = 0; x < width; x++) warped[y * width + x] = 120;
    }
    for (let x = 30; x < width; x += 60) {
      for (let y = 0; y < height; y++) warped[y * width + x] = 150;
    }
    // one box drawn across the rules
    for (let i = 0; i < 40; i++) {
      warped[100 * width + 100 + i] = 40;
      warped[140 * width + 100 + i] = 40;
      warped[(100 + i) * width + 100] = 40;
      warped[(100 + i) * width + 140] = 40;
    }
    drawMark(warped, width, 110, 108, 18);

    const keys = scan(warped);
    expect(keys.length).toBe(1);
    expect(keys[0].glyphs.length).toBe(1);
  });

  // The detector finds keys by the mark inside them, so a box drawn and left
  // empty is not a key at all. That is a change from the geometry-first
  // detector, and it is the behaviour the reader wants: no mark, nothing to read.
  it('does not make a key out of an empty box', () => {
    const warped = new Uint8Array(width * height);
    warped.fill(232);
    for (let i = 0; i < 50; i++) {
      warped[60 * width + 60 + i] = 40;
      warped[110 * width + 60 + i] = 40;
      warped[(60 + i) * width + 60] = 40;
      warped[(60 + i) * width + 110] = 40;
    }
    const keys = scan(warped);
    expect(keys.length).toBe(0);
  });

  it('sorts rows before columns', () => {
    const keys = [
      { box: { x: 200, y: 20, w: 40, h: 40 } },
      { box: { x: 20, y: 24, w: 40, h: 40 } },
      { box: { x: 20, y: 200, w: 40, h: 40 } },
    ];
    const sorted = sortReadingOrder(keys);
    expect(sorted[0].box.x).toBe(20);
    expect(sorted[1].box.x).toBe(200);
    expect(sorted[2].box.y).toBe(200);
  });
});

describe('warp', () => {
  it('rectifies a tilted quad into a flat sheet', () => {
    const width = 120;
    const height = 90;
    const gray = new Uint8Array(width * height);
    gray.fill(30);
    const quad: Pt[] = [
      { x: 0.2, y: 0.1 },
      { x: 0.8, y: 0.2 },
      { x: 0.75, y: 0.85 },
      { x: 0.25, y: 0.75 },
    ];
    fillQuad(gray, width, height, quad.map((p) => ({ x: p.x * width, y: p.y * height })), 210);

    const frameToPaper = solveHomography(quad, [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ])!;
    const paperToFrame = invertMat3(frameToPaper)!;

    const outW = 60;
    const outH = 84;
    const out = new Uint8Array(outW * outH);
    warpPaper(gray, width, height, paperToFrame, outW, outH, out);

    // a dark dot at the middle of the sheet must land in the middle of the output
    const cx = Math.round(((quad[0].x + quad[2].x) / 2) * width);
    const cy = Math.round(((quad[0].y + quad[2].y) / 2) * height);
    for (let y = -3; y <= 3; y++) {
      for (let x = -3; x <= 3; x++) {
        gray[(cy + y) * width + cx + x] = 20;
      }
    }
    warpPaper(gray, width, height, paperToFrame, outW, outH, out);

    const mid = Math.floor(outH / 2) * outW + Math.floor(outW / 2);
    expect(out[mid]).toBeLessThan(80);
    expect(out[2 * outW + 2]).toBeGreaterThan(150);
  });
});
