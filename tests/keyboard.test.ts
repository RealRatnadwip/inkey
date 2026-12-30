import { describe, expect, it } from 'vitest';
import { KeyInputHandler } from '../src/keyboard/inputHandler';
import { KeyboardStateMachine } from '../src/keyboard/keyboardState';
import { hitTestKey, inferKeyKindFromLabel } from '../src/keyboard/keyMap';
import type { KeyRegion } from '../src/types';

function makeKey(id: string, label: string, x = 0.1, y = 0.1): KeyRegion {
  const inferred = inferKeyKindFromLabel(label);
  return {
    id,
    label: inferred.label,
    kind: inferred.kind,
    polygon: [
      { x, y },
      { x: x + 0.1, y },
      { x: x + 0.1, y: y + 0.1 },
      { x, y: y + 0.1 },
    ],
    bounds: { x, y, width: 0.1, height: 0.1 },
    center: { x: x + 0.05, y: y + 0.05 },
    source: 'manual',
    confidence: 1,
  };
}

describe('keyboard mapping, state machine, and debouncing', () => {
  it('hit-tests keys in normalized paper coordinates', () => {
    const keys = [makeKey('k-a', 'a', 0.1, 0.2), makeKey('k-b', 'b', 0.3, 0.2)];
    expect(hitTestKey({ x: 0.15, y: 0.25 }, keys)?.id).toBe('k-a');
    expect(hitTestKey({ x: 0.35, y: 0.25 }, keys)?.id).toBe('k-b');
    expect(hitTestKey({ x: 0.8, y: 0.8 }, keys)).toBeNull();
  });

  it('handles Shift, Caps Lock, and Symbol mode combinations', () => {
    const kb = new KeyboardStateMachine();
    const keyA = makeKey('k-a', 'a');
    const key1 = makeKey('k-1', '1');
    const keyShift = makeKey('k-shift', 'Shift');
    const keyCaps = makeKey('k-caps', 'Caps');
    const keySym = makeKey('k-sym', 'Sym');

    // Default lowercase
    expect(kb.processKey(keyA)).toEqual({ type: 'insert', text: 'a' });

    // One-shot shift -> uppercase once, then clears
    kb.processKey(keyShift);
    expect(kb.processKey(keyA)).toEqual({ type: 'insert', text: 'A' });
    expect(kb.processKey(keyA)).toEqual({ type: 'insert', text: 'a' });

    // Caps Lock + Shift -> lowercase
    kb.processKey(keyCaps);
    expect(kb.processKey(keyA)).toEqual({ type: 'insert', text: 'A' });
    kb.processKey(keyShift);
    expect(kb.processKey(keyA)).toEqual({ type: 'insert', text: 'a' });
    kb.processKey(keyCaps); // off

    // Shift on number -> symbol
    kb.processKey(keyShift);
    expect(kb.processKey(key1)).toEqual({ type: 'insert', text: '!' });

    // Symbol mode
    kb.processKey(keySym);
    expect(kb.processKey(keyA)).toEqual({ type: 'insert', text: '@' });
    kb.processKey(keySym); // off
    expect(kb.processKey(keyA)).toEqual({ type: 'insert', text: 'a' });
  });

  it('handles Enter, Tab, Space, and Backspace actions', () => {
    const kb = new KeyboardStateMachine();
    expect(kb.processKey(makeKey('1', 'Space'))).toEqual({ type: 'insert', text: ' ' });
    expect(kb.processKey(makeKey('2', 'Enter'))).toEqual({ type: 'insert', text: '\n' });
    expect(kb.processKey(makeKey('3', 'Bksp'))).toEqual({ type: 'backspace' });

    kb.setTabMode('tab');
    expect(kb.processKey(makeKey('4', 'Tab'))).toEqual({ type: 'insert', text: '\t' });
  });

  it('debounces stationary finger and requires release before next press', () => {
    const keys = [makeKey('k-a', 'a')];
    const handler = new KeyInputHandler({
      cooldownMs: 200,
      minTouchFrames: 2,
      minReleaseFrames: 2,
    });

    const touching = {
      isTouching: true,
      confidence: 0.85,
      velocity: 0.05,
      hoveredKeyId: 'k-a',
      reason: 'Contact estimated',
    };
    const released = {
      isTouching: false,
      confidence: 0.1,
      velocity: 0.4,
      hoveredKeyId: null,
      reason: 'Hovering',
    };

    // Frame 1: streak 1 -> not yet
    expect(handler.update(touching, keys, 100)).toBeNull();
    // Frame 2: streak 2 -> fires
    expect(handler.update(touching, keys, 150)?.key.id).toBe('k-a');
    // Stationary finger held down -> suppressed
    expect(handler.update(touching, keys, 500)).toBeNull();
    expect(handler.update(touching, keys, 900)).toBeNull();

    // Release for 2 frames
    expect(handler.update(released, keys, 950)).toBeNull();
    expect(handler.update(released, keys, 1000)).toBeNull();

    // Re-tap after release & cooldown
    expect(handler.update(touching, keys, 1050)).toBeNull();
    expect(handler.update(touching, keys, 1100)?.key.id).toBe('k-a');
  });
});
