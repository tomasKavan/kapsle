import { resolveText } from '@kapsle/module-sdk';
import type { PageAction } from '@kapsle/ui-sdk';
import { describe, expect, it } from 'vitest';

import type { MenuItem } from './menu.js';
import { pageHeaderOf, type PageHeader } from './page-header.js';
import type { PageContent } from './page-stack.js';

const ROOF = '/apps/acme.solar-board/roof';
const ITEM: MenuItem = { to: ROOF, label: 'Roof', icon: 'sun', isFailed: false };

const header = (content: Partial<PageContent>, path = ROOF): PageHeader =>
  pageHeaderOf({ crumbs: [], actions: [], ...content }, { item: ITEM, path }, (text) =>
    resolveText(text, ['cs']),
  );

describe('pageHeaderOf', () => {
  it('[34-02-01 §4.4] the menu label is the first crumb, then those of `page.crumbs`', () => {
    const { title, crumbs } = header(
      {
        title: { en: 'Monday', cs: 'Pondělí' },
        crumbs: [{ label: { en: 'History', cs: 'Historie' }, to: `${ROOF}/history` }],
      },
      `${ROOF}/history/monday`,
    );

    expect(title).toBe('Pondělí');
    expect(crumbs).toEqual([
      { label: 'Roof', to: ROOF },
      { label: 'Historie', to: `${ROOF}/history` },
    ]);
  });

  it('[34-02-01 §4.4] a view that set nothing has the menu label as its title, and no crumb', () => {
    expect(header({})).toEqual({ title: 'Roof', crumbs: [], back: undefined, actions: [] });
    expect(header({ title: 'Roof' })).toMatchObject({ title: 'Roof', crumbs: [] });
  });

  it('[34-02-01 §4.4] the back arrow leads to the last crumb with a link', () => {
    const path = `${ROOF}/history/monday`;
    const history = { label: 'History', to: `${ROOF}/history` };

    expect(header({ title: 'Monday', crumbs: [history] }, path).back).toBe(history.to);
    expect(header({ title: 'Monday', crumbs: [history, { label: 'Week 1' }] }, path).back).toBe(
      history.to,
    );
    // only the crumb of the menu item has a link
    expect(header({ title: 'Monday', crumbs: [{ label: 'Week 1' }] }, path).back).toBe(ROOF);
  });

  it.each([ROOF, `${ROOF}/`])(
    '[34-02-01 §4.4] the first page of an app has no back arrow to itself: %s',
    (path) => {
      expect(header({ title: 'Board' }, path).back).toBeUndefined();
    },
  );

  it('[34-02-01 §4.4] at most one action is `primary`: of two, the first', () => {
    const ran: string[] = [];
    const action = (id: string, isPrimary: boolean): PageAction => ({
      id,
      label: id,
      ...(isPrimary ? { primary: true } : {}),
      run: () => {
        ran.push(id);
      },
    });

    const { actions } = header({
      actions: [action('export', false), action('save', true), action('apply', true)],
    });

    expect(actions.map(({ id, primary }) => [id, primary === true])).toEqual([
      ['export', false],
      ['save', true],
      ['apply', false],
    ]);
    for (const shown of actions) shown.run();
    expect(ran).toEqual(['export', 'save', 'apply']);
  });
});
