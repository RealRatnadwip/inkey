import type { KeyKind, KeyRegion, Point2D } from '../types';
import { hitTestKey } from '../keyboard/keyMap';

export class CalibrationManager {
  private active = false;
  private addKeyMode = false;
  private draftKeys: KeyRegion[] = [];
  private savedKeys: KeyRegion[] = [];
  private selectedKeyId: string | null = null;

  isCalibrating(): boolean {
    return this.active;
  }

  isAddKeyMode(): boolean {
    return this.addKeyMode;
  }

  setAddKeyMode(enabled: boolean): void {
    this.addKeyMode = enabled;
  }

  getSavedKeys(): KeyRegion[] {
    return this.savedKeys;
  }

  setSavedKeys(keys: KeyRegion[]): void {
    this.savedKeys = keys.map((k) => ({ ...k }));
  }

  getDraftKeys(): KeyRegion[] {
    return this.draftKeys;
  }

  getSelectedKey(): KeyRegion | null {
    if (!this.selectedKeyId) return null;
    return this.draftKeys.find((k) => k.id === this.selectedKeyId) ?? null;
  }

  getSelectedKeyId(): string | null {
    return this.selectedKeyId;
  }

  begin(initialDetectedKeys?: KeyRegion[]): void {
    this.active = true;
    this.addKeyMode = false;
    const base =
      initialDetectedKeys && initialDetectedKeys.length > 0
        ? initialDetectedKeys
        : this.savedKeys;
    this.draftKeys = base.map((k) => ({
      ...k,
      polygon: k.polygon.map((p) => ({ ...p })),
      bounds: { ...k.bounds },
      center: { ...k.center },
    }));
    this.selectedKeyId = this.draftKeys[0]?.id ?? null;
  }

  replaceDraftKeys(keys: KeyRegion[]): void {
    this.draftKeys = keys.map((k) => ({ ...k }));
    this.selectedKeyId = this.draftKeys[0]?.id ?? null;
  }

  handlePaperTap(paperPoint: Point2D): KeyRegion | null {
    if (!this.active) return null;

    if (!this.addKeyMode) {
      const hit = hitTestKey(paperPoint, this.draftKeys, 0.01);
      if (hit) {
        this.selectedKeyId = hit.id;
        return hit;
      }
    }

    // Add a new manual key centered at tap location
    const newKey = this.addManualKeyAt(paperPoint);
    this.addKeyMode = false;
    return newKey;
  }

  addManualKeyAt(center: Point2D): KeyRegion {
    const w = 0.085;
    const h = 0.065;
    const x = Math.max(0.01, Math.min(1 - w - 0.01, center.x - w * 0.5));
    const y = Math.max(0.01, Math.min(1 - h - 0.01, center.y - h * 0.5));

    const key: KeyRegion = {
      id: `manual-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      polygon: [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
      bounds: { x, y, width: w, height: h },
      center: { x: x + w * 0.5, y: y + h * 0.5 },
      label: '?',
      kind: 'character',
      source: 'manual',
      confidence: 1,
    };

    this.draftKeys.push(key);
    this.selectedKeyId = key.id;
    return key;
  }

  updateSelectedKey(patch: {
    label: string;
    kind: KeyKind;
    symbolLabel?: string;
  }): boolean {
    if (!this.selectedKeyId) return false;
    const idx = this.draftKeys.findIndex((k) => k.id === this.selectedKeyId);
    if (idx === -1) return false;

    const existing = this.draftKeys[idx];
    this.draftKeys[idx] = {
      ...existing,
      label: patch.label.trim() || '?',
      kind: patch.kind,
      symbolLabel: patch.symbolLabel?.trim() || undefined,
    };
    return true;
  }

  deleteSelectedKey(): boolean {
    if (!this.selectedKeyId) return false;
    const next = this.draftKeys.filter((k) => k.id !== this.selectedKeyId);
    if (next.length === this.draftKeys.length) return false;
    this.draftKeys = next;
    this.selectedKeyId = next[0]?.id ?? null;
    return true;
  }

  clearDraftKeys(): void {
    this.draftKeys = [];
    this.selectedKeyId = null;
  }

  commit(): KeyRegion[] {
    this.savedKeys = this.draftKeys.map((k) => ({ ...k }));
    this.active = false;
    this.addKeyMode = false;
    this.selectedKeyId = null;
    return this.savedKeys;
  }

  cancel(): void {
    this.active = false;
    this.addKeyMode = false;
    this.selectedKeyId = null;
    this.draftKeys = [];
  }
}
