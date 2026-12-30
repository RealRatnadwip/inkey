export class CameraError extends Error {
  readonly hint: string;

  constructor(message: string, hint: string) {
    super(message);
    this.name = 'CameraError';
    this.hint = hint;
  }
}

export class Camera {
  private readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  onLost: (() => void) | null = null;

  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  static supported(): boolean {
    return Boolean(navigator.mediaDevices?.getUserMedia);
  }

  get running(): boolean {
    return this.stream !== null;
  }

  async start(deviceId?: string): Promise<void> {
    if (!window.isSecureContext) {
      throw new CameraError(
        'Camera needs HTTPS',
        'Browsers only hand out the camera on https:// or localhost.',
      );
    }
    if (!Camera.supported()) {
      throw new CameraError(
        'This browser has no camera API',
        'Try Chrome on Android or Safari on iOS.',
      );
    }

    this.stop();

    const constraints: MediaStreamConstraints = {
      audio: false,
      video: deviceId
        ? { deviceId: { exact: deviceId } }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
    };

    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new CameraError(
          'Camera permission was refused',
          'Allow camera access for this site in the browser settings, then reload.',
        );
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw new CameraError(
          'No usable camera',
          'This device reported no back camera. Try another device.',
        );
      }
      if (name === 'NotReadableError') {
        throw new CameraError(
          'Camera is busy',
          'Another app is holding the camera. Close it and try again.',
        );
      }
      throw new CameraError(
        'Camera did not start',
        error instanceof Error ? error.message : String(error),
      );
    }

    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.playsInline = true;

    await new Promise<void>((resolve) => {
      if (this.video.readyState >= 2) {
        resolve();
        return;
      }
      const onReady = () => {
        this.video.removeEventListener('loadeddata', onReady);
        resolve();
      };
      this.video.addEventListener('loadeddata', onReady);
    });

    await this.video.play().catch(() => undefined);

    const track = this.stream.getVideoTracks()[0];
    track?.addEventListener('ended', () => {
      this.stream = null;
      this.onLost?.();
    });
  }

  stop(): void {
    if (!this.stream) return;
    for (const track of this.stream.getTracks()) track.stop();
    this.stream = null;
    this.video.srcObject = null;
  }

  async listDevices(): Promise<MediaDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((device) => device.kind === 'videoinput');
  }
}
