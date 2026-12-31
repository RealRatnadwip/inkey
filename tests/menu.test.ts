import { describe, expect, it } from 'vitest';
import { renderMenu } from '../src/ui/panels';
import { sheetIdFor } from '../src/learn/samples';

function menu(overrides: Partial<Parameters<typeof renderMenu>[0]> = {}) {
  const calls: string[] = [];
  const fragment = renderMenu({
    mode: 'hand',
    sensitivity: 0.6,
    fps: 30,
    contact: 0.2,
    keys: 21,
    flagged: 3,
    paper: 'tracked',
    hand: 'demo',
    reader: '84% on EMNIST',
    readerOn: false,
    samples: 0,
    lastScan: null,
    demo: false,
    onReader: (on) => calls.push(`reader:${on}`),
    onExportSamples: () => calls.push('export'),
    onClearSamples: () => calls.push('clear'),
    onSensitivity: () => calls.push('sensitivity'),
    onMode: () => calls.push('mode'),
    onSetup: () => calls.push('setup'),
    onRescan: () => calls.push('rescan'),
    onCorners: () => calls.push('corners'),
    onDemo: () => calls.push('demo'),
    onLabels: () => calls.push('labels'),
    ...overrides,
  });
  const host = document.createElement('div');
  host.append(fragment);
  return { host, calls };
}

function clickByText(host: HTMLElement, text: string): void {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  if (!button) throw new Error(`no button ${text}`);
  button.click();
}

describe('menu', () => {
  it('offers the reader as a switch, off by default', () => {
    const { host, calls } = menu();
    expect(host.textContent).toContain('Every key is labelled by hand');
    clickByText(host, 'Read keys');
    expect(calls).toEqual(['reader:true']);
  });

  it('explains what the reader does when it is on', () => {
    const { host } = menu({ readerOn: true });
    expect(host.textContent).toContain('flags the ones it is unsure about');
  });

  it('counts the samples it would export', () => {
    const { host, calls } = menu({ samples: 12 });
    expect(host.textContent).toContain('Export 12 samples');
    clickByText(host, 'Export 12 samples');
    clickByText(host, 'Clear samples');
    expect(calls).toEqual(['export', 'clear']);
  });

  it('says where samples are kept', () => {
    const { host } = menu();
    expect(host.textContent).toContain('Samples stay on this device');
  });
});

describe('sheet id', () => {
  it('is the same for the same layout and different for another', () => {
    const sheet = [
      { x: 0.1, y: 0.2 },
      { x: 0.3, y: 0.2 },
    ];
    const moved = [
      { x: 0.1, y: 0.2 },
      { x: 0.3, y: 0.4 },
    ];
    expect(sheetIdFor(sheet)).toBe(sheetIdFor([...sheet]));
    expect(sheetIdFor(sheet)).not.toBe(sheetIdFor(moved));
  });
});
