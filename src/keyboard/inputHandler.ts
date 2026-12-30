import type { KeyRegion, TouchEstimate } from '../types';

export interface KeyRegistrationEvent {
  key: KeyRegion;
  timestamp: number;
  confidence: number;
}

export interface InputHandlerConfig {
  /** Minimum ms between consecutive key registrations */
  cooldownMs: number;
  /** Minimum consecutive touching frames/samples before firing */
  minTouchFrames: number;
  /** Minimum consecutive non-touching frames to consider finger released */
  minReleaseFrames: number;
}

const DEFAULT_CONFIG: InputHandlerConfig = {
  cooldownMs: 260,
  minTouchFrames: 2,
  minReleaseFrames: 2,
};

/**
 * Translates continuous TouchEstimate samples into discrete key press events.
 * Guarantees a stationary finger will not repeatedly type characters:
 * a new press requires a detected release transition.
 */
export class KeyInputHandler {
  private config: InputHandlerConfig;
  private isPressed = false;
  private activeKeyId: string | null = null;
  private touchStreak = 0;
  private releaseStreak = 0;
  private lastFireTime = -Infinity;

  constructor(config?: Partial<InputHandlerConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  setCooldownMs(cooldownMs: number): void {
    this.config.cooldownMs = Math.max(80, cooldownMs);
  }

  reset(): void {
    this.isPressed = false;
    this.activeKeyId = null;
    this.touchStreak = 0;
    this.releaseStreak = 0;
  }

  update(
    estimate: TouchEstimate,
    keys: readonly KeyRegion[],
    nowMs: number,
  ): KeyRegistrationEvent | null {
    if (!estimate.isTouching || !estimate.hoveredKeyId) {
      this.touchStreak = 0;
      this.releaseStreak += 1;

      if (this.isPressed && this.releaseStreak >= this.config.minReleaseFrames) {
        this.isPressed = false;
        this.activeKeyId = null;
      }
      return null;
    }

    // Finger is touching over a key
    this.releaseStreak = 0;

    if (this.isPressed) {
      // Stationary or sliding while still down: suppress duplicate output
      return null;
    }

    if (this.activeKeyId !== estimate.hoveredKeyId) {
      this.activeKeyId = estimate.hoveredKeyId;
      this.touchStreak = 1;
    } else {
      this.touchStreak += 1;
    }

    if (this.touchStreak < this.config.minTouchFrames) {
      return null;
    }

    if (nowMs - this.lastFireTime < this.config.cooldownMs) {
      return null;
    }

    const key = keys.find((k) => k.id === estimate.hoveredKeyId);
    if (!key) return null;

    this.isPressed = true;
    this.lastFireTime = nowMs;

    return {
      key,
      timestamp: nowMs,
      confidence: estimate.confidence,
    };
  }
}
