export type AppState =
  | 'initial'
  | 'camera-permission-required'
  | 'camera-initializing'
  | 'camera-ready'
  | 'searching-paper'
  | 'paper-detected'
  | 'detecting-keys'
  | 'calibration-required'
  | 'calibration-complete'
  | 'tracking-hand'
  | 'ready-to-type'
  | 'tracking-paused'
  | 'camera-error';

export interface Point2D {
  x: number;
  y: number;
}

/** 3x3 row-major homography matrix */
export type HomographyMatrix = [
  number, number, number,
  number, number, number,
  number, number, number,
];

export type SpecialKeyAction =
  | 'enter'
  | 'backspace'
  | 'tab'
  | 'space'
  | 'shift'
  | 'caps'
  | 'symbol';

export type KeyKind = 'character' | SpecialKeyAction;

export interface KeyRegion {
  id: string;
  /** Normalized paper coordinates [0..1] in A4 space (width = 1, height = 1) */
  polygon: Point2D[];
  /** Axis-aligned bounding box in normalized paper coordinates */
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  /** Center in normalized paper coordinates */
  center: Point2D;
  /** Primary label shown on key (e.g. "a", "1", "Space", "Enter") */
  label: string;
  /** Logical key kind */
  kind: KeyKind;
  /** Optional shifted character override (for non-alpha keys) */
  shiftLabel?: string;
  /** Optional symbol-mode character override */
  symbolLabel?: string;
  /** Source of region: auto-detected or manually added */
  source: 'auto' | 'manual';
  /** OCR or detection confidence [0..1] */
  confidence: number;
}

export interface PaperDetectionResult {
  detected: boolean;
  /** Four corners in processing-frame pixel coordinates: TL, TR, BR, BL */
  corners: [Point2D, Point2D, Point2D, Point2D] | null;
  /** Normalized corners [0..1] relative to video frame */
  normalizedCorners: [Point2D, Point2D, Point2D, Point2D] | null;
  /** Homography: frame normalized [0..1] -> paper normalized [0..1] */
  frameToPaper: HomographyMatrix | null;
  /** Homography: paper normalized [0..1] -> frame normalized [0..1] */
  paperToFrame: HomographyMatrix | null;
  confidence: number;
  /** Whether result came from temporal recovery/hold */
  recovered: boolean;
}

export interface HandTrackingResult {
  detected: boolean;
  /** Index fingertip in normalized frame coordinates [0..1] */
  indexTip: Point2D | null;
  /** Index DIP joint in normalized frame coordinates [0..1] */
  indexDip: Point2D | null;
  /** Index PIP joint in normalized frame coordinates [0..1] */
  indexPip: Point2D | null;
  /** Index MCP joint in normalized frame coordinates [0..1] */
  indexMcp: Point2D | null;
  /** Wrist landmark in normalized frame coordinates [0..1] */
  wrist: Point2D | null;
  /** Raw MediaPipe z-coordinate of index tip (negative = closer to camera) */
  indexTipZ: number | null;
  /** Raw MediaPipe z-coordinate of index MCP */
  indexMcpZ: number | null;
  /** Index fingertip in normalized paper coordinates [0..1], if paper is tracked */
  paperTip: Point2D | null;
  /** Normalized finger extension ratio [0..1] */
  extensionRatio: number;
  /** Handedness label if available */
  handedness: string | null;
}

export interface TouchEstimate {
  isTouching: boolean;
  confidence: number;
  /** Velocity of fingertip in paper units per second */
  velocity: number;
  /** Active key under fingertip, if any */
  hoveredKeyId: string | null;
  /** Reason/diagnostic note for current contact state */
  reason: string;
}

export interface KeyboardModifiers {
  shift: boolean;
  capsLock: boolean;
  symbol: boolean;
}

export interface CalibrationProfile {
  version: number;
  savedAt: string;
  paperAspectRatio: number;
  keys: KeyRegion[];
}

export interface DiagnosticsSnapshot {
  cameraFps: number;
  processingFps: number;
  avgProcessingMs: number;
  paperStatus: string;
  paperConfidence: number;
  detectedKeyCount: number;
  handStatus: string;
  touchConfidence: number;
  visionBackend: string;
  handBackend: string;
}

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}
