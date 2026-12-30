import { describe, expect, it } from 'vitest';
import { PaperTracker } from '../src/vision/paper';
import { extractDrawnKeys, sortReadingOrder } from '../src/vision/layout';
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
    // a scribble inside, standing in for a handwritten label
    const cx = x + (w >> 1);
    const cy = y + (h >> 1);
    for (let k = -4; k <= 4; k++) {
      gray[(cy + k) * width + cx + k] = 70;
    }
  }
  return gray;
}

describe('key box extraction', () => {
  const width = 384;
  const height = 543;

  it('finds drawn boxes in reading order', () => {
    const boxes: [number, number, number, number][] = [
      [20, 20, 40, 40],
      [80, 22, 40, 40],
      [140, 18, 40, 40],
      [22, 90, 40, 40],
      [84, 88, 40, 40],
      [142, 92, 40, 40],
    ];
    const warped = drawSheet(width, height, boxes);
    const keys = extractDrawnKeys(warped, width, height);
    expect(keys.length).toBe(boxes.length);

    // reading order: top row left to right, then second row
    expect(keys[0].x * width).toBeGreaterThan(18);
    expect(keys[0].x * width).toBeLessThan(25);
    expect(keys[1].x).toBeGreaterThan(keys[0].x);
    expect(keys[2].x).toBeGreaterThan(keys[1].x);
    expect(keys[3].y).toBeGreaterThan(keys[0].y);
    expect(keys[3].x).toBeLessThan(keys[1].x);
  });

  it('rejects open strokes and stray marks', () => {
    const warped = drawSheet(width, height, [[40, 40, 60, 60]]);
    // an unclosed corner, not a box
    for (let i = 0; i < 80; i++) warped[300 * width + 40 + i] = 40;
    for (let j = 0; j < 80; j++) warped[(300 + j) * width + 40] = 40;
    const keys = extractDrawnKeys(warped, width, height);
    expect(keys.length).toBe(1);
  });

  it('handles a wonky quadrilateral outline', () => {
    const warped = new Uint8Array(width * height);
    warped.fill(230);
    const quad: Pt[] = [
      { x: 60, y: 60 },
      { x: 150, y: 68 },
      { x: 142, y: 150 },
      { x: 52, y: 142 },
    ];
    const inside = (x: number, y: number): boolean => {
      let pos = false;
      let neg = false;
      for (let i = 0; i < 4; i++) {
        const a = quad[i];
        const b = quad[(i + 1) % 4];
        const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
        if (cross > 0) pos = true;
        else if (cross < 0) neg = true;
      }
      return !(pos && neg);
    };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const edge =
          inside(x, y) &&
          (!inside(x + 1, y) || !inside(x - 1, y) || !inside(x, y + 1) || !inside(x, y - 1));
        if (edge) warped[y * width + x] = 35;
      }
    }
    const keys = extractDrawnKeys(warped, width, height);
    expect(keys.length).toBe(1);
    expect(keys[0].w * width).toBeGreaterThan(70);
  });

  it('sorts rows before columns', () => {
    const keys = [
      { id: 'a', x: 0.5, y: 0.1, w: 0.1, h: 0.08, brightness: 200 },
      { id: 'b', x: 0.1, y: 0.11, w: 0.1, h: 0.08, brightness: 200 },
      { id: 'c', x: 0.1, y: 0.4, w: 0.1, h: 0.08, brightness: 200 },
    ];
    const sorted = sortReadingOrder(keys);
    expect(sorted.map((k) => k.id)).toEqual(['b', 'a', 'c']);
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
