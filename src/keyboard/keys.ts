export type KeyKind =
  | 'char'
  | 'enter'
  | 'backspace'
  | 'tab'
  | 'space'
  | 'shift'
  | 'caps'
  | 'symbol';

export interface Key {
  id: string;
  /** Normalized paper coordinates. */
  x: number;
  y: number;
  w: number;
  h: number;
  brightness: number;
  label: string;
  kind: KeyKind;
  /** Optional explicit character for the shifted and symbol layers. */
  shifted?: string;
  symbolic?: string;
  /** How sure the reader was, 0 to 1. */
  confidence?: number;
  /** Set when the reader wants a human to look at this key. */
  flagged?: boolean;
  /** Runner up characters, offered as one tap fixes. */
  candidates?: string[];
  /** Short reason, shown in the fixer. */
  note?: string;
}

export interface Modifiers {
  shift: boolean;
  caps: boolean;
  symbol: boolean;
}

const SPECIALS: Record<string, KeyKind> = {
  enter: 'enter',
  return: 'enter',
  ret: 'enter',
  '\u23ce': 'enter',
  '\u21b5': 'enter',
  back: 'backspace',
  backspace: 'backspace',
  bksp: 'backspace',
  del: 'backspace',
  '\u232b': 'backspace',
  '\u2190': 'backspace',
  tab: 'tab',
  '\u21e5': 'tab',
  space: 'space',
  spc: 'space',
  '\u2423': 'space',
  shift: 'shift',
  shft: 'shift',
  '\u21e7': 'shift',
  caps: 'caps',
  capslock: 'caps',
  'caps lock': 'caps',
  '\u21ea': 'caps',
  sym: 'symbol',
  symbol: 'symbol',
  num: 'symbol',
  '?123': 'symbol',
  '123': 'symbol',
};

const SHIFTED: Record<string, string> = {
  '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&',
  '8': '*', '9': '(', '0': ')', '-': '_', '=': '+', '[': '{', ']': '}',
  '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?', '`': '~',
};

const SYMBOL_LAYER: Record<string, string> = {
  q: '1', w: '2', e: '3', r: '4', t: '5', y: '6', u: '7', i: '8', o: '9', p: '0',
  a: '@', s: '#', d: '$', f: '_', g: '&', h: '-', j: '+', k: '(', l: ')',
  z: '*', x: '"', c: "'", v: ':', b: ';', n: '!', m: '?',
};

export function parseLabel(raw: string): { label: string; kind: KeyKind } {
  const text = raw.trim();
  const lower = text.toLowerCase();
  const special = SPECIALS[lower];
  if (special) return { label: SPECIAL_LABELS[special], kind: special };
  if (text.length === 0) return { label: '', kind: 'char' };
  return { label: text, kind: 'char' };
}

export const SPECIAL_LABELS: Record<KeyKind, string> = {
  char: '',
  enter: 'Enter',
  backspace: 'Bksp',
  tab: 'Tab',
  space: 'Space',
  shift: 'Shift',
  caps: 'Caps',
  symbol: 'Sym',
};

export function charFor(key: Key, mods: Modifiers): string {
  if (mods.symbol) {
    if (key.symbolic) return key.symbolic;
    const mapped = SYMBOL_LAYER[key.label.toLowerCase()];
    if (mapped) return mapped;
    return key.label;
  }

  const isAlpha = /^[a-z]$/i.test(key.label);
  if (isAlpha) {
    const upper = mods.shift !== mods.caps;
    return upper ? key.label.toUpperCase() : key.label.toLowerCase();
  }

  if (mods.shift) {
    if (key.shifted) return key.shifted;
    return SHIFTED[key.label] ?? key.label;
  }

  return key.label;
}

/** Returns the label to draw on the sheet for the current layer. */
export function displayLabel(key: Key, mods: Modifiers): string {
  if (key.kind !== 'char') return key.label;
  if (mods.symbol) {
    const mapped = key.symbolic ?? SYMBOL_LAYER[key.label.toLowerCase()];
    return mapped ?? key.label;
  }
  if (/^[a-z]$/i.test(key.label) && mods.shift !== mods.caps) {
    return key.label.toUpperCase();
  }
  if (mods.shift) return key.shifted ?? SHIFTED[key.label] ?? key.label;
  return key.label;
}

export function hitTest(
  x: number,
  y: number,
  keys: readonly Key[],
  tolerance = 0.006,
): Key | null {
  let best: Key | null = null;
  let bestArea = Infinity;
  for (const key of keys) {
    if (
      x >= key.x - tolerance &&
      x <= key.x + key.w + tolerance &&
      y >= key.y - tolerance &&
      y <= key.y + key.h + tolerance
    ) {
      const area = key.w * key.h;
      if (area < bestArea) {
        best = key;
        bestArea = area;
      }
    }
  }
  return best;
}

export interface KeyAction {
  insert?: string;
  delete?: number;
  modifiersChanged: boolean;
}

export class Keyboard {
  mods: Modifiers = { shift: false, caps: false, symbol: false };
  tabWidth = 2;

  reset(): void {
    this.mods = { shift: false, caps: false, symbol: false };
  }

  press(key: Key): KeyAction {
    switch (key.kind) {
      case 'shift':
        this.mods.shift = !this.mods.shift;
        return { modifiersChanged: true };
      case 'caps':
        this.mods.caps = !this.mods.caps;
        return { modifiersChanged: true };
      case 'symbol':
        this.mods.symbol = !this.mods.symbol;
        return { modifiersChanged: true };
      case 'space':
        this.consumeShift();
        return { insert: ' ', modifiersChanged: false };
      case 'enter':
        this.consumeShift();
        return { insert: '\n', modifiersChanged: false };
      case 'tab':
        this.consumeShift();
        return { insert: ' '.repeat(this.tabWidth), modifiersChanged: false };
      case 'backspace':
        this.consumeShift();
        return { delete: 1, modifiersChanged: false };
      case 'char': {
        const text = charFor(key, this.mods);
        const changed = this.mods.shift;
        this.consumeShift();
        return { insert: text, modifiersChanged: changed };
      }
    }
  }

  private consumeShift(): void {
    this.mods.shift = false;
  }
}
