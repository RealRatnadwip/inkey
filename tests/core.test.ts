import { describe, expect, it } from 'vitest';
import {
  invertMat3,
  multiply3,
  projectPoint,
  solveHomography,
  type Pt,
} from '../src/core/homography';
import {
  convexHull,
  isConvexQuad,
  maxAreaQuad,
  orderQuad,
  pointInPolygon,
  polygonArea,
} from '../src/core/geometry';

const unitSquare: Pt[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

describe('homography', () => {
  it('maps the four corners exactly', () => {
    const dst: Pt[] = [
      { x: 0.12, y: 0.2 },
      { x: 0.86, y: 0.11 },
      { x: 0.93, y: 0.82 },
      { x: 0.05, y: 0.91 },
    ];
    const H = solveHomography(unitSquare, dst);
    expect(H).not.toBeNull();
    for (let i = 0; i < 4; i++) {
      const p = projectPoint(H!, unitSquare[i])!;
      expect(p.x).toBeCloseTo(dst[i].x, 6);
      expect(p.y).toBeCloseTo(dst[i].y, 6);
    }
  });

  it('inverts back to the identity round trip', () => {
    const dst: Pt[] = [
      { x: 320, y: 40 },
      { x: 1100, y: 130 },
      { x: 980, y: 800 },
      { x: 180, y: 720 },
    ];
    const H = solveHomography(unitSquare, dst)!;
    const inv = invertMat3(H)!;
    const both = multiply3(inv, H);
    const p = projectPoint(both, { x: 0.37, y: 0.62 })!;
    expect(p.x).toBeCloseTo(0.37, 6);
    expect(p.y).toBeCloseTo(0.62, 6);
  });

  it('rejects degenerate correspondences', () => {
    const collinear: Pt[] = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ];
    expect(solveHomography(unitSquare, collinear)).toBeNull();
  });
});

describe('geometry', () => {
  it('orders shuffled quad corners consistently', () => {
    const shuffled: Pt[] = [
      { x: 0.9, y: 0.8 },
      { x: 0.1, y: 0.15 },
      { x: 0.05, y: 0.9 },
      { x: 0.88, y: 0.1 },
    ];
    const q = orderQuad(shuffled)!;
    expect(q[0]).toEqual({ x: 0.1, y: 0.15 });
    expect(q[1]).toEqual({ x: 0.88, y: 0.1 });
    expect(q[2]).toEqual({ x: 0.9, y: 0.8 });
    expect(q[3]).toEqual({ x: 0.05, y: 0.9 });
    expect(isConvexQuad(q)).toBe(true);
  });

  it('builds a hull from a noisy blob', () => {
    const pts: Pt[] = [];
    for (let i = 0; i < 200; i++) {
      const t = (i / 200) * Math.PI * 2;
      pts.push({ x: 100 + Math.cos(t) * 60 + Math.random() * 2, y: 80 + Math.sin(t) * 40 });
    }
    const hull = convexHull(pts);
    expect(hull.length).toBeGreaterThan(8);
    expect(polygonArea(hull)).toBeCloseTo(Math.PI * 60 * 40, -3);
  });

  it('recovers a rotated rectangle as the max area quad', () => {
    const pts: Pt[] = [
      { x: 10, y: 10 },
      { x: 90, y: 14 },
      { x: 94, y: 54 },
      { x: 12, y: 50 },
      { x: 50, y: 30 },
      { x: 52, y: 32 },
    ];
    const hull = convexHull(pts);
    const quad = maxAreaQuad(hull)!;
    expect(polygonArea(quad)).toBeCloseTo(polygonArea(hull), 0);
  });

  it('hit tests points inside a quad', () => {
    const q = orderQuad(unitSquare)!;
    expect(pointInPolygon({ x: 0.5, y: 0.5 }, q)).toBe(true);
    expect(pointInPolygon({ x: 1.5, y: 0.5 }, q)).toBe(false);
  });
});
