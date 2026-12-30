import './styles/main.css';
import { CameraError, CameraManager } from './camera/cameraManager';
import { CalibrationManager } from './calibration/calibrationManager';
import {
  clearCalibrationStorage,
  loadCalibrationFromStorage,
  saveCalibrationToStorage,
} from './calibration/storage';
import { TextEditorController } from './editor/textEditor';
import { KeyInputHandler } from './keyboard/inputHandler';
import { KeyboardStateMachine, type TabMode } from './keyboard/keyboardState';
import { PerformanceMonitor } from './performance/diagnostics';
import type {
  AppState,
  HandTrackingResult,
  KeyKind,
  PaperDetectionResult,
  TouchEstimate,
} from './types';
import {
  canvasToNormFrame,
  renderCameraOverlay,
} from './ui/overlayRenderer';
import { HandTracker } from './vision/handTracking';
import { detectHandDrawnKeys } from './vision/keyDetection';
import { runKeyLabelOcr } from './vision/keyOcr';
import { loadOpenCV, type OpenCVInstance } from './vision/opencvLoader';
import { PaperDetector } from './vision/paperDetection';
import { applyHomography, isInsidePaper } from './vision/perspective';
import { TouchEstimator } from './vision/touchDetection';

const PROC_WIDTH = 400;
const PROC_HEIGHT = 300;

const STATE_LABELS: Record<AppState, string> = {
  initial: 'Initial',
  'camera-permission-required': 'Permission required',
  'camera-initializing': 'Starting camera',
  'camera-ready': 'Camera ready',
  'searching-paper': 'Searching for paper',
  'paper-detected': 'Paper detected',
  'detecting-keys': 'Detecting keys',
  'calibration-required': 'Calibration required',
  'calibration-complete': 'Calibration saved',
  'tracking-hand': 'Tracking hand',
  'ready-to-type': 'Ready to type',
  'tracking-paused': 'Paused',
  'camera-error': 'Camera error',
};

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element: #${id}`);
  return el as T;
}

class InkeyApp {
  private readonly statusDot = requireEl<HTMLSpanElement>('status-dot');
  private readonly statusLabel = requireEl<HTMLSpanElement>('status-label');
  private readonly btnSettings = requireEl<HTMLButtonElement>('btn-settings');

  private readonly errorBanner = requireEl<HTMLDivElement>('error-banner');
  private readonly errorTitle = requireEl<HTMLElement>('error-title');
  private readonly errorMessage = requireEl<HTMLSpanElement>('error-message');
  private readonly btnErrorAction = requireEl<HTMLButtonElement>('btn-error-action');

  private readonly video = requireEl<HTMLVideoElement>('camera-video');
  private readonly overlayCanvas = requireEl<HTMLCanvasElement>('overlay-canvas');
  private readonly placeholder = requireEl<HTMLDivElement>('camera-placeholder');
  private readonly placeholderTitle = requireEl<HTMLParagraphElement>('placeholder-title');
  private readonly placeholderDesc = requireEl<HTMLParagraphElement>('placeholder-desc');
  private readonly btnStartCamera = requireEl<HTMLButtonElement>('btn-start-camera');
  private readonly loadingPill = requireEl<HTMLDivElement>('loading-pill');
  private readonly loadingText = requireEl<HTMLSpanElement>('loading-text');
  private readonly keyFlash = requireEl<HTMLDivElement>('key-flash');

  private readonly btnCalibrate = requireEl<HTMLButtonElement>('btn-calibrate');
  private readonly btnPause = requireEl<HTMLButtonElement>('btn-pause');
  private readonly cameraSelect = requireEl<HTMLSelectElement>('camera-select');
  private readonly btnDiagnostics = requireEl<HTMLButtonElement>('btn-diagnostics');

  private readonly calibrationPanel = requireEl<HTMLElement>('calibration-panel');
  private readonly calibrationCount = requireEl<HTMLSpanElement>('calibration-count');
  private readonly btnDetectKeys = requireEl<HTMLButtonElement>('btn-detect-keys');
  private readonly btnOcrLabels = requireEl<HTMLButtonElement>('btn-ocr-labels');
  private readonly btnAddKeyMode = requireEl<HTMLButtonElement>('btn-add-key-mode');
  private readonly btnClearKeys = requireEl<HTMLButtonElement>('btn-clear-keys');
  private readonly selectedKeyEditor = requireEl<HTMLDivElement>('selected-key-editor');
  private readonly keyLabelInput = requireEl<HTMLInputElement>('key-label-input');
  private readonly keyKindSelect = requireEl<HTMLSelectElement>('key-kind-select');
  private readonly keySymbolInput = requireEl<HTMLInputElement>('key-symbol-input');
  private readonly btnSaveKey = requireEl<HTMLButtonElement>('btn-save-key');
  private readonly btnDeleteKey = requireEl<HTMLButtonElement>('btn-delete-key');
  private readonly btnFinishCalibration = requireEl<HTMLButtonElement>('btn-finish-calibration');
  private readonly btnCancelCalibration = requireEl<HTMLButtonElement>('btn-cancel-calibration');

  private readonly settingsPanel = requireEl<HTMLElement>('settings-panel');
  private readonly btnCloseSettings = requireEl<HTMLButtonElement>('btn-close-settings');
  private readonly rangeTouchThreshold = requireEl<HTMLInputElement>('range-touch-threshold');
  private readonly valTouchThreshold = requireEl<HTMLSpanElement>('val-touch-threshold');
  private readonly rangeCooldown = requireEl<HTMLInputElement>('range-cooldown');
  private readonly valCooldown = requireEl<HTMLSpanElement>('val-cooldown');
  private readonly selectTabMode = requireEl<HTMLSelectElement>('select-tab-mode');
  private readonly btnResetSavedLayout = requireEl<HTMLButtonElement>('btn-reset-saved-layout');

  private readonly diagnosticsPanel = requireEl<HTMLElement>('diagnostics-panel');
  private readonly diagCameraFps = requireEl<HTMLElement>('diag-camera-fps');
  private readonly diagProcFps = requireEl<HTMLElement>('diag-proc-fps');
  private readonly diagProcMs = requireEl<HTMLElement>('diag-proc-ms');
  private readonly diagPaper = requireEl<HTMLElement>('diag-paper');
  private readonly diagKeys = requireEl<HTMLElement>('diag-keys');
  private readonly diagHand = requireEl<HTMLElement>('diag-hand');
  private readonly diagTouch = requireEl<HTMLElement>('diag-touch');
  private readonly diagModels = requireEl<HTMLElement>('diag-models');

  private readonly modShift = requireEl<HTMLSpanElement>('mod-shift');
  private readonly modCaps = requireEl<HTMLSpanElement>('mod-caps');
  private readonly modSym = requireEl<HTMLSpanElement>('mod-sym');
  private readonly copyFeedback = requireEl<HTMLSpanElement>('copy-feedback');
  private readonly btnCopy = requireEl<HTMLButtonElement>('btn-copy');
  private readonly btnClearText = requireEl<HTMLButtonElement>('btn-clear-text');
  private readonly btnToggleEditor = requireEl<HTMLButtonElement>('btn-toggle-editor');
  private readonly editorDock = requireEl<HTMLElement>('editor-dock');
  private readonly textarea = requireEl<HTMLTextAreaElement>('text-editor');
  private readonly charCount = requireEl<HTMLSpanElement>('char-count');
  private readonly wordCount = requireEl<HTMLSpanElement>('word-count');

  private readonly camera: CameraManager;
  private readonly editor: TextEditorController;
  private readonly calibration = new CalibrationManager();
  private readonly keyboardState = new KeyboardStateMachine();
  private readonly inputHandler = new KeyInputHandler();
  private readonly paperDetector = new PaperDetector();
  private readonly handTracker = new HandTracker();
  private readonly touchEstimator = new TouchEstimator();
  private readonly perf = new PerformanceMonitor();

  // Reusable downscaled processing buffer
  private readonly procCanvas = document.createElement('canvas');
  private readonly procCtx: CanvasRenderingContext2D | null;

  private cv: OpenCVInstance | null = null;
  private appState: AppState = 'initial';
  private isPaused = false;
  private diagnosticsOpen = false;
  private renderRafId: number | null = null;
  private procTimerId: number | null = null;
  private flashTimerId: number | null = null;
  private pressedKeyId: string | null = null;
  private lastWarpedPaperCanvas: HTMLCanvasElement | null = null;

  private lastPaper: PaperDetectionResult = {
    detected: false,
    corners: null,
    normalizedCorners: null,
    frameToPaper: null,
    paperToFrame: null,
    confidence: 0,
    recovered: false,
  };

  private lastHand: HandTrackingResult = {
    detected: false,
    indexTip: null,
    indexDip: null,
    indexPip: null,
    indexMcp: null,
    wrist: null,
    indexTipZ: null,
    indexMcpZ: null,
    paperTip: null,
    extensionRatio: 0,
    handedness: null,
  };

  private lastTouch: TouchEstimate = {
    isTouching: false,
    confidence: 0,
    velocity: 0,
    hoveredKeyId: null,
    reason: 'Idle',
  };

  constructor() {
    this.procCanvas.width = PROC_WIDTH;
    this.procCanvas.height = PROC_HEIGHT;
    this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true });

    this.camera = new CameraManager(this.video, {
      onDisconnected: () => {
        this.stopLoops();
        this.setState('camera-error');
        this.showError(
          'Camera disconnected',
          'The camera stream ended unexpectedly. Check your device and restart.',
          true,
        );
        this.placeholder.hidden = false;
        this.placeholderTitle.textContent = 'Camera disconnected';
      },
    });

    this.editor = new TextEditorController(this.textarea, (stats) => {
      this.charCount.textContent = `${stats.characters}c`;
      this.wordCount.textContent = `${stats.words}w`;
    });

    this.restoreSavedCalibration();
    this.bindEvents();
    this.checkInitialSupport();
  }

  private checkInitialSupport(): void {
    if (!window.isSecureContext) {
      this.setState('camera-error');
      this.placeholderTitle.textContent = 'HTTPS required for camera';
      this.placeholderDesc.textContent =
        'Mobile browsers disable navigator.mediaDevices.getUserMedia over plain HTTP. Open the HTTPS URL instead.';
      this.btnStartCamera.disabled = true;
      this.showError(
        'Insecure context (HTTP)',
        'Camera access requires HTTPS. Use https:// instead of http://.',
        false,
      );
      return;
    }

    if (!CameraManager.isSupported()) {
      this.setState('camera-error');
      this.placeholderTitle.textContent = 'Camera unsupported';
      this.placeholderDesc.textContent =
        'This browser does not support getUserMedia. Use a modern mobile browser over HTTPS.';
      this.btnStartCamera.disabled = true;
      this.showError(
        'Unsupported browser API',
        'navigator.mediaDevices.getUserMedia is unavailable.',
        false,
      );
      return;
    }

    this.setState('camera-permission-required');
  }

  private restoreSavedCalibration(): void {
    const profile = loadCalibrationFromStorage();
    if (profile && profile.keys.length > 0) {
      this.calibration.setSavedKeys(profile.keys);
    }
  }

  private bindEvents(): void {
    this.btnStartCamera.addEventListener('click', () => {
      void this.startCameraAndModels();
    });

    this.btnErrorAction.addEventListener('click', () => {
      this.hideError();
      void this.startCameraAndModels(this.cameraSelect.value || undefined);
    });

    this.cameraSelect.addEventListener('change', () => {
      const deviceId = this.cameraSelect.value || undefined;
      void this.switchCamera(deviceId);
    });

    this.btnPause.addEventListener('click', () => {
      this.togglePause();
    });

    this.btnCalibrate.addEventListener('click', () => {
      if (this.calibration.isCalibrating()) {
        this.cancelCalibration();
      } else {
        this.enterCalibration();
      }
    });

    this.btnDetectKeys.addEventListener('click', () => {
      this.runAutoKeyDetection();
    });

    this.btnOcrLabels.addEventListener('click', () => {
      void this.runOcrOnDraftKeys();
    });

    this.btnAddKeyMode.addEventListener('click', () => {
      const next = !this.calibration.isAddKeyMode();
      this.calibration.setAddKeyMode(next);
      this.btnAddKeyMode.dataset.active = String(next);
    });

    this.btnClearKeys.addEventListener('click', () => {
      this.calibration.clearDraftKeys();
      this.syncCalibrationUi();
    });

    this.btnSaveKey.addEventListener('click', () => {
      this.calibration.updateSelectedKey({
        label: this.keyLabelInput.value,
        kind: this.keyKindSelect.value as KeyKind,
        symbolLabel: this.keySymbolInput.value,
      });
      this.syncCalibrationUi();
    });

    this.btnDeleteKey.addEventListener('click', () => {
      this.calibration.deleteSelectedKey();
      this.syncCalibrationUi();
    });

    this.btnFinishCalibration.addEventListener('click', () => {
      const saved = this.calibration.commit();
      saveCalibrationToStorage(saved);
      this.calibrationPanel.hidden = true;
      this.btnCalibrate.dataset.active = 'false';
      this.setState(saved.length > 0 ? 'calibration-complete' : 'calibration-required');
    });

    this.btnCancelCalibration.addEventListener('click', () => {
      this.cancelCalibration();
    });

    this.overlayCanvas.addEventListener('click', (evt) => {
      this.handleCanvasTap(evt);
    });

    this.btnSettings.addEventListener('click', () => {
      const willOpen = this.settingsPanel.hidden;
      this.settingsPanel.hidden = !willOpen;
      this.btnSettings.setAttribute('aria-expanded', String(willOpen));
    });

    this.btnCloseSettings.addEventListener('click', () => {
      this.settingsPanel.hidden = true;
      this.btnSettings.setAttribute('aria-expanded', 'false');
    });

    this.btnDiagnostics.addEventListener('click', () => {
      this.diagnosticsOpen = this.diagnosticsPanel.hidden;
      this.diagnosticsPanel.hidden = !this.diagnosticsOpen;
      this.btnDiagnostics.setAttribute('aria-expanded', String(this.diagnosticsOpen));
      this.btnDiagnostics.dataset.active = String(this.diagnosticsOpen);
    });

    this.rangeTouchThreshold.addEventListener('input', () => {
      const val = Number(this.rangeTouchThreshold.value);
      this.valTouchThreshold.textContent = val.toFixed(2);
      this.touchEstimator.setConfidenceThreshold(val);
    });

    this.rangeCooldown.addEventListener('input', () => {
      const val = Number(this.rangeCooldown.value);
      this.valCooldown.textContent = String(val);
      this.inputHandler.setCooldownMs(val);
    });

    this.selectTabMode.addEventListener('change', () => {
      this.keyboardState.setTabMode(this.selectTabMode.value as TabMode);
    });

    this.btnResetSavedLayout.addEventListener('click', () => {
      clearCalibrationStorage();
      this.calibration.setSavedKeys([]);
      if (this.calibration.isCalibrating()) {
        this.calibration.clearDraftKeys();
        this.syncCalibrationUi();
      } else if (this.camera.isActive()) {
        this.setState('calibration-required');
      }
    });

    this.btnCopy.addEventListener('click', async () => {
      const ok = await this.editor.copyToClipboard();
      if (ok) {
        this.copyFeedback.hidden = false;
        window.setTimeout(() => {
          this.copyFeedback.hidden = true;
        }, 1600);
      } else {
        this.showError(
          'Clipboard unavailable',
          'Browser blocked automatic clipboard access. Select and copy text manually.',
          false,
        );
      }
    });

    this.btnClearText.addEventListener('click', () => {
      this.editor.clear();
    });

    this.btnToggleEditor.addEventListener('click', () => {
      const expanded = this.editorDock.classList.toggle('expanded');
      this.btnToggleEditor.textContent = expanded ? 'Compact' : 'Expand';
    });

    window.addEventListener('pagehide', () => {
      this.cleanup();
    });
  }

  private async startCameraAndModels(deviceId?: string): Promise<void> {
    this.hideError();
    this.setState('camera-initializing');
    this.btnStartCamera.disabled = true;

    try {
      await this.camera.start(deviceId);
      this.placeholder.hidden = true;
      this.btnCalibrate.disabled = false;
      this.btnPause.disabled = false;
      this.setState('camera-ready');

      await this.populateCameraList();
      this.startRenderLoop();

      await this.ensureVisionModelsLoaded();
      this.isPaused = false;
      this.btnPause.textContent = 'Pause';
      this.startProcessingLoop();
    } catch (err) {
      this.btnStartCamera.disabled = false;
      this.placeholder.hidden = false;
      this.setState('camera-error');

      if (err instanceof CameraError) {
        this.placeholderTitle.textContent =
          err.code === 'permission-denied' ? 'Permission denied' : 'Camera unavailable';
        this.placeholderDesc.textContent = err.message;
        this.showError('Camera error', err.message, true);
      } else {
        const msg = err instanceof Error ? err.message : 'Failed to initialize camera or models.';
        this.showError('Initialization error', msg, true);
      }
    }
  }

  private async switchCamera(deviceId?: string): Promise<void> {
    this.paperDetector.reset();
    this.touchEstimator.reset();
    this.inputHandler.reset();
    await this.startCameraAndModels(deviceId);
  }

  private async populateCameraList(): Promise<void> {
    const devices = await this.camera.listVideoDevices();
    const activeId = this.camera.getActiveDeviceId();
    this.cameraSelect.innerHTML = '';

    if (devices.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Default camera';
      this.cameraSelect.appendChild(opt);
      this.cameraSelect.disabled = true;
      return;
    }

    for (const dev of devices) {
      const opt = document.createElement('option');
      opt.value = dev.deviceId;
      opt.textContent = dev.label;
      if (activeId && dev.deviceId === activeId) {
        opt.selected = true;
      }
      this.cameraSelect.appendChild(opt);
    }
    this.cameraSelect.disabled = devices.length < 2;
  }

  private async ensureVisionModelsLoaded(): Promise<void> {
    if (this.cv && this.handTracker.isReady()) return;

    this.loadingPill.hidden = false;
    this.loadingText.textContent = 'Loading OpenCV & Hand Landmarker…';

    try {
      const [cv] = await Promise.all([loadOpenCV(), this.handTracker.init()]);
      this.cv = cv;
      this.diagModels.textContent = `CV + ${this.handTracker.getBackendLabel()}`;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to load computer vision models.';
      this.showError('Model loading failed', msg, true);
      throw err;
    } finally {
      this.loadingPill.hidden = true;
    }
  }

  private startRenderLoop(): void {
    if (this.renderRafId !== null) {
      cancelAnimationFrame(this.renderRafId);
    }

    const tick = (nowMs: number) => {
      if (!this.camera.isActive()) return;

      this.perf.recordRenderFrame(nowMs);
      const activeKeys = this.calibration.isCalibrating()
        ? this.calibration.getDraftKeys()
        : this.calibration.getSavedKeys();

      renderCameraOverlay({
        canvas: this.overlayCanvas,
        video: this.video,
        paper: this.lastPaper,
        keys: activeKeys,
        hand: this.lastHand,
        touch: this.lastTouch,
        isCalibrating: this.calibration.isCalibrating(),
        selectedKeyId: this.calibration.getSelectedKeyId(),
        pressedKeyId: this.pressedKeyId,
      });

      this.renderRafId = requestAnimationFrame(tick);
    };

    this.renderRafId = requestAnimationFrame(tick);
  }

  private startProcessingLoop(): void {
    if (this.procTimerId !== null) {
      window.clearTimeout(this.procTimerId);
      this.procTimerId = null;
    }

    const step = () => {
      if (!this.camera.isActive() || this.isPaused) return;

      const t0 = performance.now();
      this.processCurrentFrame(t0);
      const elapsed = performance.now() - t0;
      this.perf.recordProcessingFrame(t0, elapsed);

      if (this.diagnosticsOpen) {
        this.updateDiagnosticsUi();
      }

      const nextDelay = this.perf.getRecommendedIntervalMs();
      this.procTimerId = window.setTimeout(step, nextDelay);
    };

    this.procTimerId = window.setTimeout(step, 30);
  }

  private processCurrentFrame(nowMs: number): void {
    if (!this.cv || !this.procCtx || this.video.readyState < 2) return;

    this.procCtx.drawImage(this.video, 0, 0, PROC_WIDTH, PROC_HEIGHT);
    const frameData = this.procCtx.getImageData(0, 0, PROC_WIDTH, PROC_HEIGHT);

    // 1. Paper detection & homography
    this.lastPaper = this.paperDetector.detect(this.cv, frameData);

    // 2. Hand tracking (skip during calibration to keep focus on layout editing)
    if (this.calibration.isCalibrating()) {
      this.lastHand = {
        ...this.lastHand,
        detected: false,
        indexTip: null,
        paperTip: null,
      };
      this.lastTouch = {
        isTouching: false,
        confidence: 0,
        velocity: 0,
        hoveredKeyId: null,
        reason: 'Calibrating',
      };
      this.setState(
        this.lastPaper.detected ? 'paper-detected' : 'searching-paper',
      );
      return;
    }

    const savedKeys = this.calibration.getSavedKeys();
    if (!this.lastPaper.detected) {
      this.touchEstimator.reset();
      this.inputHandler.reset();
      this.lastHand = {
        ...this.lastHand,
        detected: false,
        paperTip: null,
      };
      this.setState('searching-paper');
      return;
    }

    if (savedKeys.length === 0) {
      this.setState('calibration-required');
      return;
    }

    this.lastHand = this.handTracker.detect(
      this.video,
      nowMs,
      this.lastPaper.frameToPaper,
    );

    if (!this.lastHand.detected) {
      this.touchEstimator.reset();
      this.inputHandler.reset();
      this.lastTouch = {
        isTouching: false,
        confidence: 0,
        velocity: 0,
        hoveredKeyId: null,
        reason: 'No hand',
      };
      this.setState('paper-detected');
      return;
    }

    this.lastTouch = this.touchEstimator.estimate(this.lastHand, savedKeys, nowMs);
    this.setState(this.lastTouch.isTouching ? 'ready-to-type' : 'tracking-hand');

    const reg = this.inputHandler.update(this.lastTouch, savedKeys, nowMs);
    if (reg) {
      this.handleRegisteredKey(reg.key.id, reg.key);
    }
  }

  private handleRegisteredKey(keyId: string, key: Parameters<KeyboardStateMachine['processKey']>[0]): void {
    const action = this.keyboardState.processKey(key);
    if (action.type === 'insert') {
      this.editor.insertText(action.text);
    } else if (action.type === 'backspace') {
      this.editor.backspace();
    }

    this.syncModifierBadges();
    this.showKeyFlash(key.label, keyId);
  }

  private showKeyFlash(label: string, keyId: string): void {
    this.pressedKeyId = keyId;
    this.keyFlash.textContent = label;
    this.keyFlash.hidden = false;

    if (this.flashTimerId !== null) {
      window.clearTimeout(this.flashTimerId);
    }
    this.flashTimerId = window.setTimeout(() => {
      this.pressedKeyId = null;
      this.keyFlash.hidden = true;
    }, 180);
  }

  private enterCalibration(): void {
    this.calibration.begin();
    this.calibrationPanel.hidden = false;
    this.btnCalibrate.dataset.active = 'true';
    this.btnAddKeyMode.dataset.active = 'false';

    if (this.lastPaper.detected && this.calibration.getDraftKeys().length === 0) {
      this.runAutoKeyDetection();
    } else {
      this.syncCalibrationUi();
    }
  }

  private cancelCalibration(): void {
    this.calibration.cancel();
    this.calibrationPanel.hidden = true;
    this.btnCalibrate.dataset.active = 'false';
    this.btnAddKeyMode.dataset.active = 'false';
  }

  private runAutoKeyDetection(): void {
    if (!this.cv || !this.procCtx || !this.lastPaper.detected || !this.lastPaper.corners) {
      this.showError(
        'Paper not detected',
        'Point the camera at the A4 sheet before detecting keys.',
        false,
      );
      return;
    }

    this.setState('detecting-keys');
    this.procCtx.drawImage(this.video, 0, 0, PROC_WIDTH, PROC_HEIGHT);
    const frameData = this.procCtx.getImageData(0, 0, PROC_WIDTH, PROC_HEIGHT);

    const output = detectHandDrawnKeys(this.cv, frameData, this.lastPaper.corners);
    this.lastWarpedPaperCanvas = output.warpedCanvas;
    this.calibration.replaceDraftKeys(output.keys);
    this.syncCalibrationUi();
  }

  private async runOcrOnDraftKeys(): Promise<void> {
    const keys = this.calibration.getDraftKeys();
    if (keys.length === 0) return;

    if (!this.lastWarpedPaperCanvas) {
      this.runAutoKeyDetection();
    }
    if (!this.lastWarpedPaperCanvas) return;

    this.btnOcrLabels.disabled = true;
    this.btnOcrLabels.textContent = 'Reading…';

    try {
      const updated = await runKeyLabelOcr(
        this.lastWarpedPaperCanvas,
        this.calibration.getDraftKeys(),
        (done, total) => {
          this.btnOcrLabels.textContent = `Reading ${done}/${total}`;
        },
      );
      this.calibration.replaceDraftKeys(updated);
      this.syncCalibrationUi();
    } catch {
      this.showError(
        'OCR unavailable',
        'Could not load OCR worker. Assign key labels manually by tapping each key.',
        false,
      );
    } finally {
      this.btnOcrLabels.disabled = false;
      this.btnOcrLabels.textContent = 'Auto-read labels';
    }
  }

  private handleCanvasTap(evt: MouseEvent): void {
    if (!this.calibration.isCalibrating()) return;
    if (!this.lastPaper.detected || !this.lastPaper.frameToPaper) return;

    const rect = this.overlayCanvas.getBoundingClientRect();
    const dpr = this.overlayCanvas.width / Math.max(1, rect.width);
    const canvasPt = {
      x: (evt.clientX - rect.left) * dpr,
      y: (evt.clientY - rect.top) * dpr,
    };

    const normFramePt = canvasToNormFrame(
      canvasPt,
      this.video,
      this.overlayCanvas.width,
      this.overlayCanvas.height,
    );
    const paperPt = applyHomography(this.lastPaper.frameToPaper, normFramePt);
    if (!paperPt || !isInsidePaper(paperPt, 0.01)) return;

    this.calibration.handlePaperTap(paperPt);
    this.btnAddKeyMode.dataset.active = String(this.calibration.isAddKeyMode());
    this.syncCalibrationUi();
  }

  private syncCalibrationUi(): void {
    const draft = this.calibration.getDraftKeys();
    this.calibrationCount.textContent = `${draft.length} keys`;

    const selected = this.calibration.getSelectedKey();
    if (!selected) {
      this.selectedKeyEditor.hidden = true;
      return;
    }

    this.selectedKeyEditor.hidden = false;
    this.keyLabelInput.value = selected.label;
    this.keyKindSelect.value = selected.kind;
    this.keySymbolInput.value = selected.symbolLabel ?? '';
  }

  private syncModifierBadges(): void {
    const mods = this.keyboardState.getModifiers();
    this.modShift.dataset.active = String(mods.shift);
    this.modCaps.dataset.active = String(mods.capsLock);
    this.modSym.dataset.active = String(mods.symbol);
  }

  private togglePause(): void {
    if (!this.camera.isActive()) return;
    this.isPaused = !this.isPaused;
    if (this.isPaused) {
      if (this.procTimerId !== null) {
        window.clearTimeout(this.procTimerId);
        this.procTimerId = null;
      }
      this.btnPause.textContent = 'Resume';
      this.setState('tracking-paused');
    } else {
      this.btnPause.textContent = 'Pause';
      this.startProcessingLoop();
    }
  }

  private updateDiagnosticsUi(): void {
    const snap = this.perf.buildSnapshot({
      paperStatus: this.lastPaper.detected
        ? this.lastPaper.recovered
          ? `Recovered (${Math.round(this.lastPaper.confidence * 100)}%)`
          : `Locked (${Math.round(this.lastPaper.confidence * 100)}%)`
        : 'Not detected',
      paperConfidence: this.lastPaper.confidence,
      detectedKeyCount: this.calibration.isCalibrating()
        ? this.calibration.getDraftKeys().length
        : this.calibration.getSavedKeys().length,
      handStatus: this.lastHand.detected ? 'Detected' : 'Not detected',
      touchConfidence: this.lastTouch.confidence,
      visionBackend: this.cv ? 'OpenCV WASM' : 'Pending',
      handBackend: this.handTracker.getBackendLabel(),
    });

    this.diagCameraFps.textContent = String(snap.cameraFps);
    this.diagProcFps.textContent = String(snap.processingFps);
    this.diagProcMs.textContent = `${snap.avgProcessingMs} ms`;
    this.diagPaper.textContent = snap.paperStatus;
    this.diagKeys.textContent = String(snap.detectedKeyCount);
    this.diagHand.textContent = snap.handStatus;
    this.diagTouch.textContent = `${snap.touchConfidence.toFixed(2)} (${this.lastTouch.reason})`;
  }

  private setState(next: AppState): void {
    if (this.appState === next) return;
    this.appState = next;
    this.statusDot.dataset.state = next;
    this.statusLabel.textContent = STATE_LABELS[next];
  }

  private showError(title: string, message: string, showRetry: boolean): void {
    this.errorTitle.textContent = title;
    this.errorMessage.textContent = message;
    this.btnErrorAction.hidden = !showRetry;
    this.errorBanner.hidden = false;
  }

  private hideError(): void {
    this.errorBanner.hidden = true;
  }

  private stopLoops(): void {
    if (this.renderRafId !== null) {
      cancelAnimationFrame(this.renderRafId);
      this.renderRafId = null;
    }
    if (this.procTimerId !== null) {
      window.clearTimeout(this.procTimerId);
      this.procTimerId = null;
    }
  }

  private cleanup(): void {
    this.stopLoops();
    this.camera.stop();
    this.handTracker.dispose();
  }
}

new InkeyApp();
