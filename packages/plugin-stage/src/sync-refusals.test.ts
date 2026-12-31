// What `sync` refuses, and how it shares the lock (04 §9.3, §9.5).
import { setImmediate } from 'node:timers/promises';
import { millis } from '@kapsle/module-sdk';
import { FakeClock } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { DeclaredPackages } from './built-from-packages.js';
import { stageRollback } from './stage-rollback.js';
import type { StageSyncResult } from './stage-sync.js';
import { pin, pluginBlock, type PackageContent } from './testing/stage-fixtures.js';
import { createSyncFixture, untilAsleep, type SyncFixture } from './testing/sync-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';
const HOME = '@kapsle/home';
const BUSY = { ok: false, kind: 'busy' };
const STAGED = { ok: true, outcome: 'staged' };
const MINUTE = 60_000;

const textWith = (text: string): unknown => expect.stringContaining(text);

let fx: SyncFixture;

beforeEach(async () => {
  fx = await createSyncFixture();
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme') });
  fx.publish(A, '1.1.0', { kapsle: pluginBlock('acme') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('bee') });
  await fx.synced('gen-0007', { [A]: '1.0.0' });
  await fx.synced('gen-0008', { [B]: '1.0.0' });
  await fx.link('current', 'gen-0007');
  await fx.link('next', 'gen-0008');
});
afterEach(() => fx.dispose());

/** Refused for this reason; nothing is staged, `next` stays, no `.building-*` is left. */
async function expectRefused(
  packages: DeclaredPackages | undefined,
  kind: string,
  message: unknown,
  npm = fx.npm,
): Promise<void> {
  const before = await fx.snapshot();

  expect(await fx.sync(packages, { npm })).toEqual({ ok: false, kind, message });

  expect(await fx.snapshot()).toEqual(before);
  expect(fx.isLockFree()).toBe(true);
}

describe('[04 §9.5] refused before npm runs', () => {
  afterEach(() => {
    expect(fx.npm.runs).toEqual([]);
  });

  it('[04 §11] `packages` is missing', async () => {
    await expectRefused(undefined, 'not-declared', textWith('packages'));
  });

  it.each(['--prefix=/tmp', '@acme/A', '../a', '@acme/a@1.0.0'])(
    '[04 §9.3] the name `%s` is outside the npm grammar',
    async (name) => {
      await expectRefused({ [B]: '1.0.0', [name]: '1.0.0' }, 'bad-source', textWith(name));
    },
  );

  it.each(['latest', '--global', 'git+https://example.test/a.git', 'npm:other@1.0.0'])(
    '[04 §9.3] the spec `%s` is no version, range or tarball',
    async (spec) => {
      await expectRefused({ [B]: '1.0.0', [A]: spec }, 'bad-source', textWith(A));
    },
  );

  it('[04 §9.5] a tarball that is not there', async () => {
    const spec = `file:${fx.pluginsDir}/none.tgz`;

    await expectRefused({ [B]: '1.0.0', [A]: spec }, 'bad-source', textWith(A));
  });
});

describe('[04 §9.3] a package that would not be `active`', () => {
  it('[04 §11] two declared packages with one namespace', async () => {
    fx.publish('@zed/z', '1.0.0', { kapsle: pluginBlock('acme') });

    await expectRefused(
      { [A]: '1.0.0', '@zed/z': '1.0.0' },
      'not-active',
      expect.stringMatching(/@acme\/a|@zed\/z/),
    );
  });

  it.each(['builtin', 'system'] as const)(
    '[04 §9.3] the name of a package in the %s root',
    async (source) => {
      const name = '@kapsle/driver-dali';
      await fx.addToRoot(source, name, { manifest: 2 });
      fx.publish(name, '1.0.0', { kapsle: { manifest: 2 } });

      await expectRefused({ [A]: '1.0.0', [name]: '1.0.0' }, 'not-active', textWith(name));
    },
  );

  const X = '@xen/x';
  it.each<[string, PackageContent]>([
    ['without a `kapsle` key', {}],
    [
      'that brings an `@kapsle/*` package along',
      { kapsle: pluginBlock('xen'), dependencies: { [HOME]: '^1.0.0' } },
    ],
    ['for another release', { kapsle: pluginBlock('xen', { requires: { kapsle: '>=2' } }) }],
    [
      'that `requires` one not declared',
      { kapsle: pluginBlock('xen', { requires: { [B]: '1' } }) },
    ],
  ])('[04 §9.3] one %s, declared first or last', async (_what, content) => {
    fx.publish(HOME, '1.2.0', { kapsle: { manifest: 2 } });
    fx.publish(X, '1.0.0', content);

    await expectRefused({ [A]: '1.0.0', [X]: '1.0.0' }, 'not-active', textWith(X));
    await expectRefused({ [X]: '1.0.0', [A]: '1.0.0' }, 'not-active', textWith(X));
  });

  it('[04 §9.3] one that `plugins.json` disables', async () => {
    await fx.writePluginsJson(JSON.stringify({ disabled: [A] }));

    await expectRefused({ [A]: '1.0.0', [B]: '1.0.0' }, 'not-active', textWith(A));
  });
});

describe('[04 §9.5] another package than declared', () => {
  it('[04 §11] a tarball whose package has another name than its key', async () => {
    const { spec } = await fx.tarball('x.tgz', '@xen/x', '1.0.0');

    await expectRefused({ [B]: '1.0.0', [A]: spec }, 'wrong-name', textWith(A));
  });

  it('[04 §9.5] two tarballs, each under the name of the other', async () => {
    const a = await fx.tarball('a.tgz', A, '3.0.0');
    const b = await fx.tarball('b.tgz', B, '3.0.0');

    await expectRefused(
      { [A]: b.spec, [B]: a.spec },
      'wrong-name',
      expect.stringMatching(/@acme\/a|@bee\/b/),
    );
  });

  it('[04 §9.5] an exact version that another declared package lifts', async () => {
    fx.publish('@cat/c', '1.0.0', { kapsle: pluginBlock('cat'), dependencies: { [A]: '^1.1.0' } });

    await expectRefused({ [A]: '1.0.0', '@cat/c': '1.0.0' }, 'wrong-version', textWith(A));
  });
});

describe('[04 §9.3] a failure of npm', () => {
  it.each(
    (['npm-failed', 'timeout'] as const).flatMap((kind) => [
      { kind, which: 'first', at: 1 },
      { kind, which: 'second', at: 2 },
    ]),
  )('[04 §9.3] `$kind` at the $which package: the message of npm', async ({ kind, at }) => {
    let run = 0;
    const npm = fx.watched(() => {
      run += 1;
      if (run === at) fx.npm.fail(kind);
    });
    const before = await fx.snapshot();

    expect(await fx.sync({ [A]: '1.0.0', [B]: '1.0.0' }, { npm })).toEqual({
      ok: false,
      kind,
      message: textWith(`scripted: ${kind}`),
    });

    expect(run).toBe(at);
    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });
});

describe('[04 §9.5] one staging at a time', () => {
  let clock: FakeClock;

  beforeEach(() => {
    clock = new FakeClock();
  });

  /** Moves the clock in steps of a second, up to `ms`, while `sync` waits. */
  async function pass(ms: number, sync: Promise<StageSyncResult>): Promise<void> {
    const end = clock.now() + ms;
    await untilAsleep(clock, sync);
    while (clock.now() < end && clock.pending > 0) {
      await clock.advance(millis(1000));
      await untilAsleep(clock, sync);
    }
  }

  it('[04 §11] waits while someone else stages, longer than one install may take', async () => {
    const release = await fx.holdLock();
    const before = await fx.snapshot();
    const sync = fx.sync({ [A]: '1.1.0' }, { clock });

    await pass(5 * MINUTE + 1000, sync);

    expect(clock.pending).toBe(1);
    expect(fx.npm.runs).toEqual([]);
    expect(await fx.snapshot()).toEqual(before);
    // the event loop is free: this turn comes
    await setImmediate();

    release();
    await pass(MINUTE, sync);
    expect(await sync).toEqual(STAGED);
    expect((await fx.contents(await fx.staged())).staged).toEqual([pin(A, '1.1.0')]);
  });

  it('[04 §9.5] a wait has an end: `busy` after 10 minutes, nothing changed', async () => {
    await fx.holdLock();
    const before = await fx.snapshot();
    const sync = fx.sync({ [A]: '1.1.0' }, { clock });

    await pass(11 * MINUTE, sync);

    expect(clock.pending).toBe(0);
    expect(await sync).toEqual(BUSY);
    expect(clock.now()).toBeLessThanOrEqual(10 * MINUTE + 1000);
    expect(fx.npm.runs).toEqual([]);
    expect(await fx.snapshot()).toEqual(before);
  });

  it('[04 §9.5] after the wait it compares with what the other one staged', async () => {
    const release = await fx.holdLock();
    const sync = fx.sync({ [B]: '^1.0.0' }, { clock });
    await untilAsleep(clock, sync);

    await fx.synced('gen-0009', { [B]: '^1.0.0' });
    await fx.moveNext('gen-0009');
    release();
    await pass(MINUTE, sync);

    expect(await sync).toEqual({ ok: true, outcome: 'unchanged' });
    expect(fx.npm.runs).toEqual([]);
    expect(await fx.staged()).toBe('gen-0009');
  });

  it('[04 §9.5] an install and a rollback during a `sync` are `busy`', async () => {
    const during: unknown[] = [];
    const npm = fx.watched(async () => {
      during.push(await fx.install(B), await stageRollback(fx.target));
    });

    expect(await fx.sync({ [A]: '1.1.0' }, { npm })).toEqual(STAGED);

    expect(during).toEqual([BUSY, BUSY]);
  });
});
