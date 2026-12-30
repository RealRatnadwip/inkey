import type { KeyboardModifiers, KeyRegion } from '../types';
import { getShiftedCharacter, getSymbolCharacter } from './keyMap';

export type TabMode = 'spaces-2' | 'spaces-4' | 'tab';

export type KeyOutputAction =
  | { type: 'insert'; text: string }
  | { type: 'backspace' }
  | { type: 'modifier-changed' };

export class KeyboardStateMachine {
  private modifiers: KeyboardModifiers = {
    shift: false,
    capsLock: false,
    symbol: false,
  };

  private tabMode: TabMode = 'spaces-2';

  getModifiers(): KeyboardModifiers {
    return { ...this.modifiers };
  }

  setTabMode(mode: TabMode): void {
    this.tabMode = mode;
  }

  getTabMode(): TabMode {
    return this.tabMode;
  }

  resetModifiers(): void {
    this.modifiers = {
      shift: false,
      capsLock: false,
      symbol: false,
    };
  }

  processKey(key: KeyRegion): KeyOutputAction {
    switch (key.kind) {
      case 'shift': {
        this.modifiers.shift = !this.modifiers.shift;
        return { type: 'modifier-changed' };
      }
      case 'caps': {
        this.modifiers.capsLock = !this.modifiers.capsLock;
        return { type: 'modifier-changed' };
      }
      case 'symbol': {
        this.modifiers.symbol = !this.modifiers.symbol;
        return { type: 'modifier-changed' };
      }
      case 'space': {
        return { type: 'insert', text: ' ' };
      }
      case 'enter': {
        return { type: 'insert', text: '\n' };
      }
      case 'backspace': {
        return { type: 'backspace' };
      }
      case 'tab': {
        const text =
          this.tabMode === 'tab'
            ? '\t'
            : this.tabMode === 'spaces-4'
              ? '    '
              : '  ';
        return { type: 'insert', text };
      }
      case 'character': {
        const text = this.resolveCharacter(key);
        // One-shot shift clears after a character key
        if (this.modifiers.shift) {
          this.modifiers.shift = false;
        }
        return { type: 'insert', text };
      }
    }
  }

  private resolveCharacter(key: KeyRegion): string {
    if (this.modifiers.symbol) {
      return getSymbolCharacter(key);
    }

    const isAlpha = key.label.length === 1 && /[a-z]/i.test(key.label);
    if (isAlpha) {
      const uppercase = this.modifiers.shift !== this.modifiers.capsLock;
      return uppercase ? key.label.toUpperCase() : key.label.toLowerCase();
    }

    if (this.modifiers.shift) {
      return getShiftedCharacter(key);
    }

    return key.label;
  }
}
