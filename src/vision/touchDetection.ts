import type { HandTrackingResult, KeyRegion, Point2D, TouchEstimate } from '../types';
import { hitTestKey } from '../keyboard/keyMap';
import { distance2D, isInsidePaper } from './perspective';

export interface TouchEstimatorConfig {
  confidenceThreshold: number;
  /** Maximum fingertip speed (paper units/sec) considered stationary contact */
  maxContactVelocity: number;
}

const DEFAULT_CONFIG: TouchEstimatorConfig = {
  confidenceThreshold: 0.58,
  maxContactVelocity: 0.55,
};

/**
 * Estimates physical paper contact from single-camera 2D+Z hand landmarks.
 *
 * Single-camera limitation: monocular cameras cannot measure true millimeter
 * Z-distance to the paper plane. We combine:
 * 1. Finger extension ratio (extended index finger vs curled fist)
 * 2. Fingertip deceleration / temporal dwell inside a key region
 * 3. Relative MediaPipe Z-depth between tip and MCP knuckle
 * 4. Paper bounds containment
 */
export class TouchEstimator {
  private config: TouchEstimatorConfig;
  private prevPaperTip: Point2D | null = null;
  private prevTimeMs = 0;
  private smoothedVelocity = 0;
  private dwellFrames = 0;
  private lastHoveredKeyId: string | null = null;

  constructor(config?: Partial<TouchEstimatorConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  setConfidenceThreshold(threshold: number): void {
    this.config.confidenceThreshold = Math.min(0.95, Math.max(0.25, threshold));
  }

  getConfidenceThreshold(): number {
    return this.config.confidenceThreshold;
  }

  reset(): void {
    this.prevPaperTip = null;
    this.prevTimeMs = 0;
    this.smoothedVelocity = 0;
    this.dwellFrames = 0;
    this.lastHoveredKeyId = null;
  }

  estimate(
    hand: HandTrackingResult,
    keys: readonly KeyRegion[],
    nowMs: number,
  ): TouchEstimate {
    if (!hand.detected || !hand.paperTip) {
      this.reset();
      return {
        isTouching: false,
        confidence: 0,
        velocity: 0,
        hoveredKeyId: null,
        reason: 'No fingertip on paper',
      };
    }

    if (!isInsidePaper(hand.paperTip)) {
      this.prevPaperTip = hand.paperTip;
      this.prevTimeMs = nowMs;
      this.dwellFrames = 0;
      this.lastHoveredKeyId = null;
      return {
        isTouching: false,
        confidence: 0,
        velocity: 0,
        hoveredKeyId: null,
        reason: 'Fingertip outside paper',
      };
    }

    // Velocity in normalized paper units per second
    let instantVelocity = 0;
    if (this.prevPaperTip && this.prevTimeMs > 0 && nowMs > this.prevTimeMs) {
      const dt = (nowMs - this.prevTimeMs) / 1000;
      const dist = distance2D(hand.paperTip, this.prevPaperTip);
      instantVelocity = dist / Math.max(dt, 0.008);
    }
    this.smoothedVelocity = this.smoothedVelocity * 0.55 + instantVelocity * 0.45;
    this.prevPaperTip = hand.paperTip;
    this.prevTimeMs = nowMs;

    const hoveredKey = hitTestKey(hand.paperTip, keys);
    const hoveredKeyId = hoveredKey?.id ?? null;

    if (hoveredKeyId && hoveredKeyId === this.lastHoveredKeyId) {
      this.dwellFrames = Math.min(12, this.dwellFrames + 1);
    } else {
      this.dwellFrames = hoveredKeyId ? 1 : 0;
      this.lastHoveredKeyId = hoveredKeyId;
    }

    // Score 1: Finger extension (index should be reasonably extended to tap)
    const extensionScore = clamp01((hand.extensionRatio - 0.35) / 0.45);

    // Score 2: Low lateral velocity (finger pauses/settles when touching paper)
    const velocityScore = clamp01(
      1 - this.smoothedVelocity / this.config.maxContactVelocity,
    );

    // Score 3: Temporal stability (dwell on same key)
    const dwellScore = clamp01(this.dwellFrames / 4);

    // Score 4: Relative Z-depth (tip angled downward/into plane relative to MCP)
    let depthScore = 0.55;
    if (hand.indexTipZ !== null && hand.indexMcpZ !== null) {
      // Negative tipZ relative to mcpZ means tip is closer/pointing toward camera/surface
      const relZ = hand.indexMcpZ - hand.indexTipZ;
      depthScore = clamp01(0.5 + relZ * 4.0);
    }

    const confidence =
      extensionScore * 0.25 +
      velocityScore * 0.38 +
      dwellScore * 0.27 +
      depthScore * 0.1;

    const isTouching =
      hoveredKeyId !== null &&
      confidence >= this.config.confidenceThreshold &&
      this.smoothedVelocity <= this.config.maxContactVelocity;

    let reason = 'Hovering';
    if (!hoveredKeyId) {
      reason = 'Between keys';
    } else if (this.smoothedVelocity > this.config.maxContactVelocity) {
      reason = 'Moving too fast';
    } else if (isTouching) {
      reason = 'Contact estimated';
    } else {
      reason = 'Below threshold';
    }

    return {
      isTouching,
      confidence,
      velocity: this.smoothedVelocity,
      hoveredKeyId,
      reason,
    };
  }
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
