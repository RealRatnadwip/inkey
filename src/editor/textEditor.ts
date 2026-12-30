export interface EditorStats {
  characters: number;
  words: number;
}

export class TextEditorController {
  private readonly textarea: HTMLTextAreaElement;
  private onChange?: (stats: EditorStats) => void;

  constructor(textarea: HTMLTextAreaElement, onChange?: (stats: EditorStats) => void) {
    this.textarea = textarea;
    this.onChange = onChange;
    this.textarea.addEventListener('input', () => this.emitStats());
  }

  insertText(text: string): void {
    const start = this.textarea.selectionStart ?? this.textarea.value.length;
    const end = this.textarea.selectionEnd ?? this.textarea.value.length;

    this.textarea.setRangeText(text, start, end, 'end');
    this.emitStats();
  }

  backspace(): void {
    const value = this.textarea.value;
    const start = this.textarea.selectionStart ?? value.length;
    const end = this.textarea.selectionEnd ?? value.length;

    if (start !== end) {
      this.textarea.setRangeText('', start, end, 'end');
      this.emitStats();
      return;
    }

    if (start > 0) {
      // Handle surrogate pairs cleanly if present
      const before = value.slice(0, start);
      const chars = Array.from(before);
      const lastChar = chars[chars.length - 1] ?? '';
      const deleteFrom = start - lastChar.length;
      this.textarea.setRangeText('', deleteFrom, start, 'end');
      this.emitStats();
    }
  }

  clear(): void {
    this.textarea.value = '';
    this.textarea.setSelectionRange(0, 0);
    this.emitStats();
  }

  getValue(): string {
    return this.textarea.value;
  }

  getStats(): EditorStats {
    const text = this.textarea.value;
    const trimmed = text.trim();
    const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
    return {
      characters: text.length,
      words,
    };
  }

  async copyToClipboard(): Promise<boolean> {
    const text = this.textarea.value;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }

    try {
      const prevStart = this.textarea.selectionStart;
      const prevEnd = this.textarea.selectionEnd;
      this.textarea.focus();
      this.textarea.select();
      const ok = document.execCommand('copy');
      this.textarea.setSelectionRange(prevStart, prevEnd);
      return ok;
    } catch {
      return false;
    }
  }

  private emitStats(): void {
    this.onChange?.(this.getStats());
  }
}
