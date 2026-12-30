import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { HandTrackingResult, HomographyMatrix, Point2D } from '../types';
import { applyHomography, distance2D } from './perspective';

const LOCAL_WASM_PATH = '/models/mediapipe-wasm';
const CDN_WASM_PATH =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';

const LOCAL_MODEL_PATH = '/models/hand_landmarker.task';
const CDN_MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private initPromise: Promise<void> | null = null;
  private backendLabel = 'Not loaded';
  private lastTimestampMs = -1;

  getBackendLabel(): string {
    return this.backendLabel;
  }

  isReady(): boolean {
    return this.landmarker !== null;
  }

  async init(): Promise<void> {
    if (this.landmarker) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const wasmBase = await resolveAvailablePath(
        `${LOCAL_WASM_PATH}/vision_wasm_internal.js`,
        LOCAL_WASM_PATH,
        CDN_WASM_PATH,
      );
      const modelPath = await resolveAvailablePath(
        LOCAL_MODEL_PATH,
        LOCAL_MODEL_PATH,
        CDN_MODEL_PATH,
      );

      const vision = await FilesetResolver.forVisionTasks(wasmBase);

      try {
        this.landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: modelPath,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
        this.backendLabel = 'MediaPipe GPU';
      } catch {
        this.landmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: modelPath,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
        this.backendLabel = 'MediaPipe CPU';
      }
    })().catch((err) => {
      this.initPromise = null;
      this.backendLabel = 'Failed';
      throw err;
    });

    return this.initPromise;
  }

  detect(
    video: HTMLVideoElement,
    timestampMs: number,
    frameToPaper: HomographyMatrix | null,
  ): HandTrackingResult {
    if (!this.landmarker || video.readyState < 2) {
      return emptyHandResult();
    }

    // MediaPipe VIDEO mode requires strictly monotonically increasing timestamps
    const safeTs =
      timestampMs <= this.lastTimestampMs ? this.lastTimestampMs + 1 : timestampMs;
    this.lastTimestampMs = safeTs;

    const res = this.landmarker.detectForVideo(video, safeTs);
    if (!res.landmarks || res.landmarks.length === 0) {
      return emptyHandResult();
    }

    const lm = res.landmarks[0];
    if (lm.length < 9) {
      return emptyHandResult();
    }

    const wrist: Point2D = { x: lm[0].x, y: lm[0].y };
    const indexMcp: Point2D = { x: lm[5].x, y: lm[5].y };
    const indexPip: Point2D = { x: lm[6].x, y: lm[6].y };
    const indexDip: Point2D = { x: lm[7].x, y: lm[7].y };
    const indexTip: Point2D = { x: lm[8].x, y: lm[8].y };

    // Finger extension ratio: direct MCP->Tip distance vs sum of bone segments
    const directLen = distance2D(indexMcp, indexTip);
    const boneLen =
      distance2D(indexMcp, indexPip) +
      distance2D(indexPip, indexDip) +
      distance2D(indexDip, indexTip);
    const extensionRatio = boneLen > 1e-5 ? Math.min(1, directLen / boneLen) : 0;

    const paperTip = frameToPaper ? applyHomography(frameToPaper, indexTip) : null;
    const handedness =
      res.handednesses?.[0]?.[0]?.categoryName ?? null;

    return {
      detected: true,
      indexTip,
      indexDip,
      indexPip,
      indexMcp,
      wrist,
      indexTipZ: lm[8].z ?? null,
      indexMcpZ: lm[5].z ?? null,
      paperTip,
      extensionRatio,
      handedness,
    };
  }

  dispose(): void {
    if (this.landmarker) {
      this.landmarker.close();
      this.landmarker = null;
    }
    this.initPromise = null;
  }
}

function emptyHandResult(): HandTrackingResult {
  return {
    detected: false,
    indexTip: null,
    indexDip: null,
    indexPip: null,
    indexMcp: null,
    wrist: null,
    indexTipZ: null,
    indexMcpZ: null,
    paperTip: null,
    extensionRatio: 0,
    handedness: null,
  };
}

async function resolveAvailablePath(
  probeUrl: string,
  localValue: string,
  fallbackValue: string,
): Promise<string> {
  try {
    const resp = await fetch(probeUrl, { method: 'HEAD' });
    if (resp.ok) return localValue;
  } catch {
    // Fall back to CDN
  }
  return fallbackValue;
}
