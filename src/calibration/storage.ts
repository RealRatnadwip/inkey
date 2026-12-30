import type { CalibrationProfile, KeyRegion } from '../types';

const STORAGE_KEY = 'inkey.calibration.v1';
const CURRENT_VERSION = 1;
const A4_ASPECT_RATIO = 210 / 297;

export function serializeCalibration(keys: KeyRegion[]): string {
  const profile: CalibrationProfile = {
    version: CURRENT_VERSION,
    savedAt: new Date().toISOString(),
    paperAspectRatio: A4_ASPECT_RATIO,
    keys,
  };
  return JSON.stringify(profile);
}

export function parseCalibration(raw: string): CalibrationProfile | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.version !== CURRENT_VERSION) return null;
    if (!Array.isArray(obj.keys)) return null;

    const validKeys: KeyRegion[] = [];
    for (const item of obj.keys) {
      if (!isValidKeyRegion(item)) return null;
      validKeys.push(item);
    }

    return {
      version: CURRENT_VERSION,
      savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : new Date().toISOString(),
      paperAspectRatio:
        typeof obj.paperAspectRatio === 'number' && obj.paperAspectRatio > 0
          ? obj.paperAspectRatio
          : A4_ASPECT_RATIO,
      keys: validKeys,
    };
  } catch {
    return null;
  }
}

function isValidKeyRegion(value: unknown): value is KeyRegion {
  if (!value || typeof value !== 'object') return false;
  const k = value as Record<string, unknown>;
  if (typeof k.id !== 'string' || typeof k.label !== 'string') return false;
  if (typeof k.kind !== 'string') return false;
  if (!Array.isArray(k.polygon) || k.polygon.length < 3) return false;
  if (!k.bounds || typeof k.bounds !== 'object') return false;
  if (!k.center || typeof k.center !== 'object') return false;
  const b = k.bounds as Record<string, unknown>;
  const c = k.center as Record<string, unknown>;
  return (
    typeof b.x === 'number' &&
    typeof b.y === 'number' &&
    typeof b.width === 'number' &&
    typeof b.height === 'number' &&
    typeof c.x === 'number' &&
    typeof c.y === 'number'
  );
}

export function saveCalibrationToStorage(keys: KeyRegion[]): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, serializeCalibration(keys));
    return true;
  } catch {
    return false;
  }
}

export function loadCalibrationFromStorage(): CalibrationProfile | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return parseCalibration(raw);
  } catch {
    return null;
  }
}

export function clearCalibrationStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}
