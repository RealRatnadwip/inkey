/**
 * The crops the reader saw, saved next to whatever character he gave them.
 *
 * Every key he labels by hand is a training sample from his own hand: the same
 * 28x28 image the classifier was shown, with the answer he typed. They are kept
 * in IndexedDB on the device that scanned the sheet, so a phone scan keeps its
 * samples on the phone, and nothing is uploaded anywhere. The menu exports them
 * as one JSON file, and scripts/import_samples.py turns that into the crops.bin
 * and index.json the fine-tuning path already reads.
 *
 * Everything here fails quietly. A full disk, a private window or an old browser
 * must never stop him labelling his sheet.
 */

const DB_NAME = 'inkey-samples';
const DB_VERSION = 1;
const STORE = 'samples';
const KEEP_DAYS = 14;

export interface SampleInput {
  /** Which sheet the key came from, so repeats of one sheet collapse together. */
  sheet: string;
  /** The character he gave this key, lowercased. */
  char: string;
  /** The 28x28 crop, ink bright, exactly as the classifier saw it. */
  pixels: Uint8Array;
  /** How sure the reader was, used to pick the best crop per character. */
  confidence: number;
}

export interface StoredSample extends SampleInput {
  id: string;
  at: number;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function asPromise<T>(request: IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

/** A stable name for a sheet, from where its keys sit, so a rescan matches. */
export function sheetIdFor(keys: readonly { x: number; y: number }[]): string {
  let hash = 2166136261;
  for (const key of keys) {
    const cell = `${Math.round(key.x * 60)}:${Math.round(key.y * 60)};`;
    for (let i = 0; i < cell.length; i++) {
      hash ^= cell.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `sheet-${(hash >>> 0).toString(36)}`;
}

/**
 * Keeps one crop per character per sheet: the better reading wins, and a fresh
 * reading replaces a stale one even if it is a little less confident, because a
 * crop is a photograph and the light changes.
 */
export async function recordSample(input: SampleInput): Promise<void> {
  const char = input.char.trim().toLowerCase();
  if (char.length === 0 || input.pixels.length !== 28 * 28) return;
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    const id = `${input.sheet}:${char}`;
    const existing = (await asPromise(store.get(id))) as StoredSample | undefined;
    const now = Date.now();
    const stale = existing ? now - existing.at > KEEP_DAYS * 86400000 : false;
    const better = !existing || input.confidence > existing.confidence + 0.02;
    const fresher = stale && input.confidence > (existing?.confidence ?? 0) - 0.15;
    if (existing && !better && !fresher) {
      db.close();
      return;
    }
    const sample: StoredSample = {
      id,
      sheet: input.sheet,
      char,
      pixels: input.pixels,
      confidence: input.confidence,
      at: now,
    };
    await asPromise(store.put(sample));
  } catch {
    // a full or blocked store is not worth interrupting him for
  } finally {
    db.close();
  }
}

export async function listSamples(): Promise<StoredSample[]> {
  const db = await openDb();
  if (!db) return [];
  try {
    const store = db.transaction(STORE, 'readonly').objectStore(STORE);
    const rows = (await asPromise(store.getAll())) as StoredSample[] | null;
    return (rows ?? []).sort((a, b) => a.sheet.localeCompare(b.sheet) || a.char.localeCompare(b.char));
  } catch {
    return [];
  } finally {
    db.close();
  }
}

export async function countSamples(): Promise<number> {
  const db = await openDb();
  if (!db) return 0;
  try {
    const store = db.transaction(STORE, 'readonly').objectStore(STORE);
    const total = await asPromise(store.count());
    return typeof total === 'number' ? total : 0;
  } catch {
    return 0;
  } finally {
    db.close();
  }
}

export async function clearSamples(): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
    await asPromise(store.clear());
  } catch {
    // nothing to do
  } finally {
    db.close();
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** The export he can trigger: one file, the format the fine-tuning path reads. */
export async function exportSamples(): Promise<{ json: string; count: number; sheets: number }> {
  const rows = await listSamples();
  const sheets = new Set(rows.map((row) => row.sheet));
  const payload = {
    format: 'inkey-samples-1',
    exportedAt: new Date().toISOString(),
    note: 'Each sample is one 28x28 crop, ink bright, with the character he gave it.',
    samples: rows.map((row) => ({
      sheet: row.sheet,
      char: row.char,
      confidence: Number(row.confidence.toFixed(3)),
      at: new Date(row.at).toISOString(),
      pixels: toBase64(row.pixels),
    })),
  };
  return { json: JSON.stringify(payload, null, 1), count: rows.length, sheets: sheets.size };
}
