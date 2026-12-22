import { describe, expect, it } from 'vitest';

import { Values } from '../values.js';
import { pluginRegistryContract } from './contract/plugin-registry-contract.js';
import { FakePluginRegistry, type FakePluginInfo } from './fake-plugin-registry.js';

const info: FakePluginInfo = {
  forms: { config: Values.struct({ unit: Values.string() }).schema },
  package: '@acme/kapsle-wm3f',
  version: '1.4.0',
  root: '/fixtures/node_modules/@acme/kapsle-wm3f',
};

pluginRegistryContract(() => {
  const registry = new FakePluginRegistry()
    .add('device', 'acme.wm-relay', {}, info)
    .addFailing('device', 'acme.broken', new Error('boom'));
  return {
    registry,
    plugin: {
      kind: 'device',
      id: 'acme.wm-relay',
      package: info.package,
      version: info.version,
      root: info.root,
    },
    failing: { kind: 'device', id: 'acme.broken' },
    loads: () => registry.loads.length,
  };
});

describe('[04 §11] FakePluginRegistry', () => {
  it('[04 §11] has and list answer from what was added, per kind, and load nothing', () => {
    const plugins = new FakePluginRegistry()
      .add('device', 'acme.wm-relay', {})
      .addFailing('device', 'acme.broken', new Error('boom'))
      .add('home-template', 'acme.plug-from-wm', {});

    expect(plugins.has('device', 'acme.wm-relay')).toBe(true);
    expect(plugins.has('device', 'acme.broken')).toBe(true);
    expect(plugins.has('home-template', 'acme.plug-from-wm')).toBe(true);
    expect(plugins.has('device', 'acme.plug-from-wm')).toBe(false);
    expect(plugins.has('driver', 'acme.wm-relay')).toBe(false);
    expect([...plugins.list('device')].sort()).toEqual(['acme.broken', 'acme.wm-relay']);
    expect(plugins.list('home-template')).toEqual(['acme.plug-from-wm']);
    expect(plugins.list('driver')).toEqual([]);
    expect(plugins.loads).toEqual([]);
  });

  it('[04 §11] resolve returns the added object and loads it once per (kind, id)', async () => {
    const relay = {};
    const meter = {};
    const plugins = new FakePluginRegistry()
      .add('device', 'acme.wm-relay', relay)
      .add('device', 'acme.wm-meter', meter);

    await expect(plugins.resolve('device', 'acme.wm-relay')).resolves.toBe(relay);
    await expect(plugins.resolve('device', 'acme.wm-relay')).resolves.toBe(relay);
    await expect(plugins.resolve('device', 'acme.wm-meter')).resolves.toBe(meter);

    expect(plugins.loads).toEqual([
      ['device', 'acme.wm-relay'],
      ['device', 'acme.wm-meter'],
    ]);
  });

  it('[04 §11] the same id under two kinds is two plugins', async () => {
    const binder = {};
    const device = {};
    const plugins = new FakePluginRegistry()
      .add('modbus-binder', 'acme.wm-relay', binder)
      .add('device', 'acme.wm-relay', device);

    await expect(plugins.resolve('modbus-binder', 'acme.wm-relay')).resolves.toBe(binder);
    await expect(plugins.resolve('device', 'acme.wm-relay')).resolves.toBe(device);

    expect(plugins.loads).toEqual([
      ['modbus-binder', 'acme.wm-relay'],
      ['device', 'acme.wm-relay'],
    ]);
  });

  it('[04 §11] addFailing rejects with its error, memoized', async () => {
    const failure = new Error('boom');
    const plugins = new FakePluginRegistry().addFailing('device', 'acme.broken', failure);

    await expect(plugins.resolve('device', 'acme.broken')).rejects.toBe(failure);
    await expect(plugins.resolve('device', 'acme.broken')).rejects.toBe(failure);

    expect(plugins.loads).toEqual([['device', 'acme.broken']]);
  });

  it('[04 §11] an unknown id rejects and is no load', async () => {
    const plugins = new FakePluginRegistry().add('device', 'acme.wm-relay', {});

    await expect(plugins.resolve('device', 'acme.unknown')).rejects.toThrow();
    await expect(plugins.resolve('driver', 'acme.wm-relay')).rejects.toThrow();

    expect(plugins.loads).toEqual([]);
  });

  it('[04 §11] loads lists each real load, a failed one too, in order', async () => {
    const plugins = new FakePluginRegistry()
      .add('device', 'acme.wm-relay', {})
      .addFailing('device', 'acme.broken', new Error('boom'))
      .add('home-template', 'acme.plug-from-wm', {});
    expect(plugins.loads).toEqual([]);

    await plugins.resolve('home-template', 'acme.plug-from-wm');
    await expect(plugins.resolve('device', 'acme.broken')).rejects.toThrow('boom');
    await plugins.resolve('device', 'acme.wm-relay');
    await plugins.resolve('home-template', 'acme.plug-from-wm');

    expect(plugins.loads).toEqual([
      ['home-template', 'acme.plug-from-wm'],
      ['device', 'acme.broken'],
      ['device', 'acme.wm-relay'],
    ]);
  });

  it('[04 §11] describe answers forms from add and meta from the plugin', async () => {
    const meta = { label: { en: 'WM relay' }, description: { en: 'A relay with a meter' } };
    const plugins = new FakePluginRegistry().add('device', 'acme.wm-relay', { meta }, info);

    await expect(plugins.describe('device', 'acme.wm-relay')).resolves.toEqual({
      meta,
      forms: info.forms,
    });
  });

  it('[04 §11] locate answers package, version and root from add', () => {
    const plugins = new FakePluginRegistry().add('device', 'acme.wm-relay', {}, info);

    expect(plugins.locate('device', 'acme.wm-relay')).toStrictEqual({
      package: info.package,
      version: info.version,
      root: info.root,
    });
    expect(plugins.loads).toEqual([]);
  });

  // `describe` and `locate` answer from the third argument of `add`: without it there is no answer.
  it('[04 §11] describe and locate of a plugin added without info fail', async () => {
    const meta = { label: { en: 'WM relay' } };
    const plugins = new FakePluginRegistry().add('device', 'acme.wm-relay', { meta });

    await expect(plugins.describe('device', 'acme.wm-relay')).rejects.toThrow();
    expect(() => plugins.locate('device', 'acme.wm-relay')).toThrow();
  });
});
