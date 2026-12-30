import { clamp } from '../core/geometry';

export interface ContactInput {
  present: boolean;
  /** Index finger straightness, 0..1. */
  extension: number;
  tipZ: number | null;
  mcpZ: number | null;
  /** Palm width in normalized frame units. */
  size: number;
  /** 0..1, how much darker the paper is under the fingertip than at scan time. */
  shadow: number | null;
  overKey: boolean;
}

/**
 * Combines three weak single-camera cues into one contact score.
 *
 * A monocular camera cannot measure the fingertip to paper distance, so each
 * cue is a hint: the finger straightens, the tip sits further from the lens
 * than the knuckle because it points down at the sheet, and the paper under it
 * darkens. Weights are renormalized when a cue is missing.
 */
export function contactScore(input: ContactInput): number {
  if (!input.present || !input.overKey) return 0;

  // A curled finger cannot be tapping, so straightness gates the rest.
  const gate = clamp((input.extension - 0.55) / 0.3, 0, 1);
  if (gate === 0) return 0;

  let depth: number | null = null;
  if (input.tipZ !== null && input.mcpZ !== null && input.size > 1e-4) {
    const relZ = (input.tipZ - input.mcpZ) / input.size;
    depth = clamp((relZ - 0.05) / 0.45, 0, 1);
  }

  const shadow = input.shadow === null ? null : clamp(input.shadow, 0, 1);

  let weight = 0;
  let score = 0;
  if (depth !== null) {
    weight += 0.65;
    score += depth * 0.65;
  }
  if (shadow !== null) {
    weight += 0.35;
    score += shadow * 0.35;
  }
  if (weight === 0) return 0;

  return clamp(gate * (score / weight), 0, 1);
}

export interface TapGateOptions {
  /** Score that counts as touching. */
  enter?: number;
  /** Score that counts as lifted. Hysteresis keeps chatter out. */
  exit?: number;
  cooldownMs?: number;
  /** Hold to repeat, for backspace and space. */
  repeatDelayMs?: number;
  repeatIntervalMs?: number;
}

export interface TapEvent {
  keyId: string;
  score: number;
  repeat: boolean;
}

/**
 * Turns a continuous contact score into discrete presses.
 *
 * One press per touch: the finger has to leave the sheet before the same key
 * fires again, so resting a finger on a key never repeats. Holding backspace or
 * space repeats slowly.
 */
export class TapGate {
  private down = false;
  private downKey: string | null = null;
  private lastFireAt = -Infinity;
  private pressedAt = 0;

  private enter: number;
  private exit: number;
  private readonly cooldownMs: number;
  private readonly repeatDelayMs: number;
  private readonly repeatIntervalMs: number;

  constructor(options: TapGateOptions = {}) {
    this.enter = options.enter ?? 0.6;
    this.exit = options.exit ?? 0.45;
    this.cooldownMs = options.cooldownMs ?? 90;
    this.repeatDelayMs = options.repeatDelayMs ?? 520;
    this.repeatIntervalMs = options.repeatIntervalMs ?? 90;
  }

  configure(options: TapGateOptions): void {
    if (options.enter !== undefined) this.enter = options.enter;
    if (options.exit !== undefined) this.exit = options.exit;
  }

  get isDown(): boolean {
    return this.down;
  }

  get activeKeyId(): string | null {
    return this.downKey;
  }

  reset(): void {
    this.down = false;
    this.downKey = null;
  }

  update(
    keyId: string | null,
    score: number,
    nowMs: number,
    repeatable = false,
  ): TapEvent | null {
    if (!keyId || score < this.exit) {
      this.down = false;
      this.downKey = null;
      return null;
    }

    if (!this.down) {
      if (score < this.enter) return null;
      if (nowMs - this.lastFireAt < this.cooldownMs) return null;
      this.down = true;
      this.downKey = keyId;
      this.lastFireAt = nowMs;
      this.pressedAt = nowMs;
      return { keyId, score, repeat: false };
    }

    // Finger is down. Sliding to another key does not type; only backspace and
    // space repeat while held.
    if (!repeatable || this.downKey !== keyId) return null;
    if (nowMs - this.pressedAt < this.repeatDelayMs) return null;
    if (nowMs - this.lastFireAt < this.repeatIntervalMs) return null;
    this.lastFireAt = nowMs;
    return { keyId, score, repeat: true };
  }
}
