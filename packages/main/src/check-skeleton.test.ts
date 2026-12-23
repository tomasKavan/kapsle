import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { checkSkeleton } from './check-skeleton.js';
import type { MainConfig } from './main-config.js';
import { causes, contentsOf, fixture } from './testing/config-fixtures.js';

/** The skeleton check of one fixture, read as the static file. */
async function check(name: string) {
  const file = fixture(name);
  const { staticContent } = await contentsOf({ staticFile: file, dynamicFile: `${file}.none` });
  return checkSkeleton(staticContent, 'static');
}

const issuesOf = (content: Value) => causes(checkSkeleton(content, 'static').issues);

const DEFAULTS: MainConfig = {
  dynamicConfig: false,
  keepRevisions: 20,
  plugins: { registry: 'https://registry.npmjs.org', locked: false },
};

const reservedId = (section: string, id: string) => ({
  path: [section, id],
  code: 'rule',
  rule: 'reserved-id',
});

describe('checkSkeleton: fixtures', () => {
  it('[02 §10.4] valid.yaml has no issue', async () => {
    const skeleton = await check('valid.yaml');

    expect(skeleton.issues).toEqual([]);
    expect(skeleton.revision).toBe(0);
    expect(Object.keys(skeleton.drivers).sort()).toEqual(['EXT', 'PLC']);
    expect(Object.keys(skeleton.apis)).toEqual(['ws']);
  });

  it.each([
    ['bad-skeleton-id.yaml', { path: ['drivers', 'bad.id'], code: 'pattern' }],
    ['bad-skeleton-type.yaml', { path: ['drivers', 'PLC', 'type'], code: 'required' }],
    ['bad-skeleton-run.yaml', { path: ['drivers', 'PLC', 'run'], code: 'enum' }],
    ['kv-wrong-type.yaml', { path: ['drivers', 'kv', 'type'], code: 'enum' }],
    ['kv-store-no-path.yaml', { path: ['drivers', 'archive', 'path'], code: 'required' }],
    ['unknown-top-level.yaml', { path: ['extras'], code: 'unknown-field' }],
  ])('[02 §10.4] %s', async (name, cause) => {
    const skeleton = await check(name);

    expect(causes(skeleton.issues)).toEqual([cause]);
    expect(skeleton.drivers).toEqual({});
  });

  it('[02 §10.4] reserved-id.yaml: main and bootstrap are reserved ids', async () => {
    const skeleton = await check('reserved-id.yaml');

    expect(causes(skeleton.issues)).toEqual([
      reservedId('apis', 'bootstrap'),
      reservedId('drivers', 'main'),
    ]);
    expect(skeleton.drivers).toEqual({});
    expect(skeleton.apis).toEqual({});
  });
});

describe('checkSkeleton: kv', () => {
  it('[02 §5] kv without path and a second kv-store with path are valid', () => {
    const skeleton = checkSkeleton(
      {
        drivers: {
          kv: { type: 'kv-store' },
          archive: { type: 'kv-store', path: '/data/archive.db' },
        },
      },
      'static',
    );

    expect(skeleton.issues).toEqual([]);
    expect(Object.keys(skeleton.drivers).sort()).toEqual(['archive', 'kv']);
  });
});

describe('checkSkeleton: entries', () => {
  it.each(['main', 'bootstrap'])('[02 §7] %s is a reserved id in both maps', (id) => {
    expect(
      issuesOf({ drivers: { [id]: { type: 'onboard' } }, apis: { [id]: { type: 'ws' } } }),
    ).toEqual([reservedId('apis', id), reservedId('drivers', id)]);
  });

  it.each(['main', 'bootstrap'])('[02 §7] %s is a reserved type in both maps', (type) => {
    const reserved = { code: 'rule', rule: 'reserved-type' };

    expect(issuesOf({ drivers: { a: { type } }, apis: { b: { type } } })).toEqual([
      { path: ['apis', 'b', 'type'], ...reserved },
      { path: ['drivers', 'a', 'type'], ...reserved },
    ]);
  });

  it('[02 §7] `drivers` is head for an api and body for a driver', () => {
    const entry = { type: 't', run: 'child_process', drivers: ['PLC'], port: 1, deep: { a: [1] } };

    const skeleton = checkSkeleton({ drivers: { d: entry }, apis: { a: entry } }, 'static');

    expect(skeleton.issues).toEqual([]);
    expect(skeleton.drivers['d']).toEqual({
      type: 't',
      run: 'child_process',
      body: { drivers: ['PLC'], port: 1, deep: { a: [1] } },
    });
    expect(skeleton.apis['a']).toEqual({
      type: 't',
      run: 'child_process',
      drivers: ['PLC'],
      body: { port: 1, deep: { a: [1] } },
    });
  });

  it('[02 §7] run defaults to worker_thread', () => {
    const skeleton = checkSkeleton(
      { drivers: { d: { type: 't' } }, apis: { a: { type: 't' } } },
      'static',
    );

    expect(skeleton.drivers['d']?.run).toBe('worker_thread');
    expect(skeleton.apis['a']?.run).toBe('worker_thread');
  });

  it('[02 §7] api drivers take ids, main and *', () => {
    const drivers = ['*', 'main', 'PLC', 'ext_1-a'];

    const skeleton = checkSkeleton({ apis: { ws: { type: 'ws', drivers } } }, 'static');

    expect(skeleton.issues).toEqual([]);
    expect(skeleton.apis['ws']?.drivers).toEqual(drivers);
  });

  it.each(['a b', '**', ''])('[02 §7] api drivers reject %j', (bad) => {
    expect(issuesOf({ apis: { ws: { type: 'ws', drivers: ['PLC', bad] } } })).toEqual([
      { path: ['apis', 'ws', 'drivers', 1], code: 'pattern' },
    ]);
  });
});

describe('checkSkeleton: main', () => {
  it.each<[string, Value, MainConfig]>([
    ['no main', {}, DEFAULTS],
    ['an empty main', { main: {} }, DEFAULTS],
    [
      'logging only (02 §3)',
      { main: { logging: { level: 'debug' } } },
      { ...DEFAULTS, logging: { level: 'debug', pretty: false } },
    ],
    [
      'an empty logging',
      { main: { logging: {} } },
      { ...DEFAULTS, logging: { level: 'info', pretty: false } },
    ],
    [
      'dynamic config (basics/01 §3.3.1)',
      { main: { dynamicConfig: true, bootstrap: { enabled: 'auto' } } },
      { ...DEFAULTS, dynamicConfig: true, bootstrap: { enabled: 'auto', body: {} } },
    ],
    [
      'some plugins members',
      { main: { plugins: { locked: true } } },
      { ...DEFAULTS, plugins: { ...DEFAULTS.plugins, locked: true } },
    ],
  ])('[02 §7] defaults are filled in: %s', (_, content, expected) => {
    const skeleton = checkSkeleton(content, 'static');

    expect(skeleton.issues).toEqual([]);
    expect(skeleton.main).toEqual(expected);
  });

  it.each<[Value, readonly (string | number)[], string]>([
    [{ nope: 1 }, ['main', 'nope'], 'unknown-field'],
    [{ logging: { nope: 1 } }, ['main', 'logging', 'nope'], 'unknown-field'],
    [{ plugins: { nope: 1 } }, ['main', 'plugins', 'nope'], 'unknown-field'],
    [{ logging: { level: 'loud' } }, ['main', 'logging', 'level'], 'enum'],
    [{ dynamicConfig: 'yes' }, ['main', 'dynamicConfig'], 'type'],
    [{ keepRevisions: 0 }, ['main', 'keepRevisions'], 'min'],
    [{ bootstrap: { enabled: 'on' } }, ['main', 'bootstrap', 'enabled'], 'enum'],
  ])('[02 §7] main: %j is an issue', (main, path, code) => {
    expect(issuesOf({ main })).toEqual([{ path, code }]);
  });

  it('[02 §7] main.bootstrap: enabled is main’s, the rest is kept', () => {
    const listen = { port: 8088 };

    const skeleton = checkSkeleton(
      { main: { bootstrap: { enabled: 'always', listen } } },
      'static',
    );

    expect(skeleton.issues).toEqual([]);
    expect(skeleton.main.bootstrap).toEqual({ enabled: 'always', body: { listen } });
  });

  it('[02 §7] every issue of a file is reported at once', () => {
    expect(
      issuesOf({
        extras: 1,
        main: { keepRevisions: 0 },
        drivers: { a: { run: 'x' }, ok: { type: 't' } },
        apis: { b: { type: 'main' } },
      }),
    ).toEqual([
      { path: ['apis', 'b', 'type'], code: 'rule', rule: 'reserved-type' },
      { path: ['drivers', 'a', 'run'], code: 'enum' },
      { path: ['drivers', 'a', 'type'], code: 'required' },
      { path: ['extras'], code: 'unknown-field' },
      { path: ['main', 'keepRevisions'], code: 'min' },
    ]);
  });

  it('[04 §11] plugins.packages without locked is packages-need-lock', () => {
    const packages = { '@acme/kapsle-wm3f': '1.4.2' };

    expect(issuesOf({ main: { plugins: { packages } } })).toEqual([
      { path: ['main', 'plugins', 'packages'], code: 'rule', rule: 'packages-need-lock' },
    ]);
    expect(issuesOf({ main: { plugins: { locked: true, packages } } })).toEqual([]);
  });
});
