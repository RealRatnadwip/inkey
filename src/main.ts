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
      demo: () => Promise<void>;
      labels: () => string[];
      save: () => void;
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
  demo: () => app.startDemo(),
  labels: () => app.keys.map((key) => (key.kind === 'char' ? key.label : key.kind)),
  setMode: (mode) => {
    app.mode = mode;
  },
  save: () => app.saveAndUse(),
};
