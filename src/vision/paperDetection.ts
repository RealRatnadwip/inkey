import type { PaperDetectionResult, Point2D } from '../types';
import type { OpenCVInstance } from './opencvLoader';
import {
  computeHomography,
  invertHomography,
  orderQuadCorners,
  polygonArea,
} from './perspective';

const PAPER_NORM_CORNERS: readonly [Point2D, Point2D, Point2D, Point2D] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
];

export class PaperDetector {
  private smoothedCorners: [Point2D, Point2D, Point2D, Point2D] | null = null;
  private lastValidResult: PaperDetectionResult | null = null;
  private missedFrames = 0;
  private readonly maxRecoveryFrames = 8;

  reset(): void {
    this.smoothedCorners = null;
    this.lastValidResult = null;
    this.missedFrames = 0;
  }

  /**
   * Detects an A4 sheet of paper in a downscaled ImageData frame.
   * Never silently falls back to the full camera frame.
   */
  detect(cv: OpenCVInstance, imageData: ImageData): PaperDetectionResult {
    const width = imageData.width;
    const height = imageData.height;
    const frameArea = width * height;

    const src = cv.matFromImageData(imageData);
    const gray = new cv.Mat();
    const blurred = new cv.Mat();
    const edges = new cv.Mat();
    const dilated = new cv.Mat();
    const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();

    try {
      cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
      cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
      cv.Canny(blurred, edges, 45, 140);
      cv.dilate(edges, dilated, kernel);

      cv.findContours(
        dilated,
        contours,
        hierarchy,
        cv.RETR_EXTERNAL,
        cv.CHAIN_APPROX_SIMPLE,
      );

      let bestQuad: [Point2D, Point2D, Point2D, Point2D] | null = null;
      let bestScore = 0;

      const count = contours.size();
      for (let i = 0; i < count; i++) {
        const contour = contours.get(i);
        const area = cv.contourArea(contour);

        if (area < frameArea * 0.12 || area > frameArea * 0.96) {
          contour.delete();
          continue;
        }

        const peri = cv.arcLength(contour, true);
        const approx = new cv.Mat();
        cv.approxPolyDP(contour, approx, 0.025 * peri, true);

        if (approx.rows === 4 && cv.isContourConvex(approx)) {
          const rawPts: Point2D[] = [];
          for (let j = 0; j < 4; j++) {
            rawPts.push({
              x: approx.data32S[j * 2],
              y: approx.data32S[j * 2 + 1],
            });
          }

          const ordered = orderQuadCorners([
            rawPts[0],
            rawPts[1],
            rawPts[2],
            rawPts[3],
          ]);

          const quadArea = polygonArea(ordered);
          const areaRatio = quadArea / frameArea;

          // Check rough A4 proportions (1.414) with generous perspective tolerance
          const topW = Math.hypot(ordered[1].x - ordered[0].x, ordered[1].y - ordered[0].y);
          const botW = Math.hypot(ordered[2].x - ordered[3].x, ordered[2].y - ordered[3].y);
          const leftH = Math.hypot(ordered[3].x - ordered[0].x, ordered[3].y - ordered[0].y);
          const rightH = Math.hypot(ordered[2].x - ordered[1].x, ordered[2].y - ordered[1].y);

          const avgW = (topW + botW) * 0.5;
          const avgH = (leftH + rightH) * 0.5;
          const minSide = Math.min(avgW, avgH);
          const maxSide = Math.max(avgW, avgH);

          if (minSide > 20 && maxSide / minSide < 2.6) {
            // Favor larger area and rectangularity
            const symmetry =
              1 -
              Math.min(
                0.5,
                Math.abs(topW - botW) / (avgW + 1) + Math.abs(leftH - rightH) / (avgH + 1),
              );
            const score = areaRatio * symmetry;
            if (score > bestScore) {
              bestScore = score;
              bestQuad = ordered;
            }
          }
        }

        approx.delete();
        contour.delete();
      }

      if (!bestQuad) {
        return this.handleMissedFrame();
      }

      // Temporal smoothing (EMA)
      const smoothed = this.smoothCorners(bestQuad);
      const normalizedCorners: [Point2D, Point2D, Point2D, Point2D] = [
        { x: smoothed[0].x / width, y: smoothed[0].y / height },
        { x: smoothed[1].x / width, y: smoothed[1].y / height },
        { x: smoothed[2].x / width, y: smoothed[2].y / height },
        { x: smoothed[3].x / width, y: smoothed[3].y / height },
      ];

      const frameToPaper = computeHomography(normalizedCorners, PAPER_NORM_CORNERS);
      if (!frameToPaper) {
        return this.handleMissedFrame();
      }

      const paperToFrame = invertHomography(frameToPaper);
      if (!paperToFrame) {
        return this.handleMissedFrame();
      }

      const confidence = Math.min(0.99, Math.max(0.45, bestScore * 2.2));
      const result: PaperDetectionResult = {
        detected: true,
        corners: smoothed,
        normalizedCorners,
        frameToPaper,
        paperToFrame,
        confidence,
        recovered: false,
      };

      this.lastValidResult = result;
      this.missedFrames = 0;
      return result;
    } finally {
      src.delete();
      gray.delete();
      blurred.delete();
      edges.delete();
      dilated.delete();
      kernel.delete();
      contours.delete();
      hierarchy.delete();
    }
  }

  private smoothCorners(
    current: [Point2D, Point2D, Point2D, Point2D],
  ): [Point2D, Point2D, Point2D, Point2D] {
    if (!this.smoothedCorners) {
      this.smoothedCorners = current;
      return current;
    }

    // If corners jumped significantly, snap faster; otherwise smooth jitter
    let maxJump = 0;
    for (let i = 0; i < 4; i++) {
      const d = Math.hypot(
        current[i].x - this.smoothedCorners[i].x,
        current[i].y - this.smoothedCorners[i].y,
      );
      if (d > maxJump) maxJump = d;
    }

    const alpha = maxJump > 25 ? 0.75 : 0.35;
    const next: [Point2D, Point2D, Point2D, Point2D] = [
      lerpPoint(this.smoothedCorners[0], current[0], alpha),
      lerpPoint(this.smoothedCorners[1], current[1], alpha),
      lerpPoint(this.smoothedCorners[2], current[2], alpha),
      lerpPoint(this.smoothedCorners[3], current[3], alpha),
    ];
    this.smoothedCorners = next;
    return next;
  }

  private handleMissedFrame(): PaperDetectionResult {
    if (this.lastValidResult && this.missedFrames < this.maxRecoveryFrames) {
      this.missedFrames += 1;
      return {
        ...this.lastValidResult,
        confidence: Math.max(0.25, this.lastValidResult.confidence * 0.85),
        recovered: true,
      };
    }

    this.smoothedCorners = null;
    this.lastValidResult = null;
    return {
      detected: false,
      corners: null,
      normalizedCorners: null,
      frameToPaper: null,
      paperToFrame: null,
      confidence: 0,
      recovered: false,
    };
  }
}

function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  };
}
