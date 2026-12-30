export interface EditorStats {
  characters: number;
  words: number;
  lines: number;
}

export class Editor {
  private readonly textarea: HTMLTextAreaElement;
  private readonly onChange: (stats: EditorStats) => void;

  constructor(textarea: HTMLTextAreaElement, onChange: (stats: EditorStats) => void) {
    this.textarea = textarea;
    this.onChange = onChange;
    this.textarea.addEventListener('input', () => this.onChange(this.stats()));
    this.onChange(this.stats());
  }

  get text(): string {
    return this.textarea.value;
  }

  insert(text: string): void {
    if (!text) return;
    const start = this.textarea.selectionStart ?? this.textarea.value.length;
    const end = this.textarea.selectionEnd ?? this.textarea.value.length;
    this.textarea.setRangeText(text, start, end, 'end');
    this.textarea.dispatchEvent(new Event('input'));
  }

  deleteBack(count = 1): void {
    const start = this.textarea.selectionStart ?? 0;
    const end = this.textarea.selectionEnd ?? 0;
    if (start !== end) {
      this.textarea.setRangeText('', start, end, 'end');
    } else {
      if (start === 0) return;
      const from = Math.max(0, start - count);
      this.textarea.setRangeText('', from, start, 'end');
      this.textarea.selectionStart = from;
      this.textarea.selectionEnd = from;
    }
    this.textarea.dispatchEvent(new Event('input'));
  }

  clear(): void {
    this.textarea.value = '';
    this.textarea.dispatchEvent(new Event('input'));
  }

  focus(): void {
    this.textarea.focus({ preventScroll: true });
  }

  async copy(): Promise<boolean> {
    const text = this.textarea.value;
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        this.textarea.select();
        const ok = document.execCommand('copy');
        this.textarea.setSelectionRange(text.length, text.length);
        return ok;
      } catch {
        return false;
      }
    }
  }

  stats(): EditorStats {
    const value = this.textarea.value;
    const words = value.trim().length === 0 ? 0 : value.trim().split(/\s+/).length;
    return {
      characters: value.length,
      words,
      lines: value.length === 0 ? 0 : value.split('\n').length,
    };
  }
}
