import { describe, expect, it } from 'vitest';

import {
  createKit,
  Values,
  type HostKits,
  type KindDefinition,
  type PluginRegistry,
} from './index.js';
import { FakePluginRegistry } from './testing/fake-plugin-registry.js';

const driver = { driverKit: {}, modbus: {}, line: {} };
const api = { ws: {} };
const hostKits: HostKits = { driver, api };

const plain: KindDefinition<unknown> = {
  kind: 'acme.plain',
  meta: { label: { en: 'Plain' } },
  guard: (mod) => mod,
};

/** A kind whose owner kit shows which registry it was built with. */
const owning: KindDefinition<unknown, { alpha: { plugins: PluginRegistry } }> = {
  ...plain,
  kind: 'acme.a',
  kit: (plugins) => ({ alpha: { plugins } }),
};

const keysOf = (kit: object): readonly string[] => Object.keys(kit).sort();

describe('[04] createKit: the owner kit', () => {
  it('[04 §11] `device`: the keys the registry hands a factory', () => {
    const kit = createKit('device');

    expect(keysOf(kit)).toEqual([
      'Values',
      'channel',
      'device',
      'method',
      'optional',
      'plugins',
      'polled',
      'reading',
    ]);
    expect(kit.Values).toBe(Values);
  });

  it('[04 §11] `device`: its builders work', () => {
    const {
      device,
      reading,
      channel,
      method,
      optional,
      polled,
      Values: values,
    } = createKit('device');

    const type = device('acme.relay', {
      '@': polled({ value: values.bool() }),
      mode: channel(values.bool()),
      total: optional(reading(values.uint32())),
      reset: method('mutates', values.void),
    });

    expect(type.kind).toBe('acme.relay');
    expect(Object.keys(type.fields)).toEqual(['@', 'mode', 'total', 'reset']);
  });

  it.each([
    ['driver', driver],
    ['api', api],
  ] as const)('[04 §11] `%s` with `hostKits`: the namespaces of the registry', (kind, host) => {
    const kit: Readonly<Record<string, unknown>> = { ...createKit(kind, { hostKits }) };

    expect(keysOf(kit)).toEqual(['Values', 'plugins', ...Object.keys(host)].sort());
    for (const [name, namespace] of Object.entries(host)) expect(kit[name]).toBe(namespace);
  });

  it('[04 §11] a kind of another owner: CoreKit and what `definition.kit` builds', () => {
    const kit = createKit('acme.a', { definition: owning });

    expect(keysOf(kit)).toEqual(['Values', 'alpha', 'plugins']);
  });

  it('[04 §5.1a] a `definition` without `kit` gives CoreKit only', () => {
    expect(keysOf(createKit('acme.plain', { definition: plain }))).toEqual(['Values', 'plugins']);
  });
});

describe('[04] createKit: the registry', () => {
  it('[04 §11] without `plugins` it is empty', async () => {
    const { plugins } = createKit('device');

    expect(plugins.has('device', 'acme.relay')).toBe(false);
    expect(plugins.list('device')).toEqual([]);
    await expect(plugins.resolve('device', 'acme.relay')).rejects.toThrow();
  });

  it('[04 §5.1a] with `plugins`, the kit and the owner kit use that registry', () => {
    const plugins = new FakePluginRegistry();

    const kit = createKit('acme.a', { definition: owning, plugins });

    expect(kit.plugins).toBe(plugins);
    expect(kit.alpha.plugins).toBe(plugins);
  });
});

describe('[04] createKit: required options', () => {
  it.each(['driver', 'api'])('[04 §11] `%s` without `hostKits` throws', (kind) => {
    expect(() => createKit(kind, { hostKits })).not.toThrow();

    expect(() => createKit(kind)).toThrow();
    expect(() => createKit(kind, { plugins: new FakePluginRegistry() })).toThrow();
  });

  it('[04 §11] a kind module-sdk does not own, without `definition`, throws', () => {
    expect(() => createKit('acme.plain', { definition: plain })).not.toThrow();

    expect(() => createKit('acme.plain')).toThrow();
    expect(() => createKit('acme.plain', { hostKits })).toThrow();
  });
});
