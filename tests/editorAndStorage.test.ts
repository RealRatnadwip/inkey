import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearCalibrationStorage,
  loadCalibrationFromStorage,
  parseCalibration,
  saveCalibrationToStorage,
  serializeCalibration,
} from '../src/calibration/storage';
import { TextEditorController } from '../src/editor/textEditor';
import type { KeyRegion } from '../src/types';

describe('text editor & calibration storage', () => {
  beforeEach(() => {
    clearCalibrationStorage();
  });

  it('inserts text and backspaces while preserving cursor position and selection', () => {
    const textarea = document.createElement('textarea');
    const editor = new TextEditorController(textarea);

    editor.insertText('hello world');
    expect(editor.getValue()).toBe('hello world');

    // Place cursor after "hello"
    textarea.setSelectionRange(5, 5);
    editor.insertText(',');
    expect(editor.getValue()).toBe('hello, world');
    expect(textarea.selectionStart).toBe(6);

    // Backspace deletes ',' before cursor
    editor.backspace();
    expect(editor.getValue()).toBe('hello world');
    expect(textarea.selectionStart).toBe(5);

    // Select "world" and replace with "inkey"
    textarea.setSelectionRange(6, 11);
    editor.insertText('inkey');
    expect(editor.getValue()).toBe('hello inkey');
    expect(editor.getStats()).toEqual({ characters: 11, words: 2 });
  });

  it('serializes and restores calibration profiles from localStorage', () => {
    const keys: KeyRegion[] = [
      {
        id: 'key-1',
        label: 'a',
        kind: 'character',
        polygon: [
          { x: 0.1, y: 0.2 },
          { x: 0.2, y: 0.2 },
          { x: 0.2, y: 0.3 },
          { x: 0.1, y: 0.3 },
        ],
        bounds: { x: 0.1, y: 0.2, width: 0.1, height: 0.1 },
        center: { x: 0.15, y: 0.25 },
        source: 'auto',
        confidence: 0.9,
      },
    ];

    const json = serializeCalibration(keys);
    const parsed = parseCalibration(json);
    expect(parsed).not.toBeNull();
    expect(parsed?.keys).toHaveLength(1);
    expect(parsed?.keys[0].label).toBe('a');

    expect(saveCalibrationToStorage(keys)).toBe(true);
    const loaded = loadCalibrationFromStorage();
    expect(loaded?.keys[0].id).toBe('key-1');

    expect(parseCalibration('{"version":999,"keys":[]}')).toBeNull();
    expect(parseCalibration('not-json')).toBeNull();
  });
});
