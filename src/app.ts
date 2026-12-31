import { Camera, CameraError } from './camera';
import { Editor } from './editor';
import {
  Keyboard,
  SPECIAL_LABELS,
  displayLabel,
  hitTest,
  parseLabel,
  type Key,
} from './keyboard/keys';
import { TapGate, contactScore } from './input/contact';
import { applyLayout, findMatchingLayout, saveLayout } from './store';
import { FrameSampler } from './vision/frame';
import { PaperTracker, type PaperLock } from './vision/paper';
import { buildInkMask, glyphCropFromGray, groupKeys, paperLevelOf, removeRules, type KeyBox } from './vision/glyphs';
import { Recognizer, readKey } from './vision/recognize';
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
import { renderFixer, renderLabels, renderMenu, renderSetup } from './ui/panels';
import {
  clearSamples as clearStoredSamples,
  countSamples,
  exportSamples as exportStoredSamples,
  recordSample,
  sheetIdFor,
} from './learn/samples';
import { loadSettings, saveSettings, type Settings } from './settings';
import type { Pt } from './core/homography';

const PROC_W = 160;
const PROC_H = 120;
const SCAN_W = 960;
const SCAN_H = 720;
const A4_W = 384;
const A4_H = 543;

export type Phase = 'idle' | 'searching' | 'ready';
export type InputMode = 'hand' | 'screen';

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

interface ScanResult {
  keys: Key[];
  score: number;
  corners: [Pt, Pt, Pt, Pt];
  /** The 28x28 crop behind each key, in the same order, for the sample store. */
  crops: (Uint8Array | null)[];
}

export class InkeyApp {
  private readonly stage = el<HTMLDivElement>('stage');
  private readonly video = el<HTMLVideoElement>('video');
  private readonly overlay = el<HTMLCanvasElement>('overlay');
  private readonly hint = el<HTMLDivElement>('hint');
  private readonly status = el<HTMLSpanElement>('status');
  private readonly btnFix = el<HTMLButtonElement>('btn-fix');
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
  demo = false;
  fixMode = false;
  recognizer: Recognizer | null = null;
  lastScan: { keys: number; read: number; flagged: number } | null = null;
  private readerLoading: Promise<Recognizer | null> | null = null;
  private settings: Settings = loadSettings();
  private sampleCount = 0;
  /** Crops of the current sheet, keyed by key id, so a hand label can be saved. */
  private cropsByKey = new Map<string, Uint8Array | null>();
  private sheetId = 'sheet';

  private source: CanvasImageSource = this.video;
  private sourceWidth = 0;
  private sourceHeight = 0;
  private demoCanvas: HTMLCanvasElement | null = null;

  private collectingCorners: Pt[] = [];
  private paperTimer: number | null = null;
  private rafId: number | null = null;
  private toastTimer: number | null = null;
  private lastPaperAt = 0;
  private frames = 0;
  private fps = 0;
  private fpsWindowStart = 0;
  private wakeLock: WakeLockSentinel | null = null;
  private lastFinger: { x: number; y: number } | null = null;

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
    this.btnFix.addEventListener('click', () => this.toggleFixMode());

    this.stage.addEventListener('pointerdown', (event) => this.onStagePointer(event));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stopLoops();
      else if (this.camera.running || this.demo) this.startLoops();
    });

    this.openSetup();
    this.render();
    void countSamples().then((total) => {
      this.sampleCount = total;
    });

    if (!window.isSecureContext) {
      this.setStatus('HTTPS needed');
      this.showHint('Camera access needs https:// or localhost.');
    }
  }

  // ---- sources ----------------------------------------------------------

  private sourceReady(): boolean {
    if (this.demo) return this.demoCanvas !== null;
    return this.camera.running && this.video.readyState >= 2;
  }

  private syncSourceSize(): void {
    if (this.demo && this.demoCanvas) {
      this.sourceWidth = this.demoCanvas.width;
      this.sourceHeight = this.demoCanvas.height;
      return;
    }
    this.sourceWidth = this.video.videoWidth;
    this.sourceHeight = this.video.videoHeight;
  }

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

    this.exitDemo();
    this.dock.hidden = false;
    this.phase = 'searching';
    this.startLoops();
    this.closeSheet();
    this.requestWakeLock();
    this.syncSourceSize();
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

  /** Loads the bundled photo of a real sheet and runs the normal pipeline on it. */
  async startDemo(): Promise<void> {
    const image = new Image();
    image.src = '/demo-sheet.jpg';
    try {
      await image.decode();
    } catch {
      this.toast('Demo sheet did not load');
      return;
    }

    this.camera.stop();
    this.demo = true;
    this.mode = 'screen';
    this.phase = 'searching';
    this.keys = [];
    this.lock = null;
    this.paper.reset();

    const canvas = this.demoCanvas ?? document.createElement('canvas');
    canvas.className = 'video';
    const scale = Math.min(1, 1400 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (!this.demoCanvas) {
      this.demoCanvas = canvas;
      this.stage.insertBefore(canvas, this.overlay);
    }
    this.video.hidden = true;
    this.source = canvas;
    this.syncSourceSize();

    this.dock.hidden = false;
    this.closeSheet();
    this.startLoops();
    this.setStatus('Demo sheet, not the camera');
    this.showHint('Demo sheet. Tap a key on the screen to type.');
    window.setTimeout(() => this.hideHint(), 2600);
  }

  private exitDemo(): void {
    if (!this.demo) return;
    this.demo = false;
    this.source = this.video;
    this.video.hidden = false;
    if (this.demoCanvas) {
      this.demoCanvas.remove();
      this.demoCanvas = null;
    }
    this.mode = 'hand';
  }

  // ---- loops ------------------------------------------------------------

  private startLoops(): void {
    this.stopLoops();
    this.fpsWindowStart = performance.now();
    this.frames = 0;
    this.paperTimer = window.setInterval(() => this.paperTick(), 140);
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
    if (!this.sourceReady()) return;
    this.syncSourceSize();
    if (!this.sampler.capture(this.source, this.sourceWidth, this.sourceHeight)) return;
    const now = performance.now();
    const lock = this.paper.detect(this.sampler.gray, PROC_W, PROC_H, now);
    this.lastPaperAt = now;
    this.lock = lock;

    if (!lock && this.phase === 'ready') this.activeKeyId = null;
    if (lock && this.phase === 'searching' && !this.demo) this.setStatus('Sheet found, scan it');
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

    if (this.phase === 'ready' && this.lock && !this.demo) {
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

    this.lastFinger = finger;
    this.render(finger);
  }

  private shadowFor(tip: { x: number; y: number }, key: Key): number | null {
    if (performance.now() - this.lastPaperAt > 400) return null;
    const luma = this.sampler.meanLuma(tip.x, tip.y, 6);
    if (luma <= 0) return null;
    return clamp((key.brightness - luma) / 45, 0, 1);
  }

  // ---- reading the sheet ------------------------------------------------

  private async ensureRecognizer(): Promise<Recognizer | null> {
    if (this.recognizer) return this.recognizer;
    if (this.readerLoading) return this.readerLoading;
    this.readerLoading = Recognizer.load()
      .then((recognizer) => {
        this.recognizer = recognizer;
        return recognizer;
      })
      .catch(() => {
        this.readerLoading = null;
        this.toast('Reader did not load, label the keys by hand');
        return null;
      });
    return this.readerLoading;
  }

  /**
   * The sheet can be photographed from any side. The pair of corner orders that
   * keeps the A4 aspect is fixed by the quad, and the remaining 180 degrees is
   * settled by whichever way the reader is more sure of itself.
   */
  private cornerCandidates(corners: readonly Pt[]): [Pt, Pt, Pt, Pt][] {
    const [tl, tr, br, bl] = corners;
    const top = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const side = Math.hypot(br.x - tr.x, br.y - tr.y);
    const portrait = top < side;
    if (portrait) {
      return [
        [tl, tr, br, bl],
        [br, bl, tl, tr],
      ];
    }
    return [
      [bl, tl, tr, br],
      [tr, br, bl, tl],
    ];
  }

  private warpFor(corners: [Pt, Pt, Pt, Pt]): Uint8Array {
    const paper = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const frameToPaper = solvePaper(corners, paper);
    const paperToFrame = frameToPaper ? invertMatrix(frameToPaper) : null;
    const warped = new Uint8Array(A4_W * A4_H);
    if (!paperToFrame) return warped;
    warpPaper(
      this.scanSampler.gray,
      SCAN_W,
      SCAN_H,
      paperToFrame,
      A4_W,
      A4_H,
      warped,
    );
    return warped;
  }

  private analyse(corners: [Pt, Pt, Pt, Pt]): ScanResult {
    const warped = this.warpFor(corners);
    const mask = buildInkMask(warped, A4_W, A4_H);
    const paper = paperLevelOf(warped);
    removeRules(mask, A4_W, A4_H);
    const boxes: KeyBox[] = groupKeys(mask, A4_W, A4_H, warped);

    const crops: (Uint8Array | null)[] = [];
    const keys: Key[] = boxes.map((box) => {
      const crop = box.glyphs[0]
        ? glyphCropFromGray(warped, A4_W, A4_H, box.glyphs[0], paper)
        : null;
      crops.push(crop ? new Uint8Array(crop.pixels) : null);
      const guess = this.settings.reader
        ? readKey(this.recognizer, box, warped, A4_W, A4_H, paper)
        : { label: '', kind: 'char' as const, confidence: 0, flagged: true, candidates: [], note: 'reader off' };
      return {
        id: '',
        x: box.x,
        y: box.y,
        w: box.w,
        h: box.h,
        brightness: box.brightness,
        label: guess.label,
        kind: guess.kind,
        confidence: guess.confidence,
        flagged: guess.flagged,
        candidates: guess.candidates,
        note: guess.note,
      } as Key;
    });

    // total confidence, so a wrong orientation that finds three marks does not
    // beat the right one that finds twenty
    let score = 0;
    for (const key of keys) score += key.confidence ?? 0;
    return { keys, score, corners, crops };
  }

  async scanSheet(): Promise<void> {
    if (!this.sourceReady()) {
      this.toast(this.demo ? 'Demo sheet is still loading' : 'Start the camera first');
      return;
    }
    if (!this.lock) {
      this.toast('No sheet in view yet');
      return;
    }
    if (!this.scanSampler.capture(this.source, this.sourceWidth, this.sourceHeight)) {
      this.toast('Could not read a frame');
      return;
    }

    this.setStatus('Reading the sheet');
    this.closeSheet();
    if (this.settings.reader) await this.ensureRecognizer();

    let best: ScanResult | null = null;
    for (const corners of this.cornerCandidates(this.lock.corners)) {
      const result = this.analyse(corners);
      if (!best || result.score > best.score) best = result;
    }

    if (!best || best.keys.length === 0) {
      this.toast('No boxes found. Draw a box round each key.');
      this.setStatus('No keys found');
      return;
    }

    const matched = findMatchingLayout(best.keys);
    const keys = matched ? applyLayout(best.keys, matched) : best.keys;
    this.keys = keys.map((key, index) => ({ ...key, id: `k${index + 1}` }));
    this.cropsByKey = new Map(this.keys.map((key, index) => [key.id, best?.crops[index] ?? null]));
    this.sheetId = sheetIdFor(this.keys);
    this.phase = 'ready';
    this.fixMode = false;
    this.tapGate.reset();
    this.dock.hidden = false;

    const read = this.keys.filter((key) => key.label.length > 0 && !key.flagged).length;
    const flagged = this.keys.length - read;
    this.lastScan = { keys: this.keys.length, read, flagged };
    this.updateFixButton();

    // If the reader is not getting anywhere, say so instead of filling the box
    // with guesses.
    if (read === 0) {
      this.setStatus('Nothing read');
      this.showHint(
        `None of the ${this.keys.length} keys could be read. Tap Fix to label them, or scan again in better light.`,
      );
      this.fixMode = true;
    } else if (read < this.keys.length * 0.4) {
      this.setStatus(`${read} of ${this.keys.length} read`);
      this.showHint(
        `Only ${read} of ${this.keys.length} keys were read confidently. Tap Fix to check the rest.`,
      );
      this.fixMode = true;
    } else {
      this.hideHint();
      this.setStatus(`${read} of ${this.keys.length} read`);
    }

    this.updateFixButton();
    this.toast(
      flagged === 0
        ? `${read} keys read`
        : `${read} read, ${flagged} to check`,
    );
    this.render();
  }

  // ---- fixing -----------------------------------------------------------

  private flaggedKeys(): Key[] {
    return this.keys.filter((key) => key.flagged);
  }

  updateFixButton(): void {
    const count = this.flaggedKeys().length;
    this.btnFix.hidden = count === 0;
    this.btnFix.textContent = `Fix ${count}`;
    this.btnFix.classList.toggle('is-on', this.fixMode);
  }

  toggleFixMode(): void {
    if (this.flaggedKeys().length === 0) return;
    this.fixMode = !this.fixMode;
    this.updateFixButton();
    this.setStatus(this.fixMode ? 'Tap the key you want to fix' : 'Ready');
    if (this.fixMode) {
      const first = this.flaggedKeys()[0];
      if (first) this.openFixer(this.keys.indexOf(first));
    }
  }

  openFixer(index: number): void {
    const key = this.keys[index];
    if (!key) return;
    this.sheetTitle.textContent = `Key ${index + 1}`;
    this.sheetBody.replaceChildren(
      renderFixer({
        index,
        key,
        onPick: (label) => {
          this.applyFix(index, label);
        },
        onDone: () => {
          this.closeSheet();
          this.fixMode = false;
          this.updateFixButton();
          this.setStatus('Ready');
        },
      }),
    );
    this.sheet.hidden = false;
  }

  private applyFix(index: number, raw: string): void {
    const key = this.keys[index];
    if (!key) return;
    const parsed = parseLabel(raw);
    this.rememberSample(key, parsed);
    key.label = parsed.label;
    key.kind = parsed.kind;
    key.flagged = false;
    key.confidence = 1;
    key.note = 'set by hand';
    this.updateFixButton();
    this.render();

    const next = this.flaggedKeys()[0];
    if (next) {
      this.openFixer(this.keys.indexOf(next));
    } else {
      this.closeSheet();
      this.fixMode = false;
      this.setStatus('Ready');
      saveLayout(this.keys);
    }
  }

  // ---- labels by hand ---------------------------------------------------

  setLabel(index: number, raw: string): void {
    const key = this.keys[index];
    if (!key) return;
    const parsed = parseLabel(raw);
    this.rememberSample(key, parsed);
    key.label = parsed.label;
    key.kind = parsed.kind;
    key.flagged = false;
    this.render();
  }

  /**
   * Saves the crop behind a key he labelled by hand, so his own use of the app
   * builds the training set for his handwriting. Single characters only: a key
   * holding a word is not a glyph.
   */
  private rememberSample(key: Key, parsed: { label: string; kind: Key['kind'] }): void {
    if (parsed.kind !== 'char') return;
    const char = parsed.label.trim();
    if (char.length !== 1) return;
    const crop = this.cropsByKey.get(key.id);
    if (!crop) return;
    void recordSample({
      sheet: this.sheetId,
      char,
      pixels: crop,
      confidence: key.confidence ?? 0,
    }).then(() => countSamples().then((n) => {
      this.sampleCount = n;
    }));
  }

  setKind(index: number, kind: Key['kind']): void {
    const key = this.keys[index];
    if (!key) return;
    key.kind = kind;
    key.label = kind === 'char' ? (key.label ?? '') : SPECIAL_LABELS[kind];
    key.flagged = false;
    this.render();
  }

  saveAndUse(): void {
    if (this.keys.length === 0) return;
    saveLayout(this.keys);
    this.keys = this.keys.map((key) => ({ ...key, flagged: false }));
    this.updateFixButton();
    this.closeSheet();
    this.phase = 'ready';
    this.setStatus('Ready');
    this.toast(`${this.keys.length} keys saved`);
  }

  // ---- typing -----------------------------------------------------------

  private press(key: Key): void {
    if (!key.label && key.kind === 'char') return;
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

  private async copy(): Promise<void> {
    const ok = await this.editor.copy();
    this.toast(ok ? 'Copied' : 'Nothing to copy');
  }

  tapPaper(x: number, y: number): Key | null {
    const key = hitTest(x, y, this.keys);
    if (key) this.press(key);
    return key;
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
          this.collectingCorners as unknown as [Pt, Pt, Pt, Pt],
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

    const paperPoint = projectPoint(this.lock.frameToPaper, frame);
    if (!paperPoint) return;
    const key = hitTest(paperPoint.x, paperPoint.y, this.keys);
    if (!key) return;

    if (this.fixMode) {
      this.openFixer(this.keys.indexOf(key));
      return;
    }
    if (this.mode === 'screen' || this.demo) this.press(key);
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
      this.sourceWidth || this.video.videoWidth,
      this.sourceHeight || this.video.videoHeight,
    );
  }

  render(finger?: { x: number; y: number } | null): void {
    const layout = this.stageLayout();
    const labels = this.keys.map((key, index) => {
      const label = displayLabel(key, this.keyboard.mods);
      if (label) return label;
      return String(index + 1);
    });
    drawOverlay(this.overlay, {
      layout,
      lock: this.lock,
      keys: this.keys,
      labels,
      activeKeyId: this.activeKeyId,
      finger: finger ?? this.lastFinger,
      contact: this.contact,
      mode: this.mode,
      showKeys: this.phase === 'ready',
      cornerTaps: this.collectingCorners,
      fixMode: this.fixMode,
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
        onDemo: () => void this.startDemo(),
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
    this.sheetTitle.textContent = 'Labels';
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

  /**
   * Hands him one file of every sample this device has, in the format the
   * fine-tuning path reads. Nothing leaves the device unless he asks for this.
   */
  private async exportSamples(): Promise<void> {
    const { json, count, sheets } = await exportStoredSamples();
    if (count === 0) {
      this.toast('No samples yet. Label a few keys by hand first.');
      return;
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `inkey-samples-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.toast(`Exported ${count} samples from ${sheets} sheet${sheets === 1 ? '' : 's'}`);
  }

  private async clearSamples(): Promise<void> {
    await clearStoredSamples();
    this.sampleCount = 0;
    this.toast('Samples cleared');
    this.openMenu();
  }

  openMenu(): void {
    this.sheetTitle.textContent = 'Menu';
    this.sheetBody.replaceChildren(
      renderMenu({
        mode: this.mode,
        sensitivity: this.sensitivity,
        fps: this.fps,
        contact: this.contact,
        keys: this.keys.length,
        flagged: this.flaggedKeys().length,
        paper: this.lock ? (this.lock.manual ? 'set by taps' : 'tracked') : 'not found',
        hand: this.demo ? 'demo' : this.hand.ready ? this.hand.backend : this.hand.error ? 'failed' : 'loading',
        lastScan: this.lastScan,
        reader: this.recognizer
          ? `${Math.round(this.recognizer.testAccuracy * 100)}% on EMNIST`
          : 'not loaded',
        readerOn: this.settings.reader,
        samples: this.sampleCount,
        onReader: (on) => {
          this.settings = { ...this.settings, reader: on };
          saveSettings(this.settings);
          if (on) void this.ensureRecognizer();
          this.openMenu();
        },
        onExportSamples: () => void this.exportSamples(),
        onClearSamples: () => void this.clearSamples(),
        demo: this.demo,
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
        onDemo: () => void this.startDemo(),
        onLabels: () => this.openLabels(),
      }),
    );
    this.sheet.hidden = false;
  }

  closeSheet(): void {
    this.sheet.hidden = true;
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
    }, 2400);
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

// thin local wrappers so app.ts does not need the matrix helpers inline
import { invertMat3, solveHomography } from './core/homography';

function solvePaper(src: [Pt, Pt, Pt, Pt], dst: Pt[]) {
  return solveHomography(src, dst);
}

function invertMatrix(m: ReturnType<typeof solveHomography>) {
  return m ? invertMat3(m) : null;
}
