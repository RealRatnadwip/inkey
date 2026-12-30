import type { Mat3 } from '../core/homography';
import { projectPoint } from '../core/homography';

/**
 * Warps the sheet region into a top-down bitmap using the inverse mapping.
 * One pass per scan, not per frame, so a plain bilinear sampler is enough.
 */
export function warpPaper(
  gray: Uint8Array,
  width: number,
  height: number,
  paperToFrame: Mat3,
  outWidth: number,
  outHeight: number,
  out: Uint8Array,
): void {
  let i = 0;
  for (let y = 0; y < outHeight; y++) {
    const v = (y + 0.5) / outHeight;
    for (let x = 0; x < outWidth; x++) {
      const u = (x + 0.5) / outWidth;
      const p = projectPoint(paperToFrame, { x: u, y: v });
      out[i++] = p ? bilinear(gray, width, height, p.x, p.y) : 255;
    }
  }
}

export function bilinear(
  gray: Uint8Array,
  width: number,
  height: number,
  nx: number,
  ny: number,
): number {
  const fx = nx * (width - 1);
  const fy = ny * (height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const cx0 = x0 < 0 ? 0 : x0 > width - 1 ? width - 1 : x0;
  const cy0 = y0 < 0 ? 0 : y0 > height - 1 ? height - 1 : y0;

  const a = gray[cy0 * width + cx0];
  const b = gray[cy0 * width + x1];
  const c = gray[y1 * width + cx0];
  const d = gray[y1 * width + x1];

  return (
    a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty
  );
}
