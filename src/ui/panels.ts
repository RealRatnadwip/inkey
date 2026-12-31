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
  fragment.append(h('div', { class: 'btn-row' }, [cornerBtn]));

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
  paperMs: number;
  paperHz: number;
  contact: number;
  keys: number;
  paper: string;
  hand: string;
  onSensitivity: (value: number) => void;
  onMode: (mode: 'hand' | 'screen') => void;
  onSetup: () => void;
  onRescan: () => void;
  onCorners: () => void;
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
      h('dd', { text: String(props.keys) }),
      h('dt', { text: 'Hand model' }),
      h('dd', { text: props.hand }),
      h('dt', { text: 'Contact' }),
      h('dd', { text: props.contact.toFixed(2) }),
      h('dt', { text: 'Loop' }),
      h('dd', { text: `${props.fps} fps, sheet ${props.paperHz} Hz at ${props.paperMs.toFixed(1)} ms` }),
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
        class: 'btn btn-ghost',
        type: 'button',
        text: 'Setup',
        onclick: props.onSetup,
      }),
    ]),
  );

  return fragment;
}
