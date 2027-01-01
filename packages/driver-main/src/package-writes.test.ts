import type { Response } from '@kapsle/module-sdk';
import { tryLock } from '@kapsle/plugin-stage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { reading } from './testing/config-fixtures.js';
import { call, failure, type Booted } from './testing/main-fixtures.js';
import {
  ask,
  change,
  fromNpm,
  isLockFree,
  refusal,
  staged,
} from './testing/package-methods-fixtures.js';
import {
  bootPackages,
  createPackagesFixture,
  pluginBlock,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const A = '@a/kapsle-a';
/** Disabled. */
const B = '@b/kapsle-b';
/** Only in `next`. */
const C = '@c/kapsle-c';
/** Not installed. */
const D = '@d/kapsle-d';

/** Each succeeds in the world below. */
const WRITES: readonly (readonly [string, (booted: Booted) => Promise<Response>])[] = [
  ['removePackage', (booted) => change(booted, 'remove', A)],
  ['enablePackage', (booted) => change(booted, 'enable', B)],
  ['disablePackage', (booted) => change(booted, 'disable', A)],
  ['discardStaged', (booted) => call(booted, 'discardStaged')],
  ['rollbackPackages', (booted) => call(booted, 'rollbackPackages')],
];

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  for (const [name, namespace] of [
    [A, 'a'],
    [B, 'b'],
    [C, 'c'],
    [D, 'd'],
  ] as const) {
    fx.publish(name, '1.0.0', { kapsle: pluginBlock(namespace) });
  }
  await fx.generation('previous', [`${A}@1.0.0`]);
  await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`]);
  await fx.generation('next', [`${A}@1.0.0`, `${B}@1.0.0`, `${C}@1.0.0`]);
  await fx.disable(B);
});
afterEach(() => fx.dispose());

describe.each(WRITES)('%s', (_name, write) => {
  it.each(['dynamic', 'static'] as const)('[03 §8] locked, in %s mode: refused', async (mode) => {
    const booted = await bootPackages(fx, {
      config: reading({ mode }),
      plugins: { ...fx.settings, locked: true },
    });

    expect(await refusal(fx, () => write(booted))).toBe('plugins-locked');

    expect(fx.npm.runs).toEqual([]);
  });

  it('[03 §8] locked by an `onChange`: refused, until it is free again', async () => {
    const booted = await bootPackages(fx);

    booted.control.set({ plugins: { ...fx.settings, locked: true } });
    expect(await refusal(fx, () => write(booted))).toBe('plugins-locked');

    booted.control.set({ plugins: fx.settings });
    expect(failure(await write(booted))).toBe('ok');
  });

  it('[03 §8] `busy` while someone else holds the lock; it works once the lock is free', async () => {
    const booted = await bootPackages(fx);
    const lock = tryLock(fx.pluginsDir);
    expect(lock).toBeDefined();
    try {
      expect(await refusal(fx, () => write(booted))).toBe('busy');
      expect(fx.npm.runs).toEqual([]);
    } finally {
      lock?.release();
    }

    expect(failure(await write(booted))).toBe('ok');
    expect(isLockFree(fx)).toBe(true);
  });

  it('[03 §2.5] `busy` while an install runs; the install still ends well', async () => {
    const booted = await bootPackages(fx);
    const npm = fx.pauseNpm();
    const install = ask(booted, 'installPackage', fromNpm(D));
    // an install that fails early must not leave the test waiting
    await Promise.race([npm.started, install]);

    const kind = failure(await write(booted));
    npm.resume();

    expect(failure(await install)).toBe('ok');
    expect(kind).toBe('busy');
    expect(await staged(fx)).toEqual([A, B, C, D].map((name) => `${name}@1.0.0`));
  });

  it('[03 §8] works in static mode', async () => {
    const booted = await bootPackages(fx, { config: reading({ mode: 'static', revision: 0 }) });

    expect(failure(await write(booted))).toBe('ok');
  });
});
