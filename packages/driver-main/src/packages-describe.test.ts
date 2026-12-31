import { Values } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { call, deviceRegistry, failure, type Booted } from './testing/main-fixtures.js';
import {
  bootPackages,
  createPackagesFixture,
  lastEmitted,
  named,
  packages,
  plugin,
  pluginBlock,
  pluginOf,
  type PackagesFixture,
  type ShownPackages,
} from './testing/packages-fixtures.js';

const ACME = '@acme/kapsle-x';
const LABEL = { en: 'Water meter' };

let fx: PackagesFixture;
let booted: Booted;
beforeEach(async () => {
  fx = await createPackagesFixture();
  const contributes = [
    plugin('driver', 'acme.good'),
    plugin('api', 'acme.good'),
    plugin('driver', 'acme.broken'),
  ];
  fx.publish(ACME, '1.0.0', { kapsle: pluginBlock('acme', { contributes }) });
  await fx.generation('current', [`${ACME}@1.0.0`]);

  const registry = await deviceRegistry();
  const config = Values.struct({});
  const info = {
    forms: { config: config.schema },
    package: ACME,
    version: '1.0.0',
    root: '/nonexistent',
  };
  registry.add('driver', 'acme.good', { meta: { label: LABEL }, config }, info);
  registry.add('api', 'acme.good', { meta: { label: { en: 'Other' } }, config }, info);
  registry.addFailing('driver', 'acme.broken', new Error('thrown on import'));
  booted = await bootPackages(fx, {}, registry);
});
afterEach(() => fx.dispose());

const describePlugin = async (kind: string, id: string): Promise<string> =>
  failure(await call(booted, 'describe', { kind, id }));

/** The candidate with one new driver of this type, which the driver probes (03 §2.2). */
const validateNew = (type: string) =>
  call(booted, 'validate', { baseRevision: 0, drivers: { set: { new: { type } } } });

const good = (reading: ShownPackages) => pluginOf(reading, ACME, 'driver', 'acme.good');
const broken = (reading: ShownPackages) => pluginOf(reading, ACME, 'driver', 'acme.broken');

function expectLoadFailed(reading: ShownPackages): void {
  expect(broken(reading).status).toBe('load-failed');
  expect(broken(reading).detail).toMatch(/\S/);
  expect(broken(reading)).not.toHaveProperty('label');
  expect(named(reading, ACME).status).toBe('active');
}

describe('packages: the status of a plugin', () => {
  it('[03 §2.5] a described plugin is `ok` with its label, and subscribers get it', async () => {
    expect(good(await packages(booted)).status).toBe('unresolved');

    expect(await describePlugin('driver', 'acme.good')).toBe('ok');

    const ok = { kind: 'driver', id: 'acme.good', status: 'ok', label: LABEL };
    expect(good(await packages(booted))).toEqual(ok);
    await vi.waitFor(() => {
      expect(good(lastEmitted(booted))).toEqual(ok);
    });
  });

  it('[03 §8] a plugin that throws on import is `load-failed`, and main gets no call', async () => {
    expect(broken(await packages(booted)).status).toBe('unresolved');

    expect(await describePlugin('driver', 'acme.broken')).toBe('load-failed');

    expectLoadFailed(await packages(booted));
    await vi.waitFor(() => {
      expectLoadFailed(lastEmitted(booted));
    });
    expect(booted.control.calls).toEqual([]);
  });

  it('[03 §2.5] only the described plugin changes, not one of another kind', async () => {
    await describePlugin('driver', 'acme.good');

    const reading = await packages(booted);

    expect(good(reading).status).toBe('ok');
    expect(pluginOf(reading, ACME, 'api', 'acme.good')).toEqual({
      kind: 'api',
      id: 'acme.good',
      status: 'unresolved',
    });
    expect(broken(reading).status).toBe('unresolved');
  });

  it('[04 §7] a plugin the probe could not load is `load-failed` too', async () => {
    expect(failure(await validateNew('acme.broken'))).toBe('ok');

    expectLoadFailed(await packages(booted));
    expect(booted.control.calls).toEqual([]);
  });

  it('[04 §7] a plugin the probe loaded is `ok`', async () => {
    booted.control.onValidate({ issues: [], plan: {} });

    expect(failure(await validateNew('acme.good'))).toBe('ok');

    expect(good(await packages(booted)).status).toBe('ok');
  });

  it('[03 §2.5] the status stays after an `onChange`', async () => {
    await describePlugin('driver', 'acme.good');
    await describePlugin('driver', 'acme.broken');

    booted.control.set({ plugins: { ...fx.settings, locked: true } });

    const reading = await packages(booted);
    expect(reading.locked).toBe(true);
    expect(good(reading)).toMatchObject({ status: 'ok', label: LABEL });
    expectLoadFailed(reading);
  });

  it('[03 §2.4] `describe` of an unknown plugin does not change the reading', async () => {
    const before = await packages(booted);

    expect(await describePlugin('driver', 'acme.nope')).toBe('unknown-plugin');

    expect(await packages(booted)).toEqual(before);
  });
});
