/**
 * The switches that change how a scan behaves, kept on the device.
 *
 * The reader is off by default: the app he uses today labels every key by hand,
 * and a reader that guesses wrong on his handwriting is worse than no reader.
 * Turning it on reads the sheet and flags what it is unsure about, and every key
 * he then corrects becomes a sample for the fine-tune.
 */

const STORAGE_KEY = 'inkey.settings.v1';

export interface Settings {
  /** Read the sheet with the classifier instead of asking for every label. */
  reader: boolean;
}

const DEFAULTS: Settings = { reader: false };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return { ...DEFAULTS, ...parsed };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // storage may be blocked; the session keeps the value it already has
  }
}
