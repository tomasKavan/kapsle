import type { AppRoute } from '@kapsle/ui-sdk';
import { describe, expect, it } from 'vitest';

import type { AppInstance, AppInstances } from '../app-instance.js';
import { appEntry } from '../testing/spa-fixtures.js';
import { namespaceOf, openApp, pathInside, routesIn } from './routes.js';

const LOGS = appEntry('logs', 'fixed');
const METER = appEntry('acme.meter', 'single');
const SOLAR = appEntry('acme.solar-board', 'multi');
const APPS = [LOGS, METER, SOLAR];

const instance = (app: string, label: string, config: AppInstance['config']): AppInstance => ({
  app,
  label,
  config,
});
const BROKEN: AppInstance = {
  ...instance('acme.solar-board', 'Shed', {}),
  issues: [{ path: ['config', 'inverter'], code: 'required', message: { en: 'missing' } }],
};
const INSTANCES: AppInstances = {
  m1: instance('acme.meter', 'Meter', { unit: 'kWh' }),
  roof: instance('acme.solar-board', 'Roof', { inverter: 'inv1' }),
  yard: instance('acme.solar-board', 'Yard', { inverter: 'inv2' }),
  shed: BROKEN,
};

describe('openApp', () => {
  it.each(['/apps/logs', '/apps/logs/', '/apps/logs/today/errors'])(
    '[34-02-03 §9] a fixed app is one instance, also before the instances came: %s',
    (path) => {
      for (const instances of [undefined, INSTANCES]) {
        expect(openApp(path, APPS, instances)).toEqual({
          kind: 'view',
          app: LOGS,
          instance: { id: 'logs', label: LOGS.meta.label, config: null },
          namespace: '/apps/logs',
        });
      }
    },
  );

  it('[34-02-03 §9] a single app has no instance in its path', () => {
    expect(openApp('/apps/acme.meter/today', APPS, INSTANCES)).toEqual({
      kind: 'view',
      app: METER,
      instance: { id: 'm1', label: 'Meter', config: { unit: 'kWh' } },
      namespace: '/apps/acme.meter',
    });
  });

  it.each([
    ['roof', 'Roof', 'inv1'],
    ['yard', 'Yard', 'inv2'],
  ])('[34-02-03 §9] the path of a multi app names its instance: %s', (id, label, inverter) => {
    for (const path of [`/apps/acme.solar-board/${id}`, `/apps/acme.solar-board/${id}/history`]) {
      expect(openApp(path, APPS, INSTANCES)).toEqual({
        kind: 'view',
        app: SOLAR,
        instance: { id, label, config: { inverter } },
        namespace: `/apps/acme.solar-board/${id}`,
      });
    }
  });

  it('[34-02-03 §5] an instance with `issues` opens no view', () => {
    expect(openApp('/apps/acme.solar-board/shed/history', APPS, INSTANCES)).toEqual({
      kind: 'broken-instance',
      app: SOLAR,
      id: 'shed',
      instance: BROKEN,
    });
  });

  it.each([
    ['one that does not exist', 'attic'],
    ['one of another app', 'm1'],
    ['a name every object has', 'constructor'],
  ])('[34-02-03 §5] an instance that is not there opens no view: %s', (_name, id) => {
    expect(openApp(`/apps/acme.solar-board/${id}`, APPS, INSTANCES)).toEqual({
      kind: 'no-instance',
      app: SOLAR,
      id,
    });
  });

  it('[34-02-03 §5] a multi app without an instance in its path, and a single app without one, open no view', () => {
    expect(openApp('/apps/acme.solar-board', APPS, INSTANCES)).toEqual({
      kind: 'no-instance',
      app: SOLAR,
    });
    expect(openApp('/apps/acme.meter', APPS, {})).toEqual({ kind: 'no-instance', app: METER });
  });

  it.each([
    ['/apps/acme.meter', METER],
    ['/apps/acme.solar-board/roof/history', SOLAR],
  ])('[34-02-03 §8] before the instances came %s waits', (path, app) => {
    expect(openApp(path, APPS, undefined)).toEqual({ kind: 'waiting', app });
  });

  it('[34-02-03 §9] an id nobody has is no app', () => {
    expect(openApp('/apps/acme.gone/x', APPS, INSTANCES)).toEqual({
      kind: 'unknown-app',
      appId: 'acme.gone',
    });
  });
});

describe('namespaceOf', () => {
  it('[34-02-03 §9] only a multi app has its instance in the namespace', () => {
    expect(namespaceOf(LOGS, 'logs')).toBe('/apps/logs');
    expect(namespaceOf(METER, 'm1')).toBe('/apps/acme.meter');
    expect(namespaceOf(SOLAR, 'roof')).toBe('/apps/acme.solar-board/roof');
  });
});

describe('pathInside', () => {
  const ROOF = '/apps/acme.solar-board/roof';

  it.each([
    ['history', `${ROOF}/history`],
    ['history/today', `${ROOF}/history/today`],
    ['history?range=7d#top', `${ROOF}/history?range=7d#top`],
    ['', ROOF],
  ])('[34-02-03 §5] a path is relative to the namespace: %j', (path, expected) => {
    expect(pathInside(ROOF, path)).toBe(expected);
  });

  it.each([
    '..',
    '../yard/history',
    '../roof2',
    'history/../../yard',
    '/logs',
    '/apps/logs',
    '/../../logs',
    '%2e%2e/%2E%2E/logs',
    '..\\..\\logs',
    '//evil.example/x',
    'https://evil.example/x',
    'javascript:alert(1)',
  ])('[34-02-03 §5] it never leaves the namespace: %s', (path) => {
    const origin = 'http://node.example';

    // as a browser reads it: it resolves `..` in each of its spellings
    const url = new URL(pathInside(ROOF, path), origin);

    expect(url.origin).toBe(origin);
    expect(`${url.pathname}/`.startsWith(`${ROOF}/`)).toBe(true);
  });
});

describe('routesIn', () => {
  const view = (): Promise<object> => Promise.resolve({});
  const detail = (): Promise<object> => Promise.resolve({});
  const ROUTES: readonly AppRoute[] = [
    { path: '', component: view },
    {
      path: 'history',
      name: 'history',
      component: view,
      children: [{ path: ':day', name: 'day', component: detail }],
    },
  ];
  const namesOf = (routes: readonly AppRoute[]): readonly string[] =>
    routes.flatMap(({ name, children = [] }) => [
      ...(name === undefined ? [] : [name]),
      ...namesOf(children),
    ]);

  it('[34-02-03 §9] the routes of two instances have no name in common', () => {
    const names = ['/apps/acme.solar-board/roof', '/apps/acme.solar-board/yard'].flatMap(
      (namespace) => namesOf(routesIn(namespace, ROUTES)),
    );

    expect(names).toHaveLength(4);
    expect(new Set(names).size).toBe(4);
  });

  it('[34-02-03 §9] paths, views and children stay as the app gave them', () => {
    const [board, history] = routesIn('/apps/acme.solar-board/roof', ROUTES);

    expect(board).toEqual({ path: '', component: view });
    expect(history).toMatchObject({
      path: 'history',
      component: view,
      children: [{ path: ':day', component: detail }],
    });
  });
});
