import { Camera, CameraError } from './camera';
import { Editor } from './editor';
import {
  Keyboard,
  displayLabel,
  SPECIAL_LABELS,
  hitTest,
  parseLabel,
  type Key,
} from './keyboard/keys';
import { TapGate, contactScore } from './input/contact';
import { applyLayout, findMatchingLayout, saveLayout } from './store';
import { FrameSampler } from './vision/frame';
import { PaperTracker, type PaperLock } from './vision/paper';
import { extractDrawnKeys } from './vision/layout';
import { warpPaper } from './vision/warp';
import { HandTracker } from './vision/hand';
import {
  computeStageLayout,
  drawOverlay,
  toFrame,
  type StageLayout,
} from './ui/overlay';
import { projectPoint } from './core/homography';
import { clamp } from './core/geometry';
import { renderLabels, renderMenu, renderSetup } from './ui/panels';

const PROC_W = 160;
const PROC_H = 120;
const SCAN_W = 960;
const SCAN_H = 720;
const PAPER_INTERVAL_MS = 80;
const A4_W = 384;
const A4_H = 543;

export type Phase = 'idle' | 'searching' | 'ready' | 'labelling';
export type InputMode = 'hand' | 'screen';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

export class InkeyApp {
  private readonly stage = el<HTMLDivElement>('stage');
  private readonly video = el<HTMLVideoElement>('video');
  private readonly overlay = el<HTMLCanvasElement>('overlay');
  private readonly hint = el<HTMLDivElement>('hint');
  private readonly status = el<HTMLSpanElement>('status');
  private readonly dock = el<HTMLElement>('dock');
  private readonly textarea = el<HTMLTextAreaElement>('text');
  private readonly counts = el<HTMLSpanElement>('counts');
  private readonly sheet = el<HTMLElement>('sheet');
  private readonly sheetTitle = el<HTMLElement>('sheet-title');
  private readonly sheetBody = el<HTMLDivElement>('sheet-body');
  private readonly toastEl = el<HTMLDivElement>('toast');

  readonly camera: Camera;
  private readonly editor: Editor;
  private readonly keyboard = new Keyboard();
  private readonly paper = new PaperTracker();
  private readonly hand = new HandTracker();
  private readonly tapGate = new TapGate();
  private readonly sampler = new FrameSampler(PROC_W, PROC_H);
  private readonly scanSampler = new FrameSampler(SCAN_W, SCAN_H);

  phase: Phase = 'idle';
  mode: InputMode = 'hand';
  sensitivity = 0.6;
  keys: Key[] = [];
  lock: PaperLock | null = null;
  activeKeyId: string | null = null;
  contact = 0;

  private collectingCorners: { x: number; y: number }[] = [];
  private paperTimer: number | null = null;
  private rafId: number | null = null;
  private toastTimer: number | null = null;
  private lastPaperAt = 0;
  private frames = 0;
  fps = 0;
  paperMs = 0;
  paperHz = 0;
  private paperTicks = 0;
  private paperWindowStart = 0;
  private fpsWindowStart = 0;
  private wakeLock: WakeLockSentinel | null = null;

  constructor() {
    this.camera = new Camera(this.video);
    this.editor = new Editor(this.textarea, (stats) => {
      this.counts.textContent = `${stats.characters} chars`;
    });

    this.camera.onLost = () => {
      this.stopLoops();
      this.setStatus('Camera lost');
      this.showHint('The camera stream ended. Start it again from the menu.');
    };

    el<HTMLButtonElement>('btn-menu').addEventListener('click', () => this.openMenu());
    el<HTMLButtonElement>('btn-close-sheet').addEventListener('click', () => this.closeSheet());
    el<HTMLButtonElement>('btn-copy').addEventListener('click', () => void this.copy());
    el<HTMLButtonElement>('btn-clear').addEventListener('click', () => this.editor.clear());

    this.stage.addEventListener('pointerdown', (event) => this.onStagePointer(event));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stopLoops();
      else if (this.camera.running) this.startLoops();
    });

    this.openSetup();
    this.render();

    if (!window.isSecureContext) {
      this.setStatus('HTTPS needed');
      this.showHint('Camera access needs https:// or localhost.');
    }
  }

  // ---- camera and loops -------------------------------------------------

  async startCamera(): Promise<void> {
    this.setStatus('Starting camera');
    try {
      await this.camera.start();
    } catch (error) {
      const message =
        error instanceof CameraError ? `${error.message}. ${error.hint}` : String(error);
      this.setStatus('Camera error');
      this.showHint(message);
      return;
    }

    this.dock.hidden = false;
    this.phase = 'searching';
    this.startLoops();
    this.closeSheet();
    this.requestWakeLock();
    this.setStatus('Point at your sheet');

    if (this.mode === 'hand' && !this.hand.ready) {
      void this.hand
        .load()
        .then(() => this.setStatus('Point at your sheet'))
        .catch(() => {
          this.mode = 'screen';
          this.toast('Hand model failed to load, using screen taps');
          this.setStatus('Screen taps');
        });
    }
  }

  private startLoops(): void {
    this.stopLoops();
    this.fpsWindowStart = performance.now();
    this.paperWindowStart = performance.now();
    this.frames = 0;
    this.paperTimer = window.setInterval(() => this.paperTick(), PAPER_INTERVAL_MS);
    const tick = (now: number) => {
      this.frameTick(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoops(): void {
    if (this.paperTimer !== null) window.clearInterval(this.paperTimer);
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.paperTimer = null;
    this.rafId = null;
  }

  private paperTick(): void {
    if (!this.camera.running) return;
    const started = performance.now();
    if (!this.sampler.capture(this.video)) return;
    const now = performance.now();
    const lock = this.paper.detect(this.sampler.gray, PROC_W, PROC_H, now);
    this.lastPaperAt = now;
    this.lock = lock;

    const cost = performance.now() - started;
    this.paperMs = this.paperMs === 0 ? cost : this.paperMs * 0.85 + cost * 0.15;
    this.paperTicks += 1;
    if (now - this.paperWindowStart > 1000) {
      this.paperHz = Math.round((this.paperTicks * 1000) / (now - this.paperWindowStart));
      this.paperTicks = 0;
      this.paperWindowStart = now;
    }

    if (!lock && this.phase === 'ready') {
      this.activeKeyId = null;
    }
    if (lock && this.phase === 'searching') {
      this.setStatus('Sheet found, scan it');
    }
  }

  private frameTick(now: number): void {
    this.frames += 1;
    if (now - this.fpsWindowStart > 500) {
      this.fps = Math.round((this.frames * 1000) / (now - this.fpsWindowStart));
      this.frames = 0;
      this.fpsWindowStart = now;
    }

    let finger: { x: number; y: number } | null = null;
    let score = 0;
    let keyId: string | null = null;

    if (this.phase === 'ready' && this.lock) {
      if (this.mode === 'hand' && this.hand.ready) {
        const frame = this.hand.detect(this.video, now);
        if (frame.present && frame.tip) {
          finger = { x: frame.tip.x, y: frame.tip.y };
          const paperPoint = projectPoint(this.lock.frameToPaper, frame.tip);
          if (paperPoint) {
            const key = hitTest(paperPoint.x, paperPoint.y, this.keys);
            keyId = key?.id ?? null;
            const shadow = key ? this.shadowFor(frame.tip, key) : null;
            score = contactScore({
              present: true,
              extension: frame.extension,
              tipZ: frame.tipZ,
              mcpZ: frame.mcpZ,
              size: frame.size,
              shadow,
              overKey: key !== null,
            });
          }
        }
      }

      const active = keyId ? this.keys.find((k) => k.id === keyId) ?? null : null;
      const repeatable =
        active?.kind === 'backspace' || active?.kind === 'space' || active?.kind === 'enter';
      const tap = this.tapGate.update(keyId, score, now, repeatable);
      this.contact = score;
      this.activeKeyId = keyId;
      if (tap) {
        const key = this.keys.find((k) => k.id === tap.keyId);
        if (key) this.press(key);
      }
    } else {
      this.contact = 0;
      this.tapGate.reset();
    }

    this.render(finger);
  }

  private shadowFor(tip: { x: number; y: number }, key: Key): number | null {
    if (performance.now() - this.lastPaperAt > 400) return null;
    const luma = this.sampler.meanLuma(tip.x, tip.y, 6);
    if (luma <= 0) return null;
    return clamp((key.brightness - luma) / 45, 0, 1);
  }

  // ---- sheet scanning and labels ---------------------------------------

  async scanSheet(): Promise<void> {
    if (!this.camera.running) {
      this.toast('Start the camera first');
      return;
    }
    if (!this.lock) {
      this.toast('No sheet in view yet');
      return;
    }
    if (!this.scanSampler.capture(this.video)) {
      this.toast('Could not read a frame');
      return;
    }

    const warped = new Uint8Array(A4_W * A4_H);
    warpPaper(
      this.scanSampler.gray,
      SCAN_W,
      SCAN_H,
      this.lock.paperToFrame,
      A4_W,
      A4_H,
      warped,
    );

    const found = extractDrawnKeys(warped, A4_W, A4_H);
    if (found.length === 0) {
      this.toast('No closed boxes found. Draw them with clear outlines.');
      return;
    }

    const fresh: Key[] = found.map((key) => ({ ...key, label: '', kind: 'char' }));
    const matched = findMatchingLayout(fresh);
    if (matched) {
      this.keys = applyLayout(fresh, matched);
      this.finishScan(`${fresh.length} keys, labels restored`);
      return;
    }

    this.keys = fresh;
    this.phase = 'labelling';
    this.openLabels();
  }

  private finishScan(message: string): void {
    this.phase = 'ready';
    this.tapGate.reset();
    this.closeSheet();
    this.setStatus('Ready');
    this.toast(message);
    this.render();
  }

  setLabel(index: number, raw: string): void {
    const key = this.keys[index];
    if (!key) return;
    const parsed = parseLabel(raw);
    key.label = parsed.label;
    key.kind = parsed.kind;
    this.render();
  }

  setKind(index: number, kind: Key['kind']): void {
    const key = this.keys[index];
    if (!key) return;
    key.kind = kind;
    if (kind === 'char') {
      if (key.label === '' || /^[A-Z][a-z]+$/.test(key.label)) key.label = '';
    } else {
      key.label = SPECIAL_LABELS[kind];
    }
    this.render();
  }

  saveAndUse(): void {
    if (this.keys.length === 0) return;
    saveLayout(this.keys);
    this.finishScan(`${this.keys.length} keys saved`);
  }

  // ---- typing -----------------------------------------------------------

  private press(key: Key): void {
    const action = this.keyboard.press(key);
    if (action.insert) this.editor.insert(action.insert);
    if (action.delete) this.editor.deleteBack(action.delete);
    if (action.insert || action.delete) this.flash();
    if (action.modifiersChanged) this.render();
  }

  private flash(): void {
    this.stage.classList.add('flash');
    window.setTimeout(() => this.stage.classList.remove('flash'), 90);
  }

  /** Types the key under a point in paper space. Used by screen taps and tests. */
  /** Where a point in paper space currently sits on screen, in CSS pixels. */
  screenOf(x: number, y: number): { x: number; y: number } | null {
    if (!this.lock) return null;
    const frame = projectPoint(this.lock.paperToFrame, { x, y });
    if (!frame) return null;
    const layout = this.stageLayout();
    const rect = this.stage.getBoundingClientRect();
    return {
      x: frame.x * layout.videoWidth * layout.scale + layout.offsetX + rect.left,
      y: frame.y * layout.videoHeight * layout.scale + layout.offsetY + rect.top,
    };
  }

  tapPaper(x: number, y: number): Key | null {
    const key = hitTest(x, y, this.keys);
    if (key) this.press(key);
    return key;
  }

  private async copy(): Promise<void> {
    const ok = await this.editor.copy();
    this.toast(ok ? 'Copied' : 'Nothing to copy');
  }

  // ---- pointer input ----------------------------------------------------

  private onStagePointer(event: PointerEvent): void {
    const rect = this.stage.getBoundingClientRect();
    const layout = this.stageLayout();
    const frame = toFrame(layout, event.clientX - rect.left, event.clientY - rect.top);

    if (this.awaitingCorners) {
      this.collectingCorners.push(frame);
      if (this.collectingCorners.length === 4) {
        const lock = this.paper.setManual(
          this.collectingCorners as unknown as [
            { x: number; y: number },
            { x: number; y: number },
            { x: number; y: number },
            { x: number; y: number },
          ],
          performance.now(),
        );
        this.collectingCorners = [];
        this.awaitingCorners = false;
        if (lock) {
          this.lock = lock;
          this.phase = 'searching';
          this.setStatus('Sheet set, scan it');
          this.toast('Corners set');
        }
      }
      this.render();
      return;
    }

    if (this.phase !== 'ready' || !this.lock) return;
    if (this.mode !== 'screen') return;

    const paperPoint = projectPoint(this.lock.frameToPaper, frame);
    if (!paperPoint) return;
    const key = hitTest(paperPoint.x, paperPoint.y, this.keys);
    if (key) this.press(key);
  }

  awaitingCorners = false;

  startCornerPick(): void {
    this.awaitingCorners = true;
    this.collectingCorners = [];
    this.closeSheet();
    this.showHint('Tap the four corners of the sheet, starting anywhere.');
    this.setStatus('Tap 4 corners');
  }

  // ---- rendering --------------------------------------------------------

  private stageLayout(): StageLayout {
    const rect = this.stage.getBoundingClientRect();
    return computeStageLayout(
      rect.width,
      rect.height,
      this.video.videoWidth,
      this.video.videoHeight,
    );
  }

  render(finger?: { x: number; y: number } | null): void {
    const layout = this.stageLayout();
    const labels = this.keys.map((key, index) => {
      const label = displayLabel(key, this.keyboard.mods);
      return label || String(index + 1);
    });
    drawOverlay(this.overlay, {
      layout,
      lock: this.lock,
      keys: this.keys,
      labels,
      activeKeyId: this.activeKeyId,
      finger: finger ?? null,
      contact: this.contact,
      mode: this.mode,
      showKeys: this.phase === 'ready' || this.phase === 'labelling',
      cornerTaps: this.collectingCorners,
    });
  }

  // ---- panels -----------------------------------------------------------

  openSetup(): void {
    this.sheetTitle.textContent = 'Set up';
    this.sheetBody.replaceChildren(
      renderSetup({
        mode: this.mode,
        hasCamera: this.camera.running,
        onStart: () => void this.startCamera(),
        onScan: () => void this.scanSheet(),
        onCorners: () => this.startCornerPick(),
        onMode: (mode) => {
          this.mode = mode;
          this.setStatus(mode === 'hand' ? 'Finger tracking' : 'Screen taps');
          this.openSetup();
        },
      }),
    );
    this.sheet.hidden = false;
  }

  openLabels(): void {
    this.sheetTitle.textContent = 'Label the keys';
    this.sheetBody.replaceChildren(
      renderLabels({
        keys: this.keys,
        onLabel: (index, value) => this.setLabel(index, value),
        onKind: (index, kind) => this.setKind(index, kind),
        onDone: () => this.saveAndUse(),
      }),
    );
    this.sheet.hidden = false;
  }

  openMenu(): void {
    this.sheetTitle.textContent = 'Menu';
    this.sheetBody.replaceChildren(
      renderMenu({
        mode: this.mode,
        sensitivity: this.sensitivity,
        fps: this.fps,
        paperMs: this.paperMs,
        paperHz: this.paperHz,
        contact: this.contact,
        keys: this.keys.length,
        paper: this.lock ? (this.lock.manual ? 'set by taps' : 'tracked') : 'not found',
        hand: this.hand.ready ? this.hand.backend : this.hand.error ? 'failed' : 'loading',
        onSensitivity: (value) => {
          this.sensitivity = value;
          this.tapGate.configure({ enter: value, exit: Math.max(0.2, value - 0.15) });
        },
        onMode: (mode) => {
          this.mode = mode;
          if (mode === 'hand' && !this.hand.ready && !this.hand.error) {
            void this.hand.load().catch(() => {
              this.mode = 'screen';
            });
          }
          this.openMenu();
        },
        onSetup: () => this.openSetup(),
        onRescan: () => void this.scanSheet(),
        onCorners: () => this.startCornerPick(),
      }),
    );
    this.sheet.hidden = false;
  }

  closeSheet(): void {
    this.sheet.hidden = true;
    if (this.phase === 'labelling') {
      const labelled = this.keys.some((key) => key.kind !== 'char' || key.label.length > 0);
      if (!labelled) {
        this.keys = [];
        this.phase = 'searching';
        this.setStatus('Point at your sheet');
      }
    }
  }

  setStatus(text: string): void {
    this.status.textContent = text;
  }

  showHint(text: string): void {
    this.hint.textContent = text;
    this.hint.hidden = false;
  }

  hideHint(): void {
    this.hint.hidden = true;
  }

  toast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
    }, 2200);
  }

  private async requestWakeLock(): Promise<void> {
    try {
      const wakeLock = (
        navigator as unknown as {
          wakeLock?: { request(kind: string): Promise<WakeLockSentinel> };
        }
      ).wakeLock;
      if (wakeLock && !this.wakeLock) {
        this.wakeLock = await wakeLock.request('screen');
      }
    } catch {
      // not supported, no matter
    }
  }
}
