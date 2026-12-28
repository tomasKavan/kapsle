import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { mergeConfig } from './merge-config.js';
import { accepted, causes, contentsOf, fixturePair } from './testing/config-fixtures.js';

const merge = async (name: string) => accepted(mergeConfig(await contentsOf(fixturePair(name))));

const mergeValues = (staticContent: Value, content: Value) =>
  accepted(mergeConfig({ staticContent, dynamic: { state: 'read', content } }));

const DEFAULT_KV = { type: 'kv-store', run: 'worker_thread', body: {}, source: 'builtin' };

const ids = (entries: Readonly<Record<string, unknown>>) => Object.keys(entries).sort();

describe('mergeConfig: static and dynamic', () => {
  it('[02 §10.4] dynamic-valid: merged by id, drivers and apis each', async () => {
    const merged = await merge('dynamic-valid');

    expect(merged.issues).toEqual([]);
    expect(merged.revision).toBe(42);
    expect(merged.drivers).toEqual({
      EXT: { type: 'modbus-io', run: 'child_process', body: {}, source: 'static' },
      PLC: {
        type: 'onboard',
        run: 'worker_thread',
        runLeftOut: true,
        body: { source: 'autogen' },
        source: 'dynamic',
      },
      kv: DEFAULT_KV,
    });
    expect(merged.apis).toEqual({
      ws: {
        type: 'ws',
        run: 'worker_thread',
        runLeftOut: true,
        drivers: ['*', 'main'],
        body: {},
        source: 'static',
      },
      mqtt: {
        type: 'mqtt',
        run: 'worker_thread',
        runLeftOut: true,
        drivers: ['PLC'],
        body: {},
        source: 'dynamic',
      },
    });
  });

  it('[02 §10.4] dynamic-unparsable: static entries stay, every dynamic one is out', async () => {
    const merged = await merge('dynamic-unparsable');

    expect(causes(merged.issues)).toEqual([{ path: ['dynamic'], code: 'type' }]);
    expect(merged.revision).toBe(0);
    expect(ids(merged.drivers)).toEqual(['EXT', 'kv']);
    expect(ids(merged.apis)).toEqual(['ws']);
  });

  it('[02 §10.4] dynamic-id-collision: the dynamic entry is out, the static one stays', async () => {
    const merged = await merge('dynamic-id-collision');

    expect(causes(merged.issues)).toEqual([
      { path: ['drivers', 'PLC'], code: 'rule', rule: 'id-collision' },
    ]);
    expect(merged.drivers['PLC']).toMatchObject({ type: 'onboard', source: 'static' });
    expect(merged.drivers['EXT']).toMatchObject({ source: 'dynamic' });
  });

  it('[02 §10.4] dynamic-off: the dynamic file is never read', async () => {
    const contents = await contentsOf(fixturePair('dynamic-off'));
    const merged = accepted(mergeConfig(contents));

    expect(contents.dynamic).toEqual({ state: 'off' });
    expect(merged.issues).toEqual([]);
    expect(merged.revision).toBe(0);
    expect(ids(merged.drivers)).toEqual(['EXT', 'kv']);
  });

  it('[02 §10.4] dynamic-kv: left out, kv keeps the defaults', async () => {
    const merged = await merge('dynamic-kv');

    expect(causes(merged.issues)).toEqual([
      { path: ['drivers', 'kv'], code: 'rule', rule: 'reserved-id' },
    ]);
    expect(merged.drivers['kv']).toEqual(DEFAULT_KV);
    expect(merged.drivers['PLC']).toMatchObject({ source: 'dynamic' });
  });

  it('[02 §10.4] dynamic-kv: left out, kv keeps the static entry', () => {
    const merged = mergeValues(
      { drivers: { kv: { type: 'kv-store', path: '/data/kv.db' } } },
      { drivers: { kv: { type: 'kv-store', path: '/data/other.db' } } },
    );

    expect(causes(merged.issues)).toEqual([
      { path: ['drivers', 'kv'], code: 'rule', rule: 'reserved-id' },
    ]);
    expect(merged.drivers['kv']).toMatchObject({
      body: { path: '/data/kv.db' },
      source: 'static',
    });
  });

  it('[02 §4] one id in drivers of one file and apis of the other is no collision', () => {
    const merged = mergeValues(
      { drivers: { a: { type: 't' } }, apis: { b: { type: 't' } } },
      { drivers: { b: { type: 't' } }, apis: { a: { type: 't' } } },
    );

    expect(merged.issues).toEqual([]);
    expect(ids(merged.drivers)).toEqual(['a', 'b', 'kv']);
    expect(ids(merged.apis)).toEqual(['a', 'b']);
  });

  it.each<[string, Value, readonly (string | number)[], string, string?]>([
    ['no type', {}, ['drivers', 'bad', 'type'], 'required'],
    ['a bad run', { type: 't', run: 'x' }, ['drivers', 'bad', 'run'], 'enum'],
    ['a reserved type', { type: 'main' }, ['drivers', 'bad', 'type'], 'rule', 'reserved-type'],
    ['a kv-store without path', { type: 'kv-store' }, ['drivers', 'bad', 'path'], 'required'],
  ])('[02 §7] a dynamic entry with %s is left out alone', (_, bad, path, code, rule) => {
    const merged = mergeValues({}, { drivers: { bad, good: { type: 't' } } });

    expect(causes(merged.issues)).toEqual([{ path, code, ...(rule ? { rule } : {}) }]);
    expect(ids(merged.drivers)).toEqual(['good', 'kv']);
  });

  it('[02 §7] a dynamic entry with a reserved id is left out alone', () => {
    const merged = mergeValues({}, { apis: { bootstrap: { type: 't' }, good: { type: 't' } } });

    expect(causes(merged.issues)).toEqual([
      { path: ['apis', 'bootstrap'], code: 'rule', rule: 'reserved-id' },
    ]);
    expect(ids(merged.apis)).toEqual(['good']);
  });

  it('[02 §4] main in the dynamic file never takes effect', () => {
    const merged = mergeValues(
      { main: { dynamicConfig: true } },
      { main: { dynamicConfig: false, keepRevisions: 1, logging: { level: 'trace' } } },
    );

    expect(merged.main).toMatchObject({ dynamicConfig: true, keepRevisions: 20 });
    expect(merged.main.logging).toBeUndefined();
    expect(merged.issues.length).toBeGreaterThan(0);
  });
});

describe('mergeConfig: kv', () => {
  it('[02 §5] an absent kv is added as a kv-store', () => {
    const merged = accepted(mergeConfig({ staticContent: {}, dynamic: { state: 'off' } }));

    expect(merged.drivers).toEqual({ kv: DEFAULT_KV });
  });

  it('[02 §5] a present kv replaces the run and body of the defaults', () => {
    const kv = { type: 'kv-store', run: 'child_process', path: '/data/kv.db' };

    const merged = accepted(
      mergeConfig({ staticContent: { drivers: { kv } }, dynamic: { state: 'off' } }),
    );

    expect(merged.drivers['kv']).toEqual({
      type: 'kv-store',
      run: 'child_process',
      body: { path: '/data/kv.db' },
      source: 'static',
    });
  });
});
