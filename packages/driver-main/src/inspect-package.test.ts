import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { reading, view } from './testing/config-fixtures.js';
import {
  disk,
  fromNpm,
  inspect,
  install,
  staged,
  upload,
  type WireSource,
} from './testing/package-methods-fixtures.js';
import {
  bootPackages,
  createPackagesFixture,
  integrityOf,
  packages,
  plugin,
  pluginBlock,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
const X = '@x/kapsle-x';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  fx.publish('crc', '4.3.2');
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme') });
  // `acme.one` is gone
  fx.publish(A, '2.0.0', {
    kapsle: pluginBlock('acme', { contributes: [plugin('driver', 'acme.two')] }),
  });
  fx.publish(B, '1.0.0', {
    kapsle: pluginBlock('b', { requires: { kapsle: '>=1.2 <2' } }),
    dependencies: { crc: '^4' },
    publisher: 'bee',
  });
  await fx.generation('current', [`${A}@1.0.0`]);
});
afterEach(() => fx.dispose());

describe('inspectPackage: a preview', () => {
  it.each<[string, () => WireSource]>([
    ['a new package', () => fromNpm(B)],
    ['an update', () => fromNpm(A, '^2.0.0')],
    ['a `.tgz`', () => upload(fx, '@up/kapsle-up', { kapsle: pluginBlock('up') })],
  ])('[03 §8] %s: the same report as its install', async (_what, source) => {
    const config = reading({ drivers: { X1: view({ type: 'acme.one' }) } });
    const booted = await bootPackages(fx, { config });

    const preview = await inspect(booted, source());

    expect(preview).toEqual(await install(booted, source()));
  });

  it('[03 §8] leaves no `next`, no `.building-*` and no new generation; nothing is pending', async () => {
    const before = await disk(fx);
    const booted = await bootPackages(fx);

    expect((await inspect(booted, fromNpm(B))).status).toBe('active');

    expect(fx.npm.runs).toHaveLength(1);
    expect(await disk(fx)).toEqual(before);
    expect((await packages(booted)).pending).toBe(false);
  });

  it('[03 §8] leaves nothing with no `plugins/` before', async () => {
    const empty = await createPackagesFixture();
    try {
      empty.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
      const booted = await bootPackages(empty);

      expect((await inspect(booted, fromNpm(B))).status).toBe('active');

      expect(await disk(empty)).toEqual([]);
    } finally {
      await empty.dispose();
    }
  });

  it('[03 §2.5] what is staged already stays', async () => {
    await fx.generation('next', [`${A}@2.0.0`]);
    const before = await disk(fx);
    const booted = await bootPackages(fx);

    expect((await inspect(booted, fromNpm(B))).status).toBe('active');

    expect(await disk(fx)).toEqual(before);
    expect(await staged(fx)).toEqual([`${A}@2.0.0`]);
    expect((await packages(booted)).pending).toBe(true);
  });

  it.each([
    ['locked', { locked: true }, reading()],
    ['in static mode', {}, reading({ mode: 'static', revision: 0 })],
    ['locked in static mode', { locked: true }, reading({ mode: 'static', revision: 0 })],
  ])('[03 §8] works %s', async (_what, settings, config) => {
    const booted = await bootPackages(fx, { config, plugins: { ...fx.settings, ...settings } });

    expect(await inspect(booted, fromNpm(B))).toMatchObject({ name: B, status: 'active' });
  });
});

describe('inspectPackage: what an install would refuse is a report', () => {
  it.each([
    ['invalid', undefined, 'kapsle'],
    // the namespace of A
    ['conflict', pluginBlock('acme', { contributes: [plugin('driver', 'acme.x')] }), 'acme'],
    ['incompatible', pluginBlock('x', { requires: { '@gone/g': '^1' } }), '@gone/g'],
    ['disabled', pluginBlock('x'), 'disabled'],
  ])('[03 §2.4] a package that would be `%s`', async (status, kapsle, cause) => {
    fx.publish(X, '1.0.0', { kapsle });
    if (status === 'disabled') await fx.disable(X);
    const before = await disk(fx);
    const booted = await bootPackages(fx);

    const report = await inspect(booted, fromNpm(X));

    expect(report).toMatchObject({ name: X, version: '1.0.0', status });
    expect(report.detail).toContain(cause);
    expect(await disk(fx)).toEqual(before);
  });

  it('[03 §2.4] a static entry would lose its plugin: it is in `usedBy`', async () => {
    const config = reading({ drivers: { X1: view({ type: 'acme.one' }, 'static') } });
    const booted = await bootPackages(fx, { config });

    expect(await inspect(booted, fromNpm(A, '2.0.0'))).toMatchObject({
      status: 'active',
      usedBy: ['drivers.X1'],
    });
  });

  it('[03 §2.4] another `integrity` than given: the report has the real one', async () => {
    const booted = await bootPackages(fx);
    const npm = { name: B, version: '1.0.0', integrity: 'sha512-other' };

    expect(await inspect(booted, { npm })).toMatchObject({
      name: B,
      integrity: integrityOf(B, '1.0.0'),
      status: 'active',
    });
  });
});
