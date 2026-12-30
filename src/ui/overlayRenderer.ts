import type {
  HandTrackingResult,
  HomographyMatrix,
  KeyRegion,
  PaperDetectionResult,
  Point2D,
  TouchEstimate,
} from '../types';
import { applyHomography } from '../vision/perspective';

export interface OverlayRenderParams {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  paper: PaperDetectionResult;
  keys: readonly KeyRegion[];
  hand: HandTrackingResult;
  touch: TouchEstimate;
  isCalibrating: boolean;
  selectedKeyId: string | null;
  pressedKeyId: string | null;
}

/**
 * Computes the object-fit: cover mapping between normalized video frame [0..1]
 * and CSS/canvas pixel coordinates.
 */
export function getVideoCoverTransform(
  videoWidth: number,
  videoHeight: number,
  canvasWidth: number,
  canvasHeight: number,
): { scale: number; offsetX: number; offsetY: number; drawW: number; drawH: number } {
  if (videoWidth <= 0 || videoHeight <= 0) {
    return { scale: 1, offsetX: 0, offsetY: 0, drawW: canvasWidth, drawH: canvasHeight };
  }
  const scale = Math.max(canvasWidth / videoWidth, canvasHeight / videoHeight);
  const drawW = videoWidth * scale;
  const drawH = videoHeight * scale;
  const offsetX = (canvasWidth - drawW) * 0.5;
  const offsetY = (canvasHeight - drawH) * 0.5;
  return { scale, offsetX, offsetY, drawW, drawH };
}

export function normFrameToCanvas(
  pt: Point2D,
  video: HTMLVideoElement,
  canvasWidth: number,
  canvasHeight: number,
): Point2D {
  const { offsetX, offsetY, drawW, drawH } = getVideoCoverTransform(
    video.videoWidth,
    video.videoHeight,
    canvasWidth,
    canvasHeight,
  );
  return {
    x: offsetX + pt.x * drawW,
    y: offsetY + pt.y * drawH,
  };
}

export function canvasToNormFrame(
  canvasPt: Point2D,
  video: HTMLVideoElement,
  canvasWidth: number,
  canvasHeight: number,
): Point2D {
  const { offsetX, offsetY, drawW, drawH } = getVideoCoverTransform(
    video.videoWidth,
    video.videoHeight,
    canvasWidth,
    canvasHeight,
  );
  return {
    x: (canvasPt.x - offsetX) / Math.max(1, drawW),
    y: (canvasPt.y - offsetY) / Math.max(1, drawH),
  };
}

export function renderCameraOverlay(params: OverlayRenderParams): void {
  const {
    canvas,
    video,
    paper,
    keys,
    hand,
    touch,
    isCalibrating,
    selectedKeyId,
    pressedKeyId,
  } = params;

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.max(1, Math.round(rect.width * dpr));
  const targetH = Math.max(1, Math.round(rect.height * dpr));

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, targetW, targetH);

  // 1. Paper boundary
  if (paper.detected && paper.normalizedCorners) {
    const pts = paper.normalizedCorners.map((c) =>
      normFrameToCanvas(c, video, targetW, targetH),
    );

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.closePath();

    ctx.lineWidth = 2 * dpr;
    if (paper.recovered) {
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      ctx.strokeStyle = 'rgba(212, 155, 66, 0.8)';
    } else {
      ctx.strokeStyle = 'rgba(103, 163, 199, 0.95)';
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Corner ticks
    ctx.fillStyle = paper.recovered ? '#d49b42' : '#67a3c7';
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 2. Key regions projected back onto the live camera frame
  if (paper.detected && paper.paperToFrame && keys.length > 0) {
    drawProjectedKeys(
      ctx,
      dpr,
      targetW,
      targetH,
      video,
      paper.paperToFrame,
      keys,
      isCalibrating,
      selectedKeyId,
      touch.hoveredKeyId,
      pressedKeyId,
    );
  }

  // 3. Hand & fingertip tracking feedback
  if (hand.detected && hand.indexTip) {
    drawHandFeedback(ctx, dpr, targetW, targetH, video, hand, touch);
  }
}

function drawProjectedKeys(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  canvasW: number,
  canvasH: number,
  video: HTMLVideoElement,
  paperToFrame: HomographyMatrix,
  keys: readonly KeyRegion[],
  isCalibrating: boolean,
  selectedKeyId: string | null,
  hoveredKeyId: string | null,
  pressedKeyId: string | null,
): void {
  ctx.save();
  ctx.font = `600 ${Math.round(11 * dpr)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (const key of keys) {
    const projectedPoly: Point2D[] = [];
    for (const pt of key.polygon) {
      const framePt = applyHomography(paperToFrame, pt);
      if (!framePt) continue;
      projectedPoly.push(normFrameToCanvas(framePt, video, canvasW, canvasH));
    }
    if (projectedPoly.length < 3) continue;

    const isSelected = isCalibrating && key.id === selectedKeyId;
    const isHovered = !isCalibrating && key.id === hoveredKeyId;
    const isPressed = !isCalibrating && key.id === pressedKeyId;

    ctx.beginPath();
    ctx.moveTo(projectedPoly[0].x, projectedPoly[0].y);
    for (let i = 1; i < projectedPoly.length; i++) {
      ctx.lineTo(projectedPoly[i].x, projectedPoly[i].y);
    }
    ctx.closePath();

    if (isPressed) {
      ctx.fillStyle = 'rgba(76, 130, 163, 0.55)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2 * dpr;
    } else if (isSelected) {
      ctx.fillStyle = 'rgba(76, 130, 163, 0.38)';
      ctx.strokeStyle = '#67a3c7';
      ctx.lineWidth = 2.2 * dpr;
    } else if (isHovered) {
      ctx.fillStyle = 'rgba(103, 163, 199, 0.22)';
      ctx.strokeStyle = 'rgba(236, 239, 244, 0.92)';
      ctx.lineWidth = 1.6 * dpr;
    } else {
      ctx.fillStyle = isCalibrating
        ? 'rgba(14, 17, 23, 0.32)'
        : 'rgba(14, 17, 23, 0.14)';
      ctx.strokeStyle = isCalibrating
        ? 'rgba(236, 239, 244, 0.75)'
        : 'rgba(236, 239, 244, 0.45)';
      ctx.lineWidth = 1.2 * dpr;
    }

    ctx.fill();
    ctx.stroke();

    const centerFrame = applyHomography(paperToFrame, key.center);
    if (centerFrame && (isCalibrating || isHovered || isPressed)) {
      const cPx = normFrameToCanvas(centerFrame, video, canvasW, canvasH);
      ctx.fillStyle = '#f5f2eb';
      ctx.fillText(key.label, cPx.x, cPx.y);
    }
  }

  ctx.restore();
}

function drawHandFeedback(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  canvasW: number,
  canvasH: number,
  video: HTMLVideoElement,
  hand: HandTrackingResult,
  touch: TouchEstimate,
): void {
  const joints = [hand.indexMcp, hand.indexPip, hand.indexDip, hand.indexTip].filter(
    (p): p is Point2D => p !== null,
  );
  if (joints.length === 0) return;

  const canvasJoints = joints.map((p) => normFrameToCanvas(p, video, canvasW, canvasH));
  const tip = canvasJoints[canvasJoints.length - 1];

  ctx.save();

  if (canvasJoints.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(canvasJoints[0].x, canvasJoints[0].y);
    for (let i = 1; i < canvasJoints.length; i++) {
      ctx.lineTo(canvasJoints[i].x, canvasJoints[i].y);
    }
    ctx.strokeStyle = 'rgba(245, 242, 235, 0.65)';
    ctx.lineWidth = 1.5 * dpr;
    ctx.stroke();
  }

  // Fingertip ring
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, (touch.isTouching ? 8 : 6) * dpr, 0, Math.PI * 2);
  ctx.fillStyle = touch.isTouching
    ? 'rgba(103, 163, 199, 0.9)'
    : 'rgba(236, 239, 244, 0.8)';
  ctx.fill();
  ctx.lineWidth = 1.5 * dpr;
  ctx.strokeStyle = '#0b0d11';
  ctx.stroke();

  ctx.restore();
}
