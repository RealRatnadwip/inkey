export interface Pt {
  x: number;
  y: number;
}

/** Row-major 3x3 matrix. */
export type Mat3 = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
];

const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/**
 * Solves the 4 point correspondence homography with a normalized DLT.
 * Points are recentered and scaled to mean distance sqrt(2) first, which
 * keeps the 8x8 system well conditioned for coordinates in [0..1] or pixels.
 */
export function solveHomography(
  src: readonly Pt[],
  dst: readonly Pt[],
): Mat3 | null {
  if (src.length !== 4 || dst.length !== 4) return null;

  const ns = normalizePoints(src);
  const nd = normalizePoints(dst);
  if (!ns || !nd) return null;

  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = ns.points[i].x;
    const sy = ns.points[i].y;
    const dx = nd.points[i].x;
    const dy = nd.points[i].y;

    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const h = solve8(A, b);
  if (!h) return null;

  const hn: Mat3 = [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  const invDst = invertMat3(nd.transform);
  if (!invDst) return null;

  return multiply3(invDst, multiply3(hn, ns.transform));
}

export function invertMat3(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const s = 1 / det;
  return [
    A * s, (c * h - b * i) * s, (b * f - c * e) * s,
    B * s, (a * i - c * g) * s, (c * d - a * f) * s,
    C * s, (b * g - a * h) * s, (a * e - b * d) * s,
  ];
}

export function projectPoint(m: Mat3, p: Pt): Pt | null {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-9) return null;
  const x = (m[0] * p.x + m[1] * p.y + m[2]) / w;
  const y = (m[3] * p.x + m[4] * p.y + m[5]) / w;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

export function multiply3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out as unknown as Mat3;
}

export function identity(): Mat3 {
  return IDENTITY;
}

interface Normalized {
  points: Pt[];
  transform: Mat3;
}

function normalizePoints(points: readonly Pt[]): Normalized | null {
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;

  let meanDist = 0;
  for (const p of points) meanDist += Math.hypot(p.x - cx, p.y - cy);
  meanDist /= points.length;
  if (!(meanDist > 1e-9)) return null;

  const s = Math.SQRT2 / meanDist;
  return {
    points: points.map((p) => ({ x: (p.x - cx) * s, y: (p.y - cy) * s })),
    transform: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1],
  };
}

function solve8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M: number[][] = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(M[row][col]);
      if (v > best) {
        best = v;
        pivot = row;
      }
    }
    if (best < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }

    const p = M[col][col];
    for (let j = col; j <= n; j++) M[col][j] /= p;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = M[row][col];
      if (Math.abs(f) < 1e-14) continue;
      for (let j = col; j <= n; j++) M[row][j] -= f * M[col][j];
    }
  }

  return M.map((row) => row[n]);
}
