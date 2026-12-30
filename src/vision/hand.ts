import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { Pt } from '../core/homography';

export interface HandFrame {
  present: boolean;
  tip: Pt | null;
  dip: Pt | null;
  pip: Pt | null;
  mcp: Pt | null;
  wrist: Pt | null;
  middleMcp: Pt | null;
  tipZ: number | null;
  mcpZ: number | null;
  /** Straightness of the index finger, 0 curled to 1 straight. */
  extension: number;
  /** Palm width, used to make depth comparisons scale free. */
  size: number;
}

const EMPTY: HandFrame = {
  present: false,
  tip: null,
  dip: null,
  pip: null,
  mcp: null,
  wrist: null,
  middleMcp: null,
  tipZ: null,
  mcpZ: null,
  extension: 0,
  size: 0,
};

const WASM_DIR = '/models/mediapipe-wasm';
const MODEL_URL = '/models/hand_landmarker.task';

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private loading: Promise<void> | null = null;
  private lastTimestamp = -1;
  backend = 'not loaded';
  error: string | null = null;

  get ready(): boolean {
    return this.landmarker !== null;
  }

  async load(): Promise<void> {
    if (this.landmarker) return;
    if (this.loading) return this.loading;

    this.loading = (async () => {
      const fileset = await FilesetResolver.forVisionTasks(WASM_DIR);
      try {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        this.backend = 'gpu';
      } catch {
        this.landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        this.backend = 'cpu';
      }
    })()
      .catch((error: unknown) => {
        this.loading = null;
        this.error = error instanceof Error ? error.message : String(error);
        this.backend = 'failed';
        throw error;
      });

    return this.loading;
  }

  detect(video: HTMLVideoElement, timestampMs: number): HandFrame {
    if (!this.landmarker || video.readyState < 2) return EMPTY;

    const ts = timestampMs <= this.lastTimestamp ? this.lastTimestamp + 1 : timestampMs;
    this.lastTimestamp = ts;

    let result;
    try {
      result = this.landmarker.detectForVideo(video, ts);
    } catch {
      return EMPTY;
    }

    const lm = result.landmarks?.[0];
    if (!lm || lm.length < 21) return EMPTY;

    const p = (i: number): Pt => ({ x: lm[i].x, y: lm[i].y });
    const wrist = p(0);
    const mcp = p(5);
    const pip = p(6);
    const dip = p(7);
    const tip = p(8);
    const middleMcp = p(9);

    const direct = Math.hypot(tip.x - mcp.x, tip.y - mcp.y);
    const bones =
      Math.hypot(pip.x - mcp.x, pip.y - mcp.y) +
      Math.hypot(dip.x - pip.x, dip.y - pip.y) +
      Math.hypot(tip.x - dip.x, tip.y - dip.y);

    return {
      present: true,
      tip,
      dip,
      pip,
      mcp,
      wrist,
      middleMcp,
      tipZ: lm[8].z ?? null,
      mcpZ: lm[5].z ?? null,
      extension: bones > 1e-5 ? Math.min(1, direct / bones) : 0,
      size: Math.hypot(middleMcp.x - mcp.x, middleMcp.y - mcp.y),
    };
  }

  dispose(): void {
    this.landmarker?.close();
    this.landmarker = null;
    this.loading = null;
  }
}
