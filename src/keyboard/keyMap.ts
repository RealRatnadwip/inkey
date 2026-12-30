import type { KeyKind, KeyRegion, Point2D } from '../types';
import { isPointInPolygon } from '../vision/perspective';

const SHIFT_SYMBOL_MAP: Record<string, string> = {
  '1': '!',
  '2': '@',
  '3': '#',
  '4': '$',
  '5': '%',
  '6': '^',
  '7': '&',
  '8': '*',
  '9': '(',
  '0': ')',
  '-': '_',
  '=': '+',
  '[': '{',
  ']': '}',
  '\\': '|',
  ';': ':',
  "'": '"',
  ',': '<',
  '.': '>',
  '/': '?',
  '`': '~',
};

const DEFAULT_SYMBOL_MAP: Record<string, string> = {
  q: '1',
  w: '2',
  e: '3',
  r: '4',
  t: '5',
  y: '6',
  u: '7',
  i: '8',
  o: '9',
  p: '0',
  a: '@',
  s: '#',
  d: '$',
  f: '_',
  g: '&',
  h: '-',
  j: '+',
  k: '(',
  l: ')',
  z: '*',
  x: '"',
  c: "'",
  v: ':',
  b: ';',
  n: '!',
  m: '?',
};

export function inferKeyKindFromLabel(rawLabel: string): { label: string; kind: KeyKind } {
  const trimmed = rawLabel.trim();
  const lower = trimmed.toLowerCase();

  if (lower === 'space' || lower === 'spc' || trimmed === ' ') {
    return { label: 'Space', kind: 'space' };
  }
  if (lower === 'enter' || lower === 'return' || lower === 'ret' || trimmed === '↵') {
    return { label: 'Enter', kind: 'enter' };
  }
  if (
    lower === 'backspace' ||
    lower === 'bksp' ||
    lower === 'bs' ||
    lower === 'del' ||
    trimmed === '⌫'
  ) {
    return { label: 'Bksp', kind: 'backspace' };
  }
  if (lower === 'tab' || trimmed === '⇥') {
    return { label: 'Tab', kind: 'tab' };
  }
  if (lower === 'shift' || lower === 'shft' || trimmed === '⇧') {
    return { label: 'Shift', kind: 'shift' };
  }
  if (lower === 'caps' || lower === 'capslock' || lower === 'caps lock') {
    return { label: 'Caps', kind: 'caps' };
  }
  if (lower === 'sym' || lower === 'symbol' || lower === '123' || lower === '?123') {
    return { label: 'Sym', kind: 'symbol' };
  }

  return { label: trimmed || '?', kind: 'character' };
}

export function getShiftedCharacter(key: KeyRegion): string {
  if (key.shiftLabel) return key.shiftLabel;
  if (key.label.length === 1 && /[a-z]/i.test(key.label)) {
    return key.label.toUpperCase();
  }
  return SHIFT_SYMBOL_MAP[key.label] ?? key.label;
}

export function getSymbolCharacter(key: KeyRegion): string {
  if (key.symbolLabel) return key.symbolLabel;
  const lower = key.label.toLowerCase();
  return DEFAULT_SYMBOL_MAP[lower] ?? key.label;
}

/**
 * Finds the key region containing the normalized paper point.
 * Falls back to a small padding tolerance around the bounding box if
 * slightly outside polygon edges.
 */
export function hitTestKey(
  paperPoint: Point2D,
  keys: readonly KeyRegion[],
  edgeTolerance = 0.004,
): KeyRegion | null {
  for (const key of keys) {
    if (isPointInPolygon(paperPoint, key.polygon)) {
      return key;
    }
  }

  if (edgeTolerance > 0) {
    for (const key of keys) {
      const { x, y, width, height } = key.bounds;
      if (
        paperPoint.x >= x - edgeTolerance &&
        paperPoint.x <= x + width + edgeTolerance &&
        paperPoint.y >= y - edgeTolerance &&
        paperPoint.y <= y + height + edgeTolerance
      ) {
        return key;
      }
    }
  }

  return null;
}
