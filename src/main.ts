import './styles/main.css';
import { InkeyApp } from './app';
import { hitTest } from './keyboard/keys';

const app = new InkeyApp();

declare global {
  interface Window {
    __inkey?: {
      state: () => Record<string, unknown>;
      tapPaper: (x: number, y: number) => string | null;
      labelAll: (labels: string[]) => void;
      scan: () => Promise<void>;
      start: () => Promise<void>;
      setMode: (mode: 'hand' | 'screen') => void;
      screenOf: (x: number, y: number) => { x: number; y: number } | null;
      save: () => void;
      screenOf: (x: number, y: number) => { x: number; y: number } | null;
    };
  }
}

window.__inkey = {
  state: () => ({
    phase: app.phase,
    mode: app.mode,
    locked: app.lock !== null,
    manual: app.lock?.manual ?? false,
    corners: app.lock?.corners ?? null,
    keys: app.keys.map((key) => ({
      id: key.id,
      label: key.label,
      kind: key.kind,
      x: key.x,
      y: key.y,
      w: key.w,
      h: key.h,
    })),
    text: document.querySelector<HTMLTextAreaElement>('#text')?.value ?? '',
    contact: app.contact,
    fps: app.fps,
    paperMs: app.paperMs,
    paperHz: app.paperHz,
    status: document.getElementById('status')?.textContent ?? '',
  }),
  tapPaper: (x, y) => {
    const key = hitTest(x, y, app.keys);
    if (!key) return null;
    app.tapPaper(x, y);
    return key.label || key.kind;
  },
  labelAll: (labels) => {
    labels.forEach((label, index) => app.setLabel(index, label));
    app.saveAndUse();
  },
  scan: () => app.scanSheet(),
  start: () => app.startCamera(),
  screenOf: (x, y) => app.screenOf(x, y),
  setMode: (mode) => {
    app.mode = mode;
  },
  save: () => app.saveAndUse(),
  screenOf: (x: number, y: number) => app.screenOf(x, y),
};
