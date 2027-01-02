import { describe, expect, it } from 'vitest';

import type { MenuGroup, MenuGroupId } from './menu.js';
import { phoneBarOf } from './phone-bar.js';

const group = (id: MenuGroupId, ...apps: readonly string[]): MenuGroup => ({
  id,
  items: apps.map((app) => ({ to: `/apps/${app}`, label: app, icon: 'sun', isFailed: false })),
});
const MAIN = group('main', 'overview', 'drivers');
const APPS = group('apps', 'acme.solar-board/roof');
const MANAGE = group('manage', 'config', 'plugins', 'access');
const DIAGNOSE = group('diagnose', 'logs', 'console');

/** What each entry of the bar is: the label of its item, or the id of its sheet. */
const entries = (menu: readonly MenuGroup[]): readonly string[] =>
  phoneBarOf(menu).map((entry) => (entry.kind === 'item' ? entry.item.label : `sheet ${entry.id}`));
const sheet = (menu: readonly MenuGroup[], id: 'apps' | 'more'): readonly MenuGroup[] =>
  phoneBarOf(menu).flatMap((entry) =>
    entry.kind === 'sheet' && entry.id === id ? entry.groups : [],
  );

describe('phoneBarOf', () => {
  it('[34-02-01 §10] with one app instance it has Apps', () => {
    expect(entries([MAIN, APPS, MANAGE, DIAGNOSE])).toEqual([
      'overview',
      'drivers',
      'config',
      'sheet apps',
      'sheet more',
    ]);
  });

  it('[34-02-01 §10] with none it has Logs', () => {
    expect(entries([MAIN, MANAGE, DIAGNOSE])).toEqual([
      'overview',
      'drivers',
      'config',
      'logs',
      'sheet more',
    ]);
  });

  it('[34-02-01 §4.2] Apps opens the Apps group; More has Apps, Manage and Diagnose', () => {
    const menu = [MAIN, APPS, MANAGE, DIAGNOSE];

    expect(sheet(menu, 'apps')).toEqual([APPS]);
    expect(sheet(menu, 'more')).toEqual([APPS, MANAGE, DIAGNOSE]);
    expect(sheet([MAIN, MANAGE, DIAGNOSE], 'more')).toEqual([MANAGE, DIAGNOSE]);
  });

  it('[34-02-01 §4.2] an app that is not in the menu is not in the bar', () => {
    expect(entries([group('main', 'drivers'), group('manage', 'access')])).toEqual([
      'drivers',
      'sheet more',
    ]);
    expect(entries([APPS])).toEqual(['sheet apps', 'sheet more']);
  });
});
