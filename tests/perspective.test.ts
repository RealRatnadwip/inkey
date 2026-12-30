import { describe, expect, it } from 'vitest';
import {
  applyHomography,
  computeHomography,
  invertHomography,
  isInsidePaper,
  isPointInPolygon,
  orderQuadCorners,
  polygonArea,
} from '../src/vision/perspective';
import type { Point2D } from '../src/types';

describe('perspective & homography', () => {
  it('orders arbitrary quad corners as TL, TR, BR, BL', () => {
    const unordered: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 0.8, y: 0.9 }, // BR
      { x: 0.1, y: 0.2 }, // TL
      { x: 0.15, y: 0.85 }, // BL
      { x: 0.85, y: 0.15 }, // TR
    ];

    const [tl, tr, br, bl] = orderQuadCorners(unordered);
    expect(tl).toEqual({ x: 0.1, y: 0.2 });
    expect(tr).toEqual({ x: 0.85, y: 0.15 });
    expect(br).toEqual({ x: 0.8, y: 0.9 });
    expect(bl).toEqual({ x: 0.15, y: 0.85 });
  });

  it('computes homography and maps perspective quad to normalized paper space', () => {
    const src: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 0.2, y: 0.1 },
      { x: 0.8, y: 0.15 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.85 },
    ];
    const dst: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];

    const H = computeHomography(src, dst);
    expect(H).not.toBeNull();
    if (!H) return;

    for (let i = 0; i < 4; i++) {
      const mapped = applyHomography(H, src[i]);
      expect(mapped).not.toBeNull();
      expect(mapped!.x).toBeCloseTo(dst[i].x, 5);
      expect(mapped!.y).toBeCloseTo(dst[i].y, 5);
    }

    const Hinv = invertHomography(H);
    expect(Hinv).not.toBeNull();
    if (!Hinv) return;

    const roundTrip = applyHomography(Hinv, { x: 0.5, y: 0.5 });
    expect(roundTrip).not.toBeNull();
    const back = applyHomography(H, roundTrip!);
    expect(back!.x).toBeCloseTo(0.5, 5);
    expect(back!.y).toBeCloseTo(0.5, 5);
  });

  it('computes polygon area and point-in-polygon hit testing', () => {
    const square: Point2D[] = [
      { x: 0.1, y: 0.1 },
      { x: 0.3, y: 0.1 },
      { x: 0.3, y: 0.4 },
      { x: 0.1, y: 0.4 },
    ];

    expect(polygonArea(square)).toBeCloseTo(0.06, 6);
    expect(isPointInPolygon({ x: 0.2, y: 0.25 }, square)).toBe(true);
    expect(isPointInPolygon({ x: 0.05, y: 0.25 }, square)).toBe(false);
    expect(isInsidePaper({ x: 0.5, y: 0.5 })).toBe(true);
    expect(isInsidePaper({ x: 1.2, y: 0.5 })).toBe(false);
  });
});
