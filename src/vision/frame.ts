/** Reads a downscaled grayscale copy of the video into a reused buffer. */
export class FrameSampler {
  readonly width: number;
  readonly height: number;
  readonly gray: Uint8Array;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.gray = new Uint8Array(width * height);
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  capture(source: CanvasImageSource, sourceWidth = 0, sourceHeight = 0): boolean {
    if (!this.ctx) return false;
    if (source instanceof HTMLVideoElement && (source.readyState < 2 || source.videoWidth === 0)) {
      return false;
    }
    if (sourceWidth === 0 || sourceHeight === 0) return false;
    this.ctx.drawImage(source, 0, 0, this.width, this.height);
    const data = this.ctx.getImageData(0, 0, this.width, this.height).data;
    const gray = this.gray;
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
      gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
    }
    return true;
  }

  /** Mean luma in a disc, in normalized frame coordinates. */
  meanLuma(nx: number, ny: number, radiusPx = 5): number {
    const cx = Math.round(nx * (this.width - 1));
    const cy = Math.round(ny * (this.height - 1));
    const r = Math.max(1, Math.round(radiusPx));
    let sum = 0;
    let count = 0;
    for (let y = cy - r; y <= cy + r; y++) {
      if (y < 0 || y >= this.height) continue;
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || x >= this.width) continue;
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r * r) continue;
        sum += this.gray[y * this.width + x];
        count += 1;
      }
    }
    return count > 0 ? sum / count : 0;
  }
}
