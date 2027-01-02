import type { LocalizedText } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import type { AppInstance } from '../app-instance.js';
import { appEntry } from '../testing/spa-fixtures.js';
import type { AppEntry } from './app-entry.js';
import { itemAt, menuOf, type MenuGroup, type MenuSources } from './menu.js';

const BUILT_IN = ['overview', 'drivers', 'config', 'plugins', 'access', 'logs', 'console'].map(
  (id) => appEntry(id, 'fixed'),
);
const SOLAR = appEntry('acme.solar-board', 'multi');
const METER = appEntry('acme.meter', 'single');
const STATUS = appEntry('acme.status', 'fixed');

const ROOF = '/apps/acme.solar-board/roof';
const YARD = '/apps/acme.solar-board/yard';

const instance = (app: AppEntry, label: LocalizedText): AppInstance => ({
  app: app.id,
  label,
  config: {},
});

const menu = (sources: Partial<MenuSources>): readonly MenuGroup[] =>
  menuOf({
    apps: [],
    instances: {},
    labels: new Map(),
    failedApps: new Set(),
    languages: ['en'],
    ...sources,
  });

/** Each group with where its items lead. */
const paths = (groups: readonly MenuGroup[]): readonly unknown[] =>
  groups.map(({ id, items }) => [id, items.map(({ to }) => to)]);
/** The labels of all items, in order. */
const labels = (groups: readonly MenuGroup[]): readonly string[] =>
  groups.flatMap(({ items }) => items.map(({ label }) => label));

describe('menuOf', () => {
  it.each([
    ['as in the design', [...BUILT_IN, STATUS]],
    ['turned around', [...BUILT_IN, STATUS].toReversed()],
  ])(
    '[34-02-01 §10] the groups and their order do not follow plugins.json: %s',
    (_name, apps: readonly AppEntry[]) => {
      expect(paths(menu({ apps }))).toEqual([
        ['main', ['/apps/overview', '/apps/drivers']],
        ['apps', ['/apps/acme.status']],
        ['manage', ['/apps/config', '/apps/plugins', '/apps/access']],
        ['diagnose', ['/apps/logs', '/apps/console']],
      ]);
    },
  );

  it('[34-02-01 §4.1] an app that is not in plugins.json has no item, and an empty group is absent', () => {
    const apps = BUILT_IN.filter(({ id }) => ['drivers', 'access'].includes(id));

    expect(paths(menu({ apps }))).toEqual([
      ['main', ['/apps/drivers']],
      ['manage', ['/apps/access']],
    ]);
    expect(menu({})).toEqual([]);
  });

  it('[34-02-01 §4.1] the other apps are in Apps, by the label that is shown', () => {
    const groups = menu({
      apps: [STATUS, SOLAR, METER],
      instances: {
        a: instance(SOLAR, { en: 'Yard', cs: 'Dvůr' }),
        b: instance(SOLAR, { en: 'Attic', cs: 'Podkroví' }),
        m: instance(METER, 'Meter'),
      },
      languages: ['cs'],
    });

    expect(groups.map(({ id }) => id)).toEqual(['apps']);
    expect(labels(groups)).toEqual(['Dvůr', 'Podkroví', 'The acme.meter', 'The acme.status']);
  });

  it('[34-02-01 §10] a `multi` app gives one item per instance, with its label and its namespace', () => {
    const groups = menu({
      apps: [SOLAR],
      instances: { roof: instance(SOLAR, { en: 'Roof' }), yard: instance(SOLAR, 'Yard') },
    });

    expect(groups).toEqual([
      {
        id: 'apps',
        items: [
          { to: ROOF, label: 'Roof', icon: 'sun', isFailed: false },
          { to: YARD, label: 'Yard', icon: 'sun', isFailed: false },
        ],
      },
    ]);
  });

  it('[34-02-01 §4.1] a `single` app has one item with an instance, and none without', () => {
    const apps = [METER];

    expect(menu({ apps })).toEqual([]);
    expect(paths(menu({ apps, instances: { m1: instance(METER, 'Hall') } }))).toEqual([
      ['apps', ['/apps/acme.meter']],
    ]);
  });

  it('[34-02-03 §8] before the instances came only the `fixed` apps have an item', () => {
    const groups = menu({ apps: [STATUS, METER, SOLAR], instances: undefined });

    expect(paths(groups)).toEqual([['apps', ['/apps/acme.status']]]);
  });

  it('[34-02-01 §4.1] the label is `app.menu.label`, else `meta.label`, also of a `single` app', () => {
    const named = (app: AppEntry, label: LocalizedText): AppEntry => ({
      ...app,
      app: { ...app.app, menu: { ...app.app.menu, label } },
    });
    const instances = { m1: instance(METER, 'Hall') };

    expect(labels(menu({ apps: [METER, STATUS], instances }))).toEqual([
      'The acme.meter',
      'The acme.status',
    ]);
    expect(
      labels(
        menu({ apps: [named(METER, { en: 'Energy' }), named(STATUS, { en: 'State' })], instances }),
      ),
    ).toEqual(['Energy', 'State']);
  });

  it('[34-02-01 §10] `setLabel` changes only its own item, also between two instances of one app', () => {
    const sources = {
      apps: [STATUS, SOLAR],
      instances: { roof: instance(SOLAR, 'Roof'), yard: instance(SOLAR, 'Yard') },
    };
    const labelOf = (groups: readonly MenuGroup[]): unknown =>
      Object.fromEntries(groups.flatMap(({ items }) => items.map(({ to, label }) => [to, label])));

    expect(labelOf(menu({ ...sources, labels: new Map([[ROOF, { en: 'Roof 4 kW' }]]) }))).toEqual({
      [ROOF]: 'Roof 4 kW',
      [YARD]: 'Yard',
      '/apps/acme.status': 'The acme.status',
    });
  });

  it('[34-04-04 §9] an added instance appears, a removed one goes', () => {
    const apps = [SOLAR];
    const roof = instance(SOLAR, 'Roof');
    const yard = instance(SOLAR, 'Yard');

    expect(labels(menu({ apps, instances: { roof } }))).toEqual(['Roof']);
    expect(labels(menu({ apps, instances: { roof, yard } }))).toEqual(['Roof', 'Yard']);
    expect(labels(menu({ apps, instances: { yard } }))).toEqual(['Yard']);
  });

  it('[34-02-03 §11] an app that failed to load keeps its items, marked failed', () => {
    const [apps] = menu({
      apps: [STATUS, SOLAR],
      instances: { roof: instance(SOLAR, 'Roof'), yard: instance(SOLAR, 'Yard') },
      failedApps: new Set([SOLAR.id]),
    });

    expect(apps?.items.map(({ to, isFailed }) => [to, isFailed])).toEqual([
      [ROOF, true],
      ['/apps/acme.status', false],
      [YARD, true],
    ]);
  });

  it('[34-02-03 §11] an instance with `issues` keeps its item; one whose app is gone has none', () => {
    const issue = { path: ['config'], code: 'required', message: { en: 'missing' } } as const;
    const groups = menu({
      apps: [SOLAR],
      instances: {
        roof: { ...instance(SOLAR, 'Roof'), issues: [issue] },
        old: { ...instance(appEntry('acme.gone'), 'Old'), issues: [issue] },
      },
    });

    expect(paths(groups)).toEqual([['apps', [ROOF]]]);
  });
});

describe('itemAt', () => {
  const groups: readonly MenuGroup[] = [
    {
      id: 'main',
      items: [{ to: '/apps/drivers', label: 'Drivers', icon: 'driver', isFailed: false }],
    },
    {
      id: 'apps',
      items: [
        { to: ROOF, label: 'Roof', icon: 'sun', isFailed: false },
        { to: `${ROOF}2`, label: 'Roof 2', icon: 'sun', isFailed: false },
      ],
    },
  ];

  it.each([
    [ROOF, 'Roof'],
    [`${ROOF}/`, 'Roof'],
    [`${ROOF}/history`, 'Roof'],
    [`${ROOF}2/history`, 'Roof 2'],
    ['/apps/drivers/ext1/1.ao.1', 'Drivers'],
  ])('[34-02-01 §4.3] the item of a path is the one of its namespace: %s', (path, label) => {
    expect(itemAt(groups, path)?.label).toBe(label);
  });

  it.each(['/', '/apps/acme.solar-board/attic', '/apps/drivers2'])(
    '[34-02-01 §4.3] a path in no namespace of the menu has no item: %s',
    (path) => {
      expect(itemAt(groups, path)).toBeUndefined();
    },
  );
});
