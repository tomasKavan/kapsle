import type { PageAction } from '@kapsle/ui-sdk';
import { describe, expect, it } from 'vitest';
import { computed } from 'vue';

import { createPageStack } from './page-stack.js';

const EMPTY = { crumbs: [], actions: [] };
const action = (id: string): PageAction => ({ id, label: id, run: () => undefined });
const banner = (text: string) => ({ tone: 'warning', text }) as const;

describe('createPageStack', () => {
  it('[34-02-03 §5] what a view sets is on the page, and who shows it follows', () => {
    const stack = createPageStack();
    const shown = computed(() => stack.content.value);
    expect(shown.value).toEqual(EMPTY);

    const { page } = stack.open();
    const save = action('save');
    page.title({ en: 'History' });
    page.crumbs([{ label: 'Days', to: '/apps/acme.status/days' }]);
    page.actions([save]);
    page.banner(banner('old'));

    expect(shown.value).toEqual({
      title: { en: 'History' },
      crumbs: [{ label: 'Days', to: '/apps/acme.status/days' }],
      actions: [save],
      banner: banner('old'),
    });
  });

  it('[34-02-01 §7] there is one page banner: a newer one replaces it', () => {
    const stack = createPageStack();
    const { page } = stack.open();
    const older = page.banner(banner('older'));
    const newer = page.banner(banner('newer'));
    expect(stack.content.value.banner).toEqual(banner('newer'));

    older.cancel();
    expect(stack.content.value.banner).toEqual(banner('newer'));

    newer.cancel();
    expect(stack.content.value.banner).toBeUndefined();
  });

  it('[34-02-01 §10] a closed page takes its title, crumbs, actions and banner with it', () => {
    const stack = createPageStack();
    const view = stack.open();
    const { page } = view;
    page.title('History');
    page.crumbs([{ label: 'Days' }]);
    page.actions([action('save')]);
    page.banner(banner('old'));

    view.close();
    expect(stack.content.value).toEqual(EMPTY);

    // a view may still be told something after it is gone
    page.title('Late');
    page.crumbs([{ label: 'Late' }]);
    page.actions([action('late')]);
    page.banner(banner('late'));
    expect(stack.content.value).toEqual(EMPTY);
  });

  it('[34-02-03 §5] the next view opens before the last one closes: what the next one set stays', () => {
    const stack = createPageStack();
    const last = stack.open();
    last.page.title('Board');
    last.page.actions([action('save')]);
    const cancelled = last.page.banner(banner('old'));

    const next = stack.open();
    next.page.title('History');
    next.page.crumbs([{ label: 'Days' }]);
    next.page.banner(banner('new'));
    last.close();
    cancelled.cancel();

    expect(stack.content.value).toEqual({
      title: 'History',
      crumbs: [{ label: 'Days' }],
      actions: [],
      banner: banner('new'),
    });
  });
});
