import type { Pt } from './homography';

export type Quad = readonly [Pt, Pt, Pt, Pt];

/** Orders four arbitrary points as top-left, top-right, bottom-right, bottom-left. */
export function orderQuad(points: readonly Pt[]): Quad | null {
  if (points.length !== 4) return null;

  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= 4;
  cy /= 4;

  const sorted = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );

  let start = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const sum = sorted[i].x + sorted[i].y;
    if (sum < bestSum) {
      bestSum = sum;
      start = i;
    }
  }

  const ring = [
    sorted[start],
    sorted[(start + 1) % 4],
    sorted[(start + 2) % 4],
    sorted[(start + 3) % 4],
  ];

  // Screen space is y-down, so a clockwise ring runs TL, TR, BR, BL.
  if (signedArea(ring) < 0) {
    return [ring[0], ring[3], ring[2], ring[1]];
  }
  return ring as unknown as Quad;
}

export function signedArea(poly: readonly Pt[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function polygonArea(poly: readonly Pt[]): number {
  return Math.abs(signedArea(poly));
}

export function distance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function isConvexQuad(q: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    const c = q[(i + 2) % q.length];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return sign !== 0;
}

/** Point in convex polygon test, tolerant of either winding order. */
export function pointInPolygon(p: Pt, poly: readonly Pt[]): boolean {
  if (poly.length < 3) return false;
  let positive = false;
  let negative = false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross > 0) positive = true;
    else if (cross < 0) negative = true;
    if (positive && negative) return false;
  }
  return true;
}

/** Andrew monotone chain hull, returns counter-clockwise points. */
export function convexHull(points: readonly Pt[]): Pt[] {
  if (points.length < 3) return [...points];

  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Pt[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Pt[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function triangleArea(a: Pt, b: Pt, c: Pt): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5;
}

/**
 * Largest area quadrilateral inscribed in a convex polygon.
 * Enumerates diagonals (i, k) and picks the best apex on each side.
 */
export function maxAreaQuad(hull: readonly Pt[]): Quad | null {
  const n = hull.length;
  if (n < 4) return null;
  if (n === 4) return hull as unknown as Quad;

  let best = -1;
  let quad: Quad | null = null;

  for (let i = 0; i < n; i++) {
    for (let k = i + 2; k < n; k++) {
      let bestJ = -1;
      let areaJ = 0;
      for (let j = i + 1; j < k; j++) {
        const a = triangleArea(hull[i], hull[j], hull[k]);
        if (a > areaJ) {
          areaJ = a;
          bestJ = j;
        }
      }
      if (bestJ < 0) continue;

      let bestL = -1;
      let areaL = 0;
      for (let l = k + 1; l < i + n; l++) {
        const p = hull[l % n];
        const a = triangleArea(hull[i], p, hull[k]);
        if (a > areaL) {
          areaL = a;
          bestL = l % n;
        }
      }
      if (bestL < 0) continue;

      const total = areaJ + areaL;
      if (total > best) {
        best = total;
        quad = [hull[i], hull[bestJ], hull[k], hull[bestL]];
      }
    }
  }

  return quad;
}

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerpPt(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
