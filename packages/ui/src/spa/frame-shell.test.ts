import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';
import { computed } from 'vue';

import { createFrameShell } from './frame-shell.js';

const ROOF = '/apps/acme.solar-board/roof';
const YARD = '/apps/acme.solar-board/yard';

describe('createFrameShell', () => {
  it('[34-02-01 §4.1] a label set at runtime is the one of its namespace, and who shows it follows', () => {
    const shell = createFrameShell(new FakeLogger());
    const shown = computed(() => Object.fromEntries(shell.menuLabels.value));
    expect(shown.value).toEqual({});

    shell.setMenuLabel(ROOF, { en: 'Roof 4 kW' });
    shell.setMenuLabel(YARD, 'Yard');
    expect(shown.value).toEqual({ [ROOF]: { en: 'Roof 4 kW' }, [YARD]: 'Yard' });

    shell.setMenuLabel(ROOF, { en: 'Roof 5 kW' });
    expect(shown.value).toEqual({ [ROOF]: { en: 'Roof 5 kW' }, [YARD]: 'Yard' });
  });

  it('[34-02-03 §5] the page of a view is the one the frame shows, until it closes', () => {
    const shell = createFrameShell(new FakeLogger());

    const view = shell.openPage();
    view.page.title('History');
    expect(shell.page.value.title).toBe('History');

    view.close();
    expect(shell.page.value.title).toBeUndefined();
  });
});
