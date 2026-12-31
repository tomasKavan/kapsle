// What `sync` stages (04 §9.5).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { NpmRunner, NpmRunOptions } from './npm-runner.js';
import { pin, pluginBlock, REGISTRY } from './testing/stage-fixtures.js';
import { createSyncFixture, type SyncFixture } from './testing/sync-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';
const C = '@cat/c';
const OLD = '@old/one';

const STAGED = { ok: true, outcome: 'staged' };

let fx: SyncFixture;

beforeEach(async () => {
  fx = await createSyncFixture();
  fx.publish('crc', '4.3.2');
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme') });
  fx.publish(A, '1.1.0', { kapsle: pluginBlock('acme') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('bee'), dependencies: { crc: '^4.0.0' } });
  fx.publish(C, '1.0.0', { kapsle: pluginBlock('cat') });
  fx.publish(OLD, '1.0.0', { kapsle: pluginBlock('old') });
});
afterEach(() => fx.dispose());

/** `current` → gen-0007 with OLD, `previous` → gen-0006 with A. */
async function running(): Promise<void> {
  await fx.generation('gen-0006', [`${A}@1.0.0`]);
  await fx.generation('gen-0007', [`${OLD}@1.0.0`]);
  await fx.link('previous', 'gen-0006');
  await fx.link('current', 'gen-0007');
}

describe('[04 §9.5] the generation of a `sync`', () => {
  it('[04 §11] holds exactly `packages`; `current` and `previous` are not written', async () => {
    await running();
    const tarball = await fx.tarball('c-3.0.0.tgz', C, '3.0.0');
    const kept = ['current', 'gen-0007', 'previous', 'gen-0006'];
    const look = () => Promise.all(kept.map((entry) => fx.snapshot(entry)));
    const before = await look();

    expect(await fx.sync({ [A]: '1.0.0', [B]: '^1.0.0', [C]: tarball.spec })).toEqual(STAGED);

    const gen = await fx.staged();
    expect(gen).toMatch(/^gen-\d{4}$/);
    const pins = [pin(A, '1.0.0'), pin(B, '1.0.0'), tarball.pin];
    expect(await fx.contents(gen)).toEqual({
      manifest: [A, B, C],
      locked: pins,
      modules: [`${A}@1.0.0`, `${B}@1.0.0`, `${C}@3.0.0`, 'crc@4.3.2'],
      staged: pins,
    });
    expect(await look()).toEqual(before);
    expect(await fx.entries()).toEqual([...kept, gen, 'next'].sort());
    for (const { dir } of fx.npm.runs) {
      expect(dirname(dir)).toBe(fx.pluginsDir);
      expect(basename(dir)).toMatch(/^\.building-\d{4}$/);
    }
  });

  it('[04 §9.5] the first one, in a state dir without `plugins/`', async () => {
    expect(await fx.sync({ [A]: '1.0.0' })).toEqual(STAGED);

    const gen = await fx.staged();
    expect(await fx.pointers()).toEqual({ current: undefined, next: gen, previous: undefined });
    expect((await fx.contents(gen)).staged).toEqual([pin(A, '1.0.0')]);
  });

  it.each(['current', 'next'] as const)(
    '[04 §9.5] starts empty, not from `%s`: another package with a range gets newer too',
    async (pointer) => {
      await fx.synced('gen-0007', { [A]: '1.0.0', [B]: '^1.0.0' });
      await fx.link(pointer, 'gen-0007');
      const mark = join('node_modules', B, 'mark');
      await writeFile(join(fx.pluginsDir, 'gen-0007', mark), 'copied');
      fx.publish(B, '1.2.0', { kapsle: pluginBlock('bee') });

      expect(await fx.sync({ [A]: '1.1.0', [B]: '^1.0.0' })).toEqual(STAGED);

      const gen = await fx.staged();
      const { staged, modules } = await fx.contents(gen);
      expect(staged).toEqual([pin(A, '1.1.0'), pin(B, '1.2.0')]);
      // B needs no `crc` any more
      expect(modules).toEqual([`${A}@1.1.0`, `${B}@1.2.0`]);
      await expect(readFile(join(fx.pluginsDir, gen, mark))).rejects.toThrow('ENOENT');
    },
  );

  it.each([
    ['the one it needs first', '@acme/owner', '@bee/user'],
    ['the one it needs last', '@bee/owner', '@acme/user'],
  ])('[04 §9.3] a package that `requires` another one, %s: staged', async (_what, owner, user) => {
    fx.publish(owner, '1.2.0', { kapsle: pluginBlock('owner') });
    fx.publish(user, '1.0.0', {
      kapsle: pluginBlock('user', { requires: { [owner]: '>=1.2 <2' } }),
    });
    const names = [owner, user].sort();

    expect(await fx.sync(Object.fromEntries(names.map((name) => [name, '^1.0.0'])))).toEqual(
      STAGED,
    );

    expect((await fx.contents(await fx.staged())).manifest).toEqual(names);
  });

  it('[04 §11] of `{}`: npm is not run, and the lock has no root entry', async () => {
    await running();

    expect(await fx.sync({})).toEqual(STAGED);

    const gen = await fx.staged();
    expect(fx.npm.runs).toEqual([]);
    expect(await fx.contents(gen)).toEqual({ manifest: [], locked: [], modules: [], staged: [] });
    const lock: unknown = JSON.parse(
      await readFile(join(fx.pluginsDir, gen, 'package-lock.json'), 'utf8'),
    );
    expect(lock).toHaveProperty('packages', {});
  });
});

describe('[04 §9.5] the `spec` in `staged.json`', () => {
  it('[04 §9.5] is the declared text: exact, range and `file:`', async () => {
    const { spec } = await fx.tarball('c-3.0.0.tgz', C, '3.0.0');
    const packages = { [A]: '1.0.0', [B]: '>=1.0.0 <2', [C]: spec };

    expect(await fx.sync(packages)).toEqual(STAGED);

    expect(await fx.specs(await fx.staged())).toEqual(packages);
  });

  it.each<[string, () => Promise<unknown>, readonly string[]]>([
    ['an install', () => fx.install(C), [A, B, C]],
    ['an update', () => fx.install({ npm: { name: A, version: '1.1.0' } }), [A, B]],
    ['a removal', () => fx.uninstall(A), [B]],
  ])('[04 §9.5] %s on a synced generation writes none', async (_what, change, names) => {
    expect(await fx.sync({ [A]: '1.0.0', [B]: '^1.0.0' })).toEqual(STAGED);

    expect(await change()).toMatchObject(STAGED);

    expect(await fx.specs(await fx.staged())).toEqual(
      Object.fromEntries(names.map((name) => [name, undefined])),
    );
  });
});

describe('[04 §9.3] the npm runs of a `sync`', () => {
  it('[04 §9.3] each gets the registry and at most 5 minutes', async () => {
    const seen: NpmRunOptions[] = [];
    const npm = fx.watched((_dir, opts) => {
      seen.push(opts);
    });

    expect(await fx.sync({ [A]: '1.0.0', [B]: '^1.0.0' }, { npm })).toEqual(STAGED);

    expect(seen.length).toBeGreaterThan(0);
    for (const { registry, deadlineMs } of seen) {
      expect(registry).toBe(REGISTRY);
      expect(deadlineMs).toBeGreaterThan(0);
      expect(deadlineMs).toBeLessThanOrEqual(5 * 60 * 1000);
    }
  });

  it.each<[string, object, (npm: NpmRunner) => Promise<unknown>]>([
    ['staged', STAGED, (npm) => fx.sync({ [A]: '1.0.0' }, { npm })],
    ['refused', { kind: 'not-active' }, (npm) => fx.sync({ crc: '^4.0.0' }, { npm })],
    [
      'npm failed',
      { kind: 'npm-failed' },
      (npm) => {
        fx.npm.fail('npm-failed');
        return fx.sync({ [A]: '1.0.0' }, { npm });
      },
    ],
  ])('[04 §9.3] %s: the cache is empty and the lock is free after', async (_what, end, sync) => {
    let runs = 0;
    const free: boolean[] = [];
    const npm = fx.watched(async () => {
      runs += 1;
      free.push(fx.isLockFree());
      const cache = join(fx.pluginsDir, '.cache', '_cacache');
      await mkdir(cache, { recursive: true });
      await writeFile(join(cache, 'index'), 'bytes');
    });

    expect(await sync(npm)).toMatchObject(end);

    expect(runs).toBe(1);
    expect(free).toEqual([false]);
    expect(await fx.cache()).toEqual([]);
    expect(fx.isLockFree()).toBe(true);
  });

  it('[04 §9.3] unchanged: the lock is free after', async () => {
    await fx.synced('gen-0007', { [A]: '1.0.0' });
    await fx.link('current', 'gen-0007');

    expect(await fx.sync({ [A]: '1.0.0' })).toEqual({ ok: true, outcome: 'unchanged' });

    expect(fx.isLockFree()).toBe(true);
  });
});
