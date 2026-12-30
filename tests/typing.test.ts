import { describe, expect, it } from 'vitest';
import { Keyboard, charFor, displayLabel, hitTest, parseLabel, type Key } from '../src/keyboard/keys';
import { TapGate, contactScore } from '../src/input/contact';

function key(overrides: Partial<Key> = {}): Key {
  return {
    id: 'k1',
    x: 0.1,
    y: 0.1,
    w: 0.1,
    h: 0.08,
    brightness: 220,
    label: 'a',
    kind: 'char',
    ...overrides,
  };
}

describe('labels', () => {
  it('reads special keys from words and symbols', () => {
    expect(parseLabel('Enter').kind).toBe('enter');
    expect(parseLabel('⌫').kind).toBe('backspace');
    expect(parseLabel('?123').kind).toBe('symbol');
    expect(parseLabel('a').kind).toBe('char');
    expect(parseLabel('  ').kind).toBe('char');
  });

  it('shifts and caps letters', () => {
    const k = key();
    expect(charFor(k, { shift: false, caps: false, symbol: false })).toBe('a');
    expect(charFor(k, { shift: true, caps: false, symbol: false })).toBe('A');
    expect(charFor(k, { shift: false, caps: true, symbol: false })).toBe('A');
    expect(charFor(k, { shift: true, caps: true, symbol: false })).toBe('a');
  });

  it('shifts punctuation and maps the symbol layer', () => {
    expect(charFor(key({ label: '1' }), { shift: true, caps: false, symbol: false })).toBe('!');
    expect(charFor(key({ label: 'q' }), { shift: false, caps: false, symbol: true })).toBe('1');
    expect(
      charFor(key({ label: 'q', symbolic: '@' }), { shift: false, caps: false, symbol: true }),
    ).toBe('@');
  });

  it('draws the current layer on the sheet', () => {
    const k = key();
    expect(displayLabel(k, { shift: true, caps: false, symbol: false })).toBe('A');
    expect(displayLabel(k, { shift: false, caps: false, symbol: true })).toBe('@');
    expect(displayLabel(key({ label: 'q' }), { shift: false, caps: false, symbol: true })).toBe('1');
  });
});

describe('hit testing', () => {
  it('picks the key under the point', () => {
    const keys = [key(), key({ id: 'k2', x: 0.4, y: 0.1 })];
    expect(hitTest(0.15, 0.14, keys)?.id).toBe('k1');
    expect(hitTest(0.45, 0.14, keys)?.id).toBe('k2');
    expect(hitTest(0.9, 0.9, keys)).toBeNull();
  });

  it('prefers the smaller key when boxes nest', () => {
    const outer = key({ id: 'outer', x: 0, y: 0, w: 0.5, h: 0.5 });
    const inner = key({ id: 'inner', x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
    expect(hitTest(0.15, 0.15, [outer, inner])?.id).toBe('inner');
  });
});

describe('keyboard state machine', () => {
  it('types, deletes and inserts specials', () => {
    const kb = new Keyboard();
    expect(kb.press(key()).insert).toBe('a');
    expect(kb.press(key({ kind: 'space', label: 'Space' })).insert).toBe(' ');
    expect(kb.press(key({ kind: 'enter', label: 'Enter' })).insert).toBe('\n');
    expect(kb.press(key({ kind: 'backspace', label: 'Bksp' })).delete).toBe(1);
    expect(kb.press(key({ kind: 'tab', label: 'Tab' })).insert).toBe('  ');
  });

  it('spends shift on one character', () => {
    const kb = new Keyboard();
    kb.press(key({ kind: 'shift', label: 'Shift' }));
    expect(kb.press(key()).insert).toBe('A');
    expect(kb.press(key()).insert).toBe('a');
  });

  it('keeps caps on until toggled off', () => {
    const kb = new Keyboard();
    kb.press(key({ kind: 'caps', label: 'Caps' }));
    expect(kb.press(key()).insert).toBe('A');
    expect(kb.press(key()).insert).toBe('A');
    kb.press(key({ kind: 'caps', label: 'Caps' }));
    expect(kb.press(key()).insert).toBe('a');
  });

  it('toggles the symbol layer', () => {
    const kb = new Keyboard();
    kb.press(key({ kind: 'symbol', label: 'Sym' }));
    expect(kb.press(key({ label: 'q' })).insert).toBe('1');
    kb.press(key({ kind: 'symbol', label: 'Sym' }));
    expect(kb.press(key({ label: 'q' })).insert).toBe('q');
  });
});

describe('contact and taps', () => {
  it('needs a key, a straight finger and depth to call it contact', () => {
    const base = {
      present: true,
      extension: 0.95,
      tipZ: 0.2,
      mcpZ: 0,
      size: 0.1,
      shadow: 0.8,
      overKey: true,
    };
    expect(contactScore(base)).toBeGreaterThan(0.6);
    expect(contactScore({ ...base, overKey: false })).toBe(0);
    expect(contactScore({ ...base, extension: 0.2 })).toBeLessThan(0.5);
    expect(contactScore({ ...base, tipZ: -0.2 })).toBeLessThan(0.5);
  });

  it('fires once per touch and needs a lift before repeating', () => {
    const gate = new TapGate({ enter: 0.6, exit: 0.4, cooldownMs: 50 });
    expect(gate.update('k1', 0.2, 0)).toBeNull();
    expect(gate.update('k1', 0.9, 100)?.keyId).toBe('k1');
    expect(gate.update('k1', 0.9, 400)).toBeNull();
    expect(gate.update('k1', 0.1, 500)).toBeNull();
    expect(gate.update('k1', 0.9, 600)?.keyId).toBe('k1');
  });

  it('does not fire on a quick pass over a key', () => {
    const gate = new TapGate({ enter: 0.6, exit: 0.4, cooldownMs: 50 });
    expect(gate.update('k1', 0.5, 0)).toBeNull();
    expect(gate.update('k1', 0.65, 30)).not.toBeNull();
  });

  it('repeats backspace while held', () => {
    const gate = new TapGate({ enter: 0.6, exit: 0.4, cooldownMs: 50, repeatDelayMs: 300 });
    expect(gate.update('bs', 0.9, 0, true)?.repeat).toBe(false);
    expect(gate.update('bs', 0.9, 200, true)).toBeNull();
    expect(gate.update('bs', 0.9, 400, true)?.repeat).toBe(true);
    expect(gate.update('bs', 0.9, 420, true)).toBeNull();
    expect(gate.update('bs', 0.9, 520, true)?.repeat).toBe(true);
  });
});
