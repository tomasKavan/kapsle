import { mkdir } from 'node:fs/promises';

import { millis, type Response } from '@kapsle/module-sdk';
import { tryLock } from '@kapsle/plugin-stage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reading } from './testing/config-fixtures.js';
import { call, callWithDeadline, failure, type Booted } from './testing/main-fixtures.js';
import {
  ask,
  detailOf,
  disk,
  fromNpm,
  isLockFree,
  METHODS,
  reportInInfo,
  staged,
  type PackageMethod,
  type WireSource,
} from './testing/package-methods-fixtures.js';
import {
  block,
  bootPackages,
  createPackagesFixture,
  plugin,
  pluginBlock,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
const STAGED = '@staged/kapsle-s';
const X = '@x/kapsle-x';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
  fx.publish(STAGED, '1.0.0', { kapsle: pluginBlock('staged') });
  await fx.generation('current', [`${A}@1.0.0`]);
});
afterEach(() => fx.dispose());

/** A `next` that every refusal has to leave as it is. */
const stage = (): Promise<void> => fx.generation('next', [`${A}@1.0.0`, `${STAGED}@1.0.0`]);

/** The call has to fail as `kind` and to change nothing on disk. */
async function expectRefused(
  booted: Booted,
  method: PackageMethod,
  source: WireSource,
  kind: string,
): Promise<Response> {
  const before = await disk(fx);
  const res = await ask(booted, method, source);
  expect(failure(res)).toBe(kind);
  expect(await disk(fx)).toEqual(before);
  return res;
}

describe('not-active', () => {
  const cases = [
    ['invalid', pluginBlock('x', { contributes: 'x.one' }), 'contributes'],
    // the namespace of A
    ['conflict', pluginBlock('acme', { contributes: [plugin('driver', 'acme.x')] }), 'acme'],
    ['incompatible', pluginBlock('x', { requires: { '@gone/g': '^1' } }), '@gone/g'],
    ['disabled', pluginBlock('x'), 'disabled'],
  ] as const;

  it.each(cases.flatMap((each) => [false, true].map((isStaged) => [...each, isStaged] as const)))(
    '[03 §8] `%s`: the report with its `detail` is in `info` (%#)',
    async (status, kapsle, cause, isStaged) => {
      fx.publish(X, '1.0.0', { kapsle });
      if (isStaged) await stage();
      if (status === 'disabled') await fx.disable(X);

      const res = await expectRefused(
        await bootPackages(fx),
        'installPackage',
        fromNpm(X),
        'not-active',
      );

      const report = reportInInfo(res);
      expect(report).toMatchObject({ name: X, version: '1.0.0', status });
      expect(report.detail).toContain(cause);
    },
  );

  it('[04 §9.3] a package without a `kapsle` key is `invalid`', async () => {
    fx.publish('crc', '4.3.2');

    const res = await expectRefused(
      await bootPackages(fx),
      'installPackage',
      fromNpm('crc'),
      'not-active',
    );

    const report = reportInInfo(res);
    expect(report).toMatchObject({ name: 'crc', status: 'invalid', requires: {}, plugins: [] });
    expect(report.detail).toContain('kapsle');
  });

  it('[04 §9.3] a package that names `@kapsle/*` in `dependencies` is `invalid`', async () => {
    fx.publish('@kapsle/home', '1.2.0', { kapsle: block() });
    fx.publish(X, '1.0.0', {
      kapsle: pluginBlock('x'),
      dependencies: { '@kapsle/home': '^1.2' },
    });

    const res = await expectRefused(
      await bootPackages(fx),
      'installPackage',
      fromNpm(X),
      'not-active',
    );

    // assembly alone would call it `active`
    const report = reportInInfo(res);
    expect(report).toMatchObject({ name: X, status: 'invalid' });
    expect(report.detail).toContain('@kapsle/home');
  });

  it('[03 §8] `requires.kapsle` does not hold for the `kapsleVersion` of the snapshot', async () => {
    fx.publish(X, '1.0.0', { kapsle: pluginBlock('x', { requires: { kapsle: '>=1.2 <2' } }) });
    const plugins = { ...fx.settings, kapsleVersion: '2.0.0' };

    const res = await expectRefused(
      await bootPackages(fx, { plugins }),
      'installPackage',
      fromNpm(X),
      'not-active',
    );

    const report = reportInInfo(res);
    expect(report.status).toBe('incompatible');
    expect(report.detail).toContain('kapsle');
    expect(report.requires).toEqual({ kapsle: { range: '>=1.2 <2', met: false } });
  });

  it('[03 §8] a conflict with a package of the built-in root', async () => {
    const DALI = '@kapsle/driver-dali';
    const kapsle = block({ contributes: [plugin('driver', 'dali')] });
    await fx.addToRoot('builtin', DALI, { kapsle });
    fx.publish(DALI, '1.1.0', { kapsle });

    const res = await expectRefused(
      await bootPackages(fx),
      'installPackage',
      fromNpm(DALI),
      'not-active',
    );

    const report = reportInInfo(res);
    expect(report).toMatchObject({ name: DALI, version: '1.1.0', status: 'conflict' });
    expect(report.detail).toContain(DALI);
  });

  it('[03 §8] a conflict with a package of the system root', async () => {
    await fx.addToRoot('system', '@sys/kapsle-s', { kapsle: pluginBlock('sys') });
    fx.publish(X, '1.0.0', {
      kapsle: pluginBlock('sys', { contributes: [plugin('driver', 'sys.x')] }),
    });

    const res = await expectRefused(
      await bootPackages(fx),
      'installPackage',
      fromNpm(X),
      'not-active',
    );

    const report = reportInInfo(res);
    expect(report).toMatchObject({ name: X, status: 'conflict' });
    expect(report.detail).toContain('sys');
  });
});

describe.each(METHODS)('%s: a source that cannot be used', (method) => {
  it.each([
    ['a name with capitals and a space', { name: 'Bad Name' }],
    ['a name that is an option', { name: '--prefix=/tmp' }],
    ['a name that is a path', { name: '../x' }],
    ['a name with a version in it', { name: `${B}@1.0.0` }],
    ['a version that is a URL', { name: B, version: 'git+https://x.test/y.git' }],
    ['a version that is an option', { name: B, version: '1.0.0 --force' }],
  ])('[03 §8] %s is `bad-source`, npm is not run', async (_what, npm) => {
    await stage();

    await expectRefused(await bootPackages(fx), method, { npm }, 'bad-source');

    expect(fx.npm.runs).toEqual([]);
  });

  it.each([
    ['neither `npm` nor `tarball`', {}],
    ['both', { npm: { name: B }, tarball: 'AQI=' }],
  ])('[05 §8] %s is `bad-payload`, npm is not run', async (_what, source) => {
    const before = await disk(fx);
    const booted = await bootPackages(fx);

    expect(failure(await call(booted, method, { source }))).toBe('bad-payload');

    expect(fx.npm.runs).toEqual([]);
    expect(await disk(fx)).toEqual(before);
  });
});

describe('integrity-mismatch', () => {
  it('[03 §2.5] other bytes than the preview showed', async () => {
    await stage();
    const npm = { name: B, version: '1.0.0', integrity: 'sha512-other' };

    await expectRefused(await bootPackages(fx), 'installPackage', { npm }, 'integrity-mismatch');

    expect(fx.npm.runs).toHaveLength(1);
  });
});

describe.each(METHODS)('%s: npm fails', (method) => {
  it('[03 §2.5] is `npm-failed` with the message of npm', async () => {
    await stage();

    const res = await expectRefused(
      await bootPackages(fx),
      method,
      fromNpm('@no/such'),
      'npm-failed',
    );

    expect(detailOf(res)).toContain('404 Not Found - @no/such');
  });

  it('[03 §2.5] the deadline of npm itself passes: `npm-failed` too', async () => {
    await stage();
    fx.npm.fail('timeout');

    const res = await expectRefused(await bootPackages(fx), method, fromNpm(B), 'npm-failed');

    expect(detailOf(res)).toContain('scripted: timeout');
  });
});

describe('busy', () => {
  it.each(METHODS)(
    '[03 §8] %s while an install runs; the install still ends well',
    async (method) => {
      const booted = await bootPackages(fx);
      const npm = fx.pauseNpm();
      const first = ask(booted, 'installPackage', fromNpm(B));
      // an install that fails early must not leave the test waiting
      await Promise.race([npm.started, first]);

      expect(failure(await ask(booted, method, fromNpm(STAGED)))).toBe('busy');

      npm.resume();
      expect(failure(await first)).toBe('ok');
      expect(await staged(fx)).toEqual([`${A}@1.0.0`, `${B}@1.0.0`]);
    },
  );

  it.each(METHODS)(
    '[03 §8] %s while someone else holds the lock; it works once the lock is free',
    async (method) => {
      await stage();
      const booted = await bootPackages(fx);
      await mkdir(fx.pluginsDir, { recursive: true });
      const lock = tryLock(fx.pluginsDir);
      expect(lock).toBeDefined();
      try {
        await expectRefused(booted, method, fromNpm(B), 'busy');
        expect(fx.npm.runs).toEqual([]);
      } finally {
        lock?.release();
      }

      expect(failure(await ask(booted, method, fromNpm(B)))).toBe('ok');
      expect(isLockFree(fx)).toBe(true);
    },
  );
});

describe('plugins-locked', () => {
  it.each(['dynamic', 'static'] as const)(
    '[03 §8] an install in %s mode; npm is not run',
    async (mode) => {
      await stage();
      const booted = await bootPackages(fx, {
        config: reading({ mode }),
        plugins: { ...fx.settings, locked: true },
      });

      await expectRefused(booted, 'installPackage', fromNpm(B), 'plugins-locked');

      expect(fx.npm.runs).toEqual([]);
    },
  );

  it('[03 §8] the next install after an `onChange` with `locked: true`, until it is free again', async () => {
    const booted = await bootPackages(fx);

    booted.control.set({ plugins: { ...fx.settings, locked: true } });
    await expectRefused(booted, 'installPackage', fromNpm(B), 'plugins-locked');
    expect(fx.npm.runs).toEqual([]);

    booted.control.set({ plugins: fx.settings });
    expect(failure(await ask(booted, 'installPackage', fromNpm(B)))).toBe('ok');
  });
});

describe('the deadline of the caller', () => {
  it.each(METHODS)('[05 §8] passes while npm runs: %s is `timeout`', async (method) => {
    const booted = await bootPackages(fx);
    const npm = fx.pauseNpm();

    const { answer } = await callWithDeadline(
      booted,
      method,
      { source: { npm: { name: B } } },
      1000,
    );
    await booted.ctx.clock.advance(millis(999));
    expect(answer()).toBeUndefined();
    await booted.ctx.clock.advance(millis(1));
    expect(answer()).toMatchObject({ ok: false, error: { kind: 'timeout' } });

    // the run goes on: let it end before the directory is deleted
    await npm.started;
    npm.resume();
    await vi.waitFor(() => {
      expect(isLockFree(fx)).toBe(true);
    });
  });
});
