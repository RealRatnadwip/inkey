import type { DiagnosticsSnapshot } from '../types';

export class PerformanceMonitor {
  private renderTimestamps: number[] = [];
  private procTimestamps: number[] = [];
  private procDurationsMs: number[] = [];
  private readonly windowMs = 1500;

  recordRenderFrame(nowMs: number): void {
    this.renderTimestamps.push(nowMs);
    this.prune(this.renderTimestamps, nowMs);
  }

  recordProcessingFrame(nowMs: number, durationMs: number): void {
    this.procTimestamps.push(nowMs);
    this.prune(this.procTimestamps, nowMs);

    this.procDurationsMs.push(durationMs);
    if (this.procDurationsMs.length > 24) {
      this.procDurationsMs.shift();
    }
  }

  getRecommendedIntervalMs(): number {
    const avg = this.getAverageProcessingMs();
    // Target ~18-22 FPS when fast, back off gracefully on slower mobile devices
    if (avg > 90) return 110;
    if (avg > 55) return 75;
    return 45;
  }

  getCameraFps(): number {
    return this.computeFps(this.renderTimestamps);
  }

  getProcessingFps(): number {
    return this.computeFps(this.procTimestamps);
  }

  getAverageProcessingMs(): number {
    if (this.procDurationsMs.length === 0) return 0;
    const sum = this.procDurationsMs.reduce((acc, v) => acc + v, 0);
    return sum / this.procDurationsMs.length;
  }

  buildSnapshot(extra: {
    paperStatus: string;
    paperConfidence: number;
    detectedKeyCount: number;
    handStatus: string;
    touchConfidence: number;
    visionBackend: string;
    handBackend: string;
  }): DiagnosticsSnapshot {
    return {
      cameraFps: Math.round(this.getCameraFps()),
      processingFps: Math.round(this.getProcessingFps()),
      avgProcessingMs: Math.round(this.getAverageProcessingMs()),
      ...extra,
    };
  }

  private prune(list: number[], nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    while (list.length > 0 && list[0] < cutoff) {
      list.shift();
    }
  }

  private computeFps(list: number[]): number {
    if (list.length < 2) return 0;
    const spanSec = (list[list.length - 1] - list[0]) / 1000;
    if (spanSec <= 0.05) return 0;
    return (list.length - 1) / spanSec;
  }
}
