import type { KeyRegion, Point2D } from '../types';
import type { OpenCVInstance } from './opencvLoader';

const WARP_WIDTH = 420;
const WARP_HEIGHT = 594;

export interface KeyDetectionOutput {
  keys: KeyRegion[];
  warpedCanvas: HTMLCanvasElement;
}

/**
 * Warps the detected paper quad into a top-down A4 view and extracts
 * enclosed hand-drawn key regions while filtering out handwriting strokes.
 */
export function detectHandDrawnKeys(
  cv: OpenCVInstance,
  sourceImageData: ImageData,
  paperCornersPx: readonly [Point2D, Point2D, Point2D, Point2D],
): KeyDetectionOutput {
  const src = cv.matFromImageData(sourceImageData);
  const warped = new cv.Mat();
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const thresh = new cv.Mat();
  const closed = new cv.Mat();
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();

  const srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
    paperCornersPx[0].x,
    paperCornersPx[0].y,
    paperCornersPx[1].x,
    paperCornersPx[1].y,
    paperCornersPx[2].x,
    paperCornersPx[2].y,
    paperCornersPx[3].x,
    paperCornersPx[3].y,
  ]);
  const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
    0,
    0,
    WARP_WIDTH,
    0,
    WARP_WIDTH,
    WARP_HEIGHT,
    0,
    WARP_HEIGHT,
  ]);
  const transform = cv.getPerspectiveTransform(srcTri, dstTri);

  try {
    cv.warpPerspective(
      src,
      warped,
      transform,
      new cv.Size(WARP_WIDTH, WARP_HEIGHT),
      cv.INTER_LINEAR,
      cv.BORDER_REPLICATE,
    );

    const warpedCanvas = document.createElement('canvas');
    warpedCanvas.width = WARP_WIDTH;
    warpedCanvas.height = WARP_HEIGHT;
    cv.imshow(warpedCanvas, warped);

    cv.cvtColor(warped, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    cv.adaptiveThreshold(
      blurred,
      thresh,
      255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C,
      cv.THRESH_BINARY_INV,
      19,
      7,
    );

    // Bridge small gaps in hand-drawn key outlines
    cv.morphologyEx(thresh, closed, cv.MORPH_CLOSE, kernel);

    cv.findContours(
      closed,
      contours,
      hierarchy,
      cv.RETR_LIST,
      cv.CHAIN_APPROX_SIMPLE,
    );

    const paperArea = WARP_WIDTH * WARP_HEIGHT;
    const minArea = paperArea * 0.0022;
    const maxArea = paperArea * 0.32;

    const candidates: KeyRegion[] = [];
    const count = contours.size();

    for (let i = 0; i < count; i++) {
      const contour = contours.get(i);
      const area = cv.contourArea(contour);

      if (area < minArea || area > maxArea) {
        contour.delete();
        continue;
      }

      const rect = cv.boundingRect(contour);
      const rectArea = rect.width * rect.height;
      if (rect.width < 18 || rect.height < 18 || rectArea <= 0) {
        contour.delete();
        continue;
      }

      // Reject very thin lines / handwriting strokes
      const aspect = Math.max(rect.width / rect.height, rect.height / rect.width);
      if (aspect > 8.5) {
        contour.delete();
        continue;
      }

      // Rectangularity / fill ratio distinguishes enclosed boxes from stray strokes
      const fillRatio = area / rectArea;
      if (fillRatio < 0.45) {
        contour.delete();
        continue;
      }

      // Ignore contours touching the very outer border of the sheet
      const margin = 4;
      if (
        rect.x <= margin &&
        rect.y <= margin &&
        rect.width >= WARP_WIDTH - margin * 2
      ) {
        contour.delete();
        continue;
      }

      const peri = cv.arcLength(contour, true);
      const approx = new cv.Mat();
      cv.approxPolyDP(contour, approx, 0.03 * peri, true);

      const vertices = approx.rows;
      if (vertices >= 4 && vertices <= 10) {
        const polygon: Point2D[] = [];
        for (let j = 0; j < vertices; j++) {
          polygon.push({
            x: approx.data32S[j * 2] / WARP_WIDTH,
            y: approx.data32S[j * 2 + 1] / WARP_HEIGHT,
          });
        }

        const bounds = {
          x: rect.x / WARP_WIDTH,
          y: rect.y / WARP_HEIGHT,
          width: rect.width / WARP_WIDTH,
          height: rect.height / WARP_HEIGHT,
        };

        candidates.push({
          id: `key-${candidates.length + 1}`,
          polygon,
          bounds,
          center: {
            x: bounds.x + bounds.width * 0.5,
            y: bounds.y + bounds.height * 0.5,
          },
          label: '?',
          kind: 'character',
          source: 'auto',
          confidence: Math.min(0.95, fillRatio),
        });
      }

      approx.delete();
      contour.delete();
    }

    const deduped = deduplicateOverlappingKeys(candidates);
    const sorted = sortKeysReadingOrder(deduped).map((k, idx) => ({
      ...k,
      id: `key-${idx + 1}`,
    }));

    return {
      keys: sorted,
      warpedCanvas,
    };
  } finally {
    src.delete();
    warped.delete();
    gray.delete();
    blurred.delete();
    thresh.delete();
    closed.delete();
    kernel.delete();
    contours.delete();
    hierarchy.delete();
    srcTri.delete();
    dstTri.delete();
    transform.delete();
  }
}

/**
 * Removes duplicate inner/outer contours of the same hand-drawn box.
 */
function deduplicateOverlappingKeys(keys: KeyRegion[]): KeyRegion[] {
  const sorted = [...keys].sort(
    (a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height,
  );
  const kept: KeyRegion[] = [];

  for (const candidate of sorted) {
    const cArea = candidate.bounds.width * candidate.bounds.height;
    let isDuplicate = false;

    for (const existing of kept) {
      const ix = Math.max(candidate.bounds.x, existing.bounds.x);
      const iy = Math.max(candidate.bounds.y, existing.bounds.y);
      const ax = Math.min(
        candidate.bounds.x + candidate.bounds.width,
        existing.bounds.x + existing.bounds.width,
      );
      const ay = Math.min(
        candidate.bounds.y + candidate.bounds.height,
        existing.bounds.y + existing.bounds.height,
      );

      if (ax > ix && ay > iy) {
        const interArea = (ax - ix) * (ay - iy);
        if (interArea / cArea > 0.65) {
          isDuplicate = true;
          break;
        }
      }
    }

    if (!isDuplicate) {
      kept.push(candidate);
    }
  }

  return kept;
}

function sortKeysReadingOrder(keys: KeyRegion[]): KeyRegion[] {
  return [...keys].sort((a, b) => {
    const rowDiff = a.center.y - b.center.y;
    if (Math.abs(rowDiff) > 0.045) {
      return rowDiff;
    }
    return a.center.x - b.center.x;
  });
}
