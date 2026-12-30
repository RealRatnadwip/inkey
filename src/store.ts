import type { Key, KeyKind } from './keyboard/keys';

export interface SavedLayout {
  id: string;
  savedAt: number;
  keys: Key[];
}

const STORAGE_KEY = 'inkey.layouts.v2';
const MAX_LAYOUTS = 6;

export function loadLayouts(): SavedLayout[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedLayout[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((layout) => Array.isArray(layout.keys) && layout.keys.length > 0);
  } catch {
    return [];
  }
}

export function saveLayout(keys: Key[]): SavedLayout {
  const layout: SavedLayout = {
    id: `layout-${Date.now()}`,
    savedAt: Date.now(),
    keys: keys.map((key) => ({ ...key })),
  };
  const existing = loadLayouts().filter((item) => !matches(item.keys, keys));
  const next = [layout, ...existing].slice(0, MAX_LAYOUTS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // storage may be full or blocked; the app keeps working from memory
  }
  return layout;
}

export function clearLayouts(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

/** Finds a saved layout whose keys sit in the same places as the fresh scan. */
export function findMatchingLayout(
  keys: readonly Key[],
  layouts: readonly SavedLayout[] = loadLayouts(),
): SavedLayout | null {
  for (const layout of layouts) {
    if (matches(layout.keys, keys)) return layout;
  }
  return null;
}

function matches(a: readonly Key[], b: readonly Key[]): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return false;
  let total = 0;
  for (let i = 0; i < a.length; i++) {
    total += Math.hypot(
      a[i].x + a[i].w / 2 - (b[i].x + b[i].w / 2),
      a[i].y + a[i].h / 2 - (b[i].y + b[i].h / 2),
    );
  }
  return total / a.length < 0.045;
}

export function applyLayout(keys: readonly Key[], layout: SavedLayout): Key[] {
  return keys.map((key, index) => {
    const saved = layout.keys[index];
    if (!saved) return key;
    return {
      ...key,
      label: saved.label,
      kind: saved.kind,
      shifted: saved.shifted,
      symbolic: saved.symbolic,
    };
  });
}

export function isLabeled(key: Key): boolean {
  return key.kind !== 'char' || key.label.trim().length > 0;
}

export const SPECIAL_CHOICES: { kind: KeyKind; label: string }[] = [
  { kind: 'space', label: 'Space' },
  { kind: 'enter', label: 'Enter' },
  { kind: 'backspace', label: 'Bksp' },
  { kind: 'tab', label: 'Tab' },
  { kind: 'shift', label: 'Shift' },
  { kind: 'caps', label: 'Caps' },
  { kind: 'symbol', label: 'Sym' },
];
