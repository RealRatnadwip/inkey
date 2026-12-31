import { SPECIAL_CHOICES } from '../store';
import type { Key, KeyKind } from '../keyboard/keys';

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (value !== undefined && value !== null) {
      node.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function row(label: string, ...controls: Child[]): HTMLElement {
  return h('div', { class: 'row' }, [h('span', { class: 'row-label', text: label }), ...controls]);
}

export interface SetupProps {
  mode: 'hand' | 'screen';
  hasCamera: boolean;
  onStart: () => void;
  onScan: () => void;
  onCorners: () => void;
  onDemo: () => void;
  onMode: (mode: 'hand' | 'screen') => void;
}

export function renderSetup(props: SetupProps): DocumentFragment {
  const fragment = document.createDocumentFragment();

  fragment.append(
    h('p', { class: 'lede' }, [
      'Draw closed boxes on an A4 sheet, write one character inside each, then point the camera at the sheet.',
    ]),
  );

  fragment.append(
    h('ol', { class: 'steps' }, [
      h('li', { text: 'Start the camera and let the blue outline settle on the paper.' }),
      h('li', { text: 'Scan the sheet. Every closed box you drew becomes a key.' }),
      h('li', { text: 'Label the keys once. The sheet is remembered next time.' }),
    ]),
  );

  const startBtn = h('button', {
    class: 'btn btn-primary',
    type: 'button',
    text: props.hasCamera ? 'Restart camera' : 'Start camera',
    onclick: props.onStart,
  });
  const scanBtn = h('button', {
    class: 'btn',
    type: 'button',
    text: 'Scan sheet',
    onclick: props.onScan,
  });
  const cornerBtn = h('button', {
    class: 'btn btn-ghost',
    type: 'button',
    text: 'Set corners by hand',
    onclick: props.onCorners,
  });

  fragment.append(h('div', { class: 'btn-row' }, [startBtn, scanBtn]));
  const demoBtn = h('button', {
    class: 'btn btn-ghost',
    type: 'button',
    text: 'Try the demo sheet',
    onclick: props.onDemo,
  });

  fragment.append(h('div', { class: 'btn-row' }, [cornerBtn, demoBtn]));

  fragment.append(
    row(
      'Input',
      h('div', { class: 'segmented' }, [
        h('button', {
          class: `seg ${props.mode === 'hand' ? 'is-on' : ''}`,
          type: 'button',
          text: 'Finger',
          onclick: () => props.onMode('hand'),
        }),
        h('button', {
          class: `seg ${props.mode === 'screen' ? 'is-on' : ''}`,
          type: 'button',
          text: 'Screen tap',
          onclick: () => props.onMode('screen'),
        }),
      ]),
    ),
  );

  fragment.append(
    h('p', { class: 'note' }, [
      'Finger mode tracks your index fingertip with the camera. Screen tap types when you touch the key on the screen instead, which is useful when the phone is close and your hand covers the sheet.',
    ]),
  );

  return fragment;
}

export interface LabelsProps {
  keys: Key[];
  onLabel: (index: number, value: string) => void;
  onKind: (index: number, kind: KeyKind) => void;
  onDone: () => void;
}

export function renderLabels(props: LabelsProps): DocumentFragment {
  const fragment = document.createDocumentFragment();

  fragment.append(
    h('p', { class: 'lede' }, [
      'Keys are numbered in reading order and outlined on the sheet. Type the character for each one.',
    ]),
  );

  const list = h('div', { class: 'key-list' });

  props.keys.forEach((key, index) => {
    const input = h('input', {
      class: 'label-input',
      type: 'text',
      maxlength: '3',
      inputmode: 'text',
      autocapitalize: 'off',
      autocomplete: 'off',
      spellcheck: 'false',
      value: key.kind === 'char' ? key.label : '',
      placeholder: 'char',
    }) as HTMLInputElement;

    input.addEventListener('input', () => {
      const value = input.value.trim();
      if (value.length > 0) {
        props.onLabel(index, value);
        select.value = 'char';
      }
    });

    const select = h('select', { class: 'kind-select' }, [
      h('option', { value: 'char', text: 'character' }),
      ...SPECIAL_CHOICES.map((choice) =>
        h('option', { value: choice.kind, text: choice.label.toLowerCase() }),
      ),
    ]) as HTMLSelectElement;

    select.value = key.kind;
    select.addEventListener('change', () => {
      const kind = select.value as KeyKind;
      props.onKind(index, kind);
      if (kind !== 'char') input.value = '';
      else input.focus();
    });

    list.append(
      h('div', { class: 'key-row' }, [
        h('span', { class: 'key-index', text: String(index + 1) }),
        input,
        select,
      ]),
    );
  });

  fragment.append(list);
  fragment.append(
    h('div', { class: 'btn-row sticky' }, [
      h('button', {
        class: 'btn btn-primary',
        type: 'button',
        text: 'Save and start typing',
        onclick: props.onDone,
      }),
    ]),
  );

  return fragment;
}

export interface MenuProps {
  mode: 'hand' | 'screen';
  sensitivity: number;
  fps: number;
  contact: number;
  keys: number;
  flagged: number;
  paper: string;
  hand: string;
  reader: string;
  readerOn: boolean;
  samples: number;
  lastScan: { keys: number; read: number; flagged: number } | null;
  demo: boolean;
  onReader: (on: boolean) => void;
  onExportSamples: () => void;
  onClearSamples: () => void;
  onSensitivity: (value: number) => void;
  onMode: (mode: 'hand' | 'screen') => void;
  onSetup: () => void;
  onRescan: () => void;
  onCorners: () => void;
  onDemo: () => void;
  onLabels: () => void;
}

export function renderMenu(props: MenuProps): DocumentFragment {
  const fragment = document.createDocumentFragment();

  fragment.append(
    row(
      'Input',
      h('div', { class: 'segmented' }, [
        h('button', {
          class: `seg ${props.mode === 'hand' ? 'is-on' : ''}`,
          type: 'button',
          text: 'Finger',
          onclick: () => props.onMode('hand'),
        }),
        h('button', {
          class: `seg ${props.mode === 'screen' ? 'is-on' : ''}`,
          type: 'button',
          text: 'Screen tap',
          onclick: () => props.onMode('screen'),
        }),
      ]),
    ),
  );

  const slider = h('input', {
    class: 'slider',
    type: 'range',
    min: '0.4',
    max: '0.85',
    step: '0.01',
    value: String(props.sensitivity),
  }) as HTMLInputElement;
  const value = h('span', { class: 'row-value', text: props.sensitivity.toFixed(2) });
  slider.addEventListener('input', () => {
    const next = Number(slider.value);
    value.textContent = next.toFixed(2);
    props.onSensitivity(next);
  });

  fragment.append(
    row(
      'Reader',
      h('div', { class: 'segmented' }, [
        h('button', {
          class: `seg ${props.readerOn ? '' : 'is-on'}`,
          type: 'button',
          text: 'Off',
          onclick: () => props.onReader(false),
        }),
        h('button', {
          class: `seg ${props.readerOn ? 'is-on' : ''}`,
          type: 'button',
          text: 'Read keys',
          onclick: () => props.onReader(true),
        }),
      ]),
    ),
  );
  fragment.append(
    h('p', { class: 'note' }, [
      props.readerOn
        ? 'The reader guesses each key and flags the ones it is unsure about. Tap Fix to correct one; every correction is saved on this device as a sample for its training.'
        : 'Every key is labelled by hand, as before. Turn the reader on to have it guess and flag instead.',
    ]),
  );

  fragment.append(row('Touch threshold', slider, value));
  fragment.append(
    h('p', { class: 'note' }, [
      'Lower means a lighter tap registers. Raise it if the text types while your finger is still in the air.',
    ]),
  );

  fragment.append(
    h('dl', { class: 'stats' }, [
      h('dt', { text: 'Sheet' }),
      h('dd', { text: props.paper }),
      h('dt', { text: 'Keys' }),
      h('dd', { text: `${props.keys}, ${props.flagged} flagged` }),
      h('dt', { text: 'Last scan' }),
      h('dd', {
        text: props.lastScan
          ? `${props.lastScan.read} of ${props.lastScan.keys} read`
          : 'not scanned yet',
      }),
      h('dt', { text: 'Reader' }),
      h('dd', { text: props.reader }),
      h('dt', { text: 'Hand model' }),
      h('dd', { text: props.hand }),
      h('dt', { text: 'Contact' }),
      h('dd', { text: props.contact.toFixed(2) }),
      h('dt', { text: 'Loop' }),
      h('dd', { text: `${props.fps} fps` }),
    ]),
  );

  fragment.append(
    h('div', { class: 'btn-row' }, [
      h('button', {
        class: 'btn',
        type: 'button',
        text: 'Scan sheet again',
        onclick: props.onRescan,
      }),
      h('button', {
        class: 'btn btn-ghost',
        type: 'button',
        text: 'Set corners',
        onclick: props.onCorners,
      }),
    ]),
  );
  fragment.append(
    h('div', { class: 'btn-row' }, [
      h('button', {
        class: 'btn',
        type: 'button',
        text: 'Fix labels',
        onclick: props.onLabels,
      }),
      h('button', {
        class: 'btn btn-ghost',
        type: 'button',
        text: props.demo ? 'Demo sheet again' : 'Try the demo sheet',
        onclick: props.onDemo,
      }),
    ]),
  );
  fragment.append(
    h('div', { class: 'btn-row' }, [
      h('button', {
        class: 'btn',
        type: 'button',
        text: props.samples > 0 ? `Export ${props.samples} samples` : 'Export samples',
        onclick: props.onExportSamples,
      }),
      h('button', {
        class: 'btn btn-ghost',
        type: 'button',
        text: 'Clear samples',
        onclick: props.onClearSamples,
      }),
    ]),
  );
  fragment.append(
    h('p', { class: 'note' }, [
      'Samples stay on this device: one 28x28 crop for every key you label by hand. Export them to train the reader on your handwriting.',
    ]),
  );

  fragment.append(
    h('div', { class: 'btn-row' }, [
      h('button', {
        class: 'btn btn-ghost',
        type: 'button',
        text: 'Setup',
        onclick: props.onSetup,
      }),
    ]),
  );

  return fragment;
}

export interface FixerProps {
  index: number;
  key: Key;
  onPick: (label: string) => void;
  onDone: () => void;
}

/** One key, one tap. Candidates first, then the special keys, then free text. */
export function renderFixer(props: FixerProps): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const seen = new Set<string>();

  fragment.append(
    h('p', { class: 'lede' }, [
      `The reader was not sure about this one${props.key.note ? ` (${props.key.note})` : ''}. Pick the character, or type it.`,
    ]),
  );

  const chips = h('div', { class: 'chips' });
  for (const candidate of props.key.candidates ?? []) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    chips.append(
      h('button', {
        class: 'chip',
        type: 'button',
        text: candidate,
        onclick: () => props.onPick(candidate),
      }),
    );
  }
  for (const special of SPECIAL_CHOICES) {
    chips.append(
      h('button', {
        class: 'chip',
        type: 'button',
        text: special.label,
        onclick: () => props.onPick(special.label),
      }),
    );
  }
  fragment.append(chips);

  const input = h('input', {
    class: 'label-input',
    type: 'text',
    maxlength: '3',
    autocapitalize: 'off',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'type it',
  }) as HTMLInputElement;
  input.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key === 'Enter' && input.value.trim().length > 0) {
      props.onPick(input.value.trim());
    }
  });
  fragment.append(h('div', { class: 'key-row' }, [input]));

  fragment.append(
    h('div', { class: 'btn-row sticky' }, [
      h('button', {
        class: 'btn btn-primary',
        type: 'button',
        text: 'Done',
        onclick: props.onDone,
      }),
    ]),
  );

  return fragment;
}
