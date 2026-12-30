import type { CameraDeviceInfo } from '../types';

export type CameraErrorCode =
  | 'unsupported'
  | 'permission-denied'
  | 'not-found'
  | 'in-use'
  | 'disconnected'
  | 'unknown';

export class CameraError extends Error {
  readonly code: CameraErrorCode;

  constructor(code: CameraErrorCode, message: string) {
    super(message);
    this.name = 'CameraError';
    this.code = code;
  }
}

export interface CameraManagerCallbacks {
  onDisconnected?: () => void;
}

export class CameraManager {
  private stream: MediaStream | null = null;
  private readonly video: HTMLVideoElement;
  private readonly callbacks: CameraManagerCallbacks;
  private activeDeviceId: string | null = null;

  constructor(video: HTMLVideoElement, callbacks: CameraManagerCallbacks = {}) {
    this.video = video;
    this.callbacks = callbacks;
  }

  static isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices) &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    );
  }

  async start(deviceId?: string): Promise<MediaStream> {
    if (!CameraManager.isSupported()) {
      throw new CameraError(
        'unsupported',
        'Camera API (navigator.mediaDevices.getUserMedia) is not supported in this browser.',
      );
    }

    this.stop();

    const videoConstraints: MediaTrackConstraints = deviceId
      ? {
          deviceId: { exact: deviceId },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        }
      : {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 960 },
        };

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      });

      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      if (track) {
        this.activeDeviceId = track.getSettings().deviceId ?? deviceId ?? null;
        track.addEventListener('ended', this.handleTrackEnded);
      }

      this.video.srcObject = stream;
      await this.video.play();

      return stream;
    } catch (err) {
      throw this.mapGetUserMediaError(err);
    }
  }

  stop(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.removeEventListener('ended', this.handleTrackEnded);
        track.stop();
      }
      this.stream = null;
    }
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
  }

  isActive(): boolean {
    return (
      this.stream !== null &&
      this.stream.getVideoTracks().some((t) => t.readyState === 'live')
    );
  }

  getActiveDeviceId(): string | null {
    return this.activeDeviceId;
  }

  async listVideoDevices(): Promise<CameraDeviceInfo[]> {
    if (!CameraManager.isSupported() || !navigator.mediaDevices.enumerateDevices) {
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }));
    } catch {
      return [];
    }
  }

  private handleTrackEnded = (): void => {
    this.stop();
    this.callbacks.onDisconnected?.();
  };

  private mapGetUserMediaError(err: unknown): CameraError {
    if (err instanceof CameraError) return err;
    if (err instanceof DOMException) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        return new CameraError(
          'permission-denied',
          'Camera permission was denied. Allow camera access in your browser settings and try again.',
        );
      }
      if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        return new CameraError(
          'not-found',
          'No camera device was found on this device.',
        );
      }
      if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
        return new CameraError(
          'in-use',
          'Camera is currently in use by another application.',
        );
      }
      if (err.name === 'OverconstrainedError') {
        return new CameraError(
          'not-found',
          'Requested camera is unavailable. Try selecting another camera.',
        );
      }
    }
    const message = err instanceof Error ? err.message : 'Unable to start camera.';
    return new CameraError('unknown', message);
  }
}
