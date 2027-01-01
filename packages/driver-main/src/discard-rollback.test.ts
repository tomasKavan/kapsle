import type { ControlSnapshot } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reading, view } from './testing/config-fixtures.js';
import { call, failure } from './testing/main-fixtures.js';
import {
  changesOf,
  disk,
  pointers,
  refusal,
  type ShownStagedChanges,
} from './testing/package-methods-fixtures.js';
import {
  bootPackages,
  createPackagesFixture,
  lastEmitted,
  named,
  packages,
  pluginBlock,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
/** `requires` A from 2 on. */
const X = '@x/kapsle-x';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('a') });
  fx.publish(A, '2.0.0', { kapsle: pluginBlock('a') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
  fx.publish(X, '1.0.0', { kapsle: pluginBlock('x', { requires: { [A]: '>=2' } }) });
});
afterEach(() => fx.dispose());

/** A config with the one driver entry `E1`. */
const entry = (type: string, source: 'static' | 'dynamic'): Partial<ControlSnapshot> => ({
  config: reading({ drivers: { E1: view({ type }, source) } }),
});

/** Everything in `plugins/` but the link `next`. */
const besidesNext = async (): Promise<readonly string[]> =>
  (await disk(fx)).filter((line) => !line.startsWith('next '));

describe('discardStaged', () => {
  it('[03 §8] removes only `next`; the reading and its subscribers see it', async () => {
    await fx.generation('previous', [`${A}@1.0.0`]);
    await fx.generation('current', [`${A}@2.0.0`]);
    await fx.generation('next', [`${A}@2.0.0`, `${B}@1.0.0`]);
    const before = await besidesNext();
    const booted = await bootPackages(fx);
    expect((await packages(booted)).pending).toBe(true);

    expect(failure(await call(booted, 'discardStaged'))).toBe('ok');

    expect(Object.keys(await pointers(fx))).toEqual(['current', 'previous']);
    expect(await besidesNext()).toEqual(before);
    expect((await packages(booted)).pending).toBe(false);
    await vi.waitFor(() => {
      expect(lastEmitted(booted).pending).toBe(false);
    });
  });

  it('[03 §2.5] with nothing staged: ok, nothing changed', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    const booted = await bootPackages(fx);

    expect(await refusal(fx, () => call(booted, 'discardStaged'))).toBe('ok');
  });

  it('[34-04-05 §6.2] a disable stays pending', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    await fx.generation('next', [`${A}@1.0.0`, `${B}@1.0.0`]);
    const booted = await bootPackages(fx);
    await fx.disable(A);

    expect(failure(await call(booted, 'discardStaged'))).toBe('ok');

    const now = await packages(booted);
    expect(now.pending).toBe(true);
    expect(named(now, A).pending).toBe('disable');
    expect(now.list.map(({ name }) => name)).not.toContain(B);
  });
});

describe('rollbackPackages', () => {
  /** The answer of a rollback that has to be staged. */
  async function rolledBack(world: Partial<ControlSnapshot>): Promise<ShownStagedChanges> {
    const answer = changesOf(await call(await bootPackages(fx, world), 'rollbackPackages'));
    const { next, previous } = await pointers(fx);
    expect(next).toBeDefined();
    expect(next).toBe(previous);
    return answer;
  }

  it.each([false, true])(
    '[03 §8] points `next` at `previous` and moves nothing else; with another one staged: %s',
    async (isStaged) => {
      await fx.generation('previous', [`${A}@1.0.0`]);
      await fx.generation('current', [`${A}@2.0.0`]);
      if (isStaged) await fx.generation('next', [`${A}@2.0.0`, `${B}@1.0.0`]);
      const before = await besidesNext();
      const links = await pointers(fx);
      const booted = await bootPackages(fx);

      expect(failure(await call(booted, 'rollbackPackages'))).toBe('ok');

      expect(await pointers(fx)).toEqual({ ...links, next: links.previous });
      expect(await besidesNext()).toEqual(before);
      expect(fx.npm.runs).toEqual([]);
      const expected = { version: '2.0.0', pending: 'update', next: '1.0.0' };
      const now = await packages(booted);
      expect(now).toMatchObject({ pending: true, hasPrevious: true });
      expect(named(now, A)).toMatchObject(expected);
      expect(now.list.map(({ name }) => name)).not.toContain(B);
      await vi.waitFor(() => {
        expect(named(lastEmitted(booted), A)).toMatchObject(expected);
      });
    },
  );

  it('[03 §8] one package changes and one is dropped: both are in `changes`, the entry in `usedBy`', async () => {
    await fx.generation('previous', [`${A}@1.0.0`]);
    await fx.generation('current', [`${A}@2.0.0`, `${B}@1.0.0`]);

    expect(await rolledBack(entry('b.one', 'dynamic'))).toEqual({
      changes: [
        { name: A, from: '2.0.0', to: '1.0.0' },
        { name: B, from: '1.0.0' },
      ],
      usedBy: ['drivers.E1'],
    });
  });

  describe('after it the `requires` of another package is not met', () => {
    beforeEach(async () => {
      await fx.generation('previous', [`${A}@1.0.0`, `${X}@1.0.0`]);
      await fx.generation('current', [`${A}@2.0.0`, `${X}@1.0.0`]);
    });

    it('[03 §8] a dynamic entry uses that one: staged, the entry is in `usedBy`', async () => {
      expect(await rolledBack(entry('x.one', 'dynamic'))).toEqual({
        changes: [{ name: A, from: '2.0.0', to: '1.0.0' }],
        usedBy: ['drivers.E1'],
      });
    });

    it('[03 §8] a static entry uses that one: `in-use`', async () => {
      const booted = await bootPackages(fx, entry('x.one', 'static'));

      expect(await refusal(fx, () => call(booted, 'rollbackPackages'))).toBe('in-use');
    });
  });

  it('[03 §8] drops the plugin of a static entry: `in-use`, what is staged stays', async () => {
    await fx.generation('previous', [`${A}@1.0.0`]);
    await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`]);
    await fx.generation('next', [`${A}@2.0.0`, `${B}@1.0.0`]);
    const booted = await bootPackages(fx, entry('b.one', 'static'));

    expect(await refusal(fx, () => call(booted, 'rollbackPackages'))).toBe('in-use');
  });

  it('[03 §2.4] no previous generation: `no-previous`, what is staged stays', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    await fx.generation('next', [`${A}@2.0.0`]);
    const booted = await bootPackages(fx);

    expect(await refusal(fx, () => call(booted, 'rollbackPackages'))).toBe('no-previous');
  });

  it('[03 §2.4] no `plugins/` yet: `no-previous`', async () => {
    const booted = await bootPackages(fx);

    expect(await refusal(fx, () => call(booted, 'rollbackPackages'))).toBe('no-previous');
  });
});
