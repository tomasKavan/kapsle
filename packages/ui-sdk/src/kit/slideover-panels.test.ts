import { describe, expect, it } from 'vitest';

import { closePanel, openPanel } from './slideover-panels.js';

const DEVICE = { id: 'device', title: '1.ao.1' };
const SETTINGS = { id: 'settings', title: 'Unit 1 · settings' };
const THIRD = { id: 'third', title: 'One more' };

describe('the levels of a slideover', () => {
  it('[34-02-01 §6] two levels open, the lower one first', () => {
    expect(openPanel([], DEVICE)).toEqual({ ok: true, panels: [DEVICE] });
    expect(openPanel([DEVICE], SETTINGS)).toEqual({ ok: true, panels: [DEVICE, SETTINGS] });
  });

  it('[34-02-01 §6] a third level is refused', () => {
    expect(openPanel([DEVICE, SETTINGS], THIRD)).toEqual({ ok: false, kind: 'too-many-levels' });
  });

  it('[34-02-01 §6] closing level 2 leaves level 1', () => {
    expect(closePanel([DEVICE, SETTINGS], 2)).toEqual([DEVICE]);
  });

  it('[34-02-01 §6] closing level 1 closes both', () => {
    expect(closePanel([DEVICE, SETTINGS], 1)).toEqual([]);
    expect(closePanel([DEVICE], 1)).toEqual([]);
  });

  it('[34-02-01 §6] closing a level that is not open changes nothing', () => {
    expect(closePanel([DEVICE], 2)).toEqual([DEVICE]);
    expect(closePanel([], 1)).toEqual([]);
  });
});
