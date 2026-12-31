import type { Key } from '../keyboard/keys';
import type { PaperLock } from '../vision/paper';
import { projectPoint } from '../core/homography';

export interface StageLayout {
  /** CSS pixels of the stage element. */
  width: number;
  height: number;
  /** Object-fit cover mapping from video normalized coords to stage CSS px. */
  scale: number;
  offsetX: number;
  offsetY: number;
  videoWidth: number;
  videoHeight: number;
}

export function computeStageLayout(
  stageWidth: number,
  stageHeight: number,
  videoWidth: number,
  videoHeight: number,
): StageLayout {
  const vw = videoWidth || 1280;
  const vh = videoHeight || 720;
  const scale = Math.max(stageWidth / vw, stageHeight / vh);
  return {
    width: stageWidth,
    height: stageHeight,
    scale,
    offsetX: (stageWidth - vw * scale) / 2,
    offsetY: (stageHeight - vh * scale) / 2,
    videoWidth: vw,
    videoHeight: vh,
  };
}

/** Frame normalized point to CSS pixels inside the stage. */
export function toStage(layout: StageLayout, x: number, y: number): { x: number; y: number } {
  return {
    x: x * layout.videoWidth * layout.scale + layout.offsetX,
    y: y * layout.videoHeight * layout.scale + layout.offsetY,
  };
}

/** CSS pixels inside the stage back to frame normalized coordinates. */
export function toFrame(layout: StageLayout, x: number, y: number): { x: number; y: number } {
  return {
    x: (x - layout.offsetX) / (layout.videoWidth * layout.scale),
    y: (y - layout.offsetY) / (layout.videoHeight * layout.scale),
  };
}

export function paperToStage(
  layout: StageLayout,
  lock: PaperLock,
  x: number,
  y: number,
): { x: number; y: number } | null {
  const frame = projectPoint(lock.paperToFrame, { x, y });
  if (!frame) return null;
  return toStage(layout, frame.x, frame.y);
}

export interface OverlayState {
  layout: StageLayout;
  lock: PaperLock | null;
  keys: readonly Key[];
  labels: readonly string[];
  activeKeyId: string | null;
  finger: { x: number; y: number } | null;
  contact: number;
  mode: 'hand' | 'screen';
  showKeys: boolean;
  cornerTaps: { x: number; y: number }[];
  fixMode?: boolean;
}

const ACCENT = '#4c82a3';
const WARN = '#d49b42';
const PAPER_LINE = 'rgba(120, 196, 255, 0.75)';

export function drawOverlay(canvas: HTMLCanvasElement, state: OverlayState): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const targetW = Math.round(state.layout.width * dpr);
  const targetH = Math.round(state.layout.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, state.layout.width, state.layout.height);

  const { layout, lock } = state;

  if (lock) {
    const corners = lock.corners.map((c) => toStage(layout, c.x, c.y));
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
    ctx.closePath();
    ctx.strokeStyle = lock.manual ? 'rgba(200, 220, 240, 0.55)' : PAPER_LINE;
    ctx.lineWidth = 1.5;
    ctx.setLineDash(lock.confidence > 0.5 ? [] : [6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (state.showKeys && state.keys.length > 0) {
      ctx.font =
        '600 11px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';

      state.keys.forEach((key, index) => {
        const topLeft = paperToStage(layout, lock, key.x, key.y);
        const bottomRight = paperToStage(layout, lock, key.x + key.w, key.y + key.h);
        if (!topLeft || !bottomRight) return;

        const x = topLeft.x;
        const y = topLeft.y;
        const w = bottomRight.x - topLeft.x;
        const h = bottomRight.y - topLeft.y;
        const active = state.activeKeyId === key.id;
        const flagged = key.flagged === true;
        const dim = state.fixMode === true && !flagged;

        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.strokeStyle = active ? ACCENT : flagged ? WARN : 'rgba(76, 130, 163, 0.85)';
        ctx.lineWidth = active ? 2.5 : flagged ? 2 : 1.2;
        ctx.globalAlpha = dim ? 0.35 : 1;
        ctx.stroke();

        if (active) {
          ctx.fillStyle = 'rgba(76, 130, 163, 0.3)';
          ctx.fill();
        } else if (flagged) {
          ctx.fillStyle = 'rgba(212, 155, 66, 0.16)';
          ctx.fill();
        }

        const label = state.labels[index] ?? key.label;
        if (label) {
          // small tag in the corner, so it does not sit on the drawn character
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.strokeText(label, x + 4, y + 3);
          ctx.fillStyle = flagged ? '#7a4a08' : '#16323f';
          ctx.fillText(label, x + 4, y + 3);
        }
        ctx.globalAlpha = 1;
      });
    }
  }

  if (state.cornerTaps.length > 0) {
    ctx.fillStyle = ACCENT;
    for (const tap of state.cornerTaps) {
      const p = toStage(layout, tap.x, tap.y);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (state.finger) {
    const p = toStage(layout, state.finger.x, state.finger.y);
    const touching = state.contact >= 0.6;
    ctx.beginPath();
    ctx.arc(p.x, p.y, touching ? 14 : 9, 0, Math.PI * 2);
    ctx.strokeStyle = touching ? ACCENT : 'rgba(236, 242, 248, 0.8)';
    ctx.lineWidth = touching ? 2.5 : 1.5;
    ctx.stroke();
    if (touching) {
      ctx.fillStyle = 'rgba(76, 130, 163, 0.3)';
      ctx.fill();
    }
  }
}
