import { createHash } from 'node:crypto';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { NpmRunner, NpmRunOptions } from './npm-runner.js';
import {
  createStageFixture,
  integrityOf,
  pin,
  pluginBlock,
  REGISTRY,
  type StageFixture,
} from './testing/stage-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';
const UPLOAD = '@up/load';
/** A package that is refused: it has no `kapsle` key. */
const PLAIN = 'crc';

let fx: StageFixture;

beforeEach(async () => {
  fx = await createStageFixture();
  fx.publish(PLAIN, '4.3.2');
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme'), dependencies: { crc: '^4.0.0' } });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('bee') });
  await fx.generation('gen-0007', [`${A}@1.0.0`]);
  await fx.link('current', 'gen-0007');
});
afterEach(() => fx.dispose());

/** `next` → gen-0008 with `specs`. */
async function stage(...specs: readonly string[]): Promise<void> {
  await fx.generation('gen-0008', specs);
  await fx.link('next', 'gen-0008');
}

const STAGED = { ok: true, outcome: 'staged' };
const someText: unknown = expect.stringMatching(/./);
const textWith = (text: string): unknown => expect.stringContaining(text);

/** The change of a generation that holds A, with `npm` when it is given. */
const changes: readonly (readonly [string, (npm?: NpmRunner) => Promise<unknown>])[] = [
  ['an install', (npm) => fx.install(B, npm && { npm })],
  ['a removal', (npm) => fx.uninstall(A, npm && { npm })],
];

/** Every way a change can end after npm was started or refused. */
const endings: readonly (readonly [string, object, (npm: NpmRunner) => Promise<unknown>])[] = [
  ['a staged install', STAGED, (npm) => fx.install(B, { npm })],
  ['a staged removal', STAGED, (npm) => fx.uninstall(A, { npm })],
  [
    'a build that is deleted',
    { outcome: 'discarded' },
    (npm) => fx.install(B, { npm, decide: () => 'discard' }),
  ],
  ['a refused package', { kind: 'not-active' }, (npm) => fx.install(PLAIN, { npm })],
  [
    'another integrity',
    { kind: 'integrity-mismatch' },
    (npm) => fx.install({ npm: { name: B, integrity: 'sha512-other' } }, { npm }),
  ],
  [
    'a failure of npm',
    { kind: 'npm-failed' },
    (npm) => {
      fx.npm.fail('npm-failed');
      return fx.install(B, { npm });
    },
  ],
];

describe('[04 §9.3] a failure of npm', () => {
  const cases = changes.flatMap(([what, change]) =>
    (['npm-failed', 'timeout'] as const).flatMap((kind) =>
      (['a staged `next`', 'nothing staged'] as const).map(
        (next) => [kind, what, next, change] as const,
      ),
    ),
  );

  it.each(cases)(
    '[04 §9.3] `%s` of %s with %s: the message of npm, nothing changed',
    async (kind, _what, next, change) => {
      if (next !== 'nothing staged') await stage(`${A}@1.0.0`);
      const before = await fx.snapshot();
      fx.npm.fail(kind);

      // `FakeNpm` rejects with this message
      expect(await change()).toEqual({
        ok: false,
        kind,
        message: textWith(`scripted: ${kind}`),
      });

      expect(await fx.snapshot()).toEqual(before);
    },
  );

  it.each(changes)(
    '[04 §9.3] %s gives npm the registry and at most 5 minutes',
    async (_what, change) => {
      const seen: NpmRunOptions[] = [];

      await change(
        fx.watched((_dir, opts) => {
          seen.push(opts);
        }),
      );

      expect(seen.map(({ registry }) => registry)).toEqual([REGISTRY]);
      for (const { deadlineMs } of seen) {
        expect(deadlineMs).toBeGreaterThan(0);
        expect(deadlineMs).toBeLessThanOrEqual(5 * 60 * 1000);
      }
    },
  );
});

describe('[04 §9.3] the lock', () => {
  it.each(changes)(
    '[04 §9.5] %s while someone else holds it is `busy`: npm is not run, nothing changed',
    async (_what, change) => {
      await stage(`${A}@1.0.0`);
      await fx.holdLock();
      const before = await fx.snapshot();

      expect(await change()).toEqual({ ok: false, kind: 'busy' });

      expect(fx.npm.runs).toEqual([]);
      expect(await fx.snapshot()).toEqual(before);
    },
  );

  it('[04 §9.3] is held during the npm run and until the caller has decided', async () => {
    const free: Record<string, boolean> = {};
    const npm = fx.watched(() => {
      free['npm'] = fx.isLockFree();
    });

    const result = await fx.install(B, {
      npm,
      decide: () => {
        free['decide'] = fx.isLockFree();
        return 'stage';
      },
    });

    expect(result).toMatchObject(STAGED);
    expect(free).toEqual({ npm: false, decide: false });
  });

  it.each(endings)('[04 §9.3] is free after %s', async (_what, ending, change) => {
    expect(await change(fx.npm)).toMatchObject(ending);

    expect(fx.isLockFree()).toBe(true);
  });
});

describe('[03 §2.5] the expected integrity', () => {
  it('[03 §2.5] the installed one: staged', async () => {
    const integrity = integrityOf(B, '1.0.0');

    expect(await fx.install({ npm: { name: B, version: '1.0.0', integrity } })).toMatchObject(
      STAGED,
    );

    expect((await fx.contents(await fx.staged())).staged).toContainEqual(pin(B, '1.0.0'));
  });

  it('[03 §2.5] another one: `integrity-mismatch`, nothing changed', async () => {
    await stage(`${A}@1.0.0`);
    const before = await fx.snapshot();
    const integrity = integrityOf(B, '1.0.1');

    expect(await fx.install({ npm: { name: B, version: '1.0.0', integrity } })).toEqual({
      ok: false,
      kind: 'integrity-mismatch',
      message: someText,
    });

    expect(await fx.snapshot()).toEqual(before);
  });
});

describe('[04 §9.3] an uploaded `.tgz`', () => {
  const upload = (name: string, namespace: string) => {
    const tarball = fx.npm.pack({
      name,
      version: '3.0.0',
      files: {
        'package.json': JSON.stringify({ name, version: '3.0.0', kapsle: pluginBlock(namespace) }),
      },
    });
    const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
    return { tarball, pinned: { name, version: '3.0.0', integrity } };
  };
  const tarballsIn = async (dir: string): Promise<readonly string[]> =>
    (await readdir(dir, { recursive: true })).filter((file) => file.endsWith('.tgz'));

  it('[04 §9.3] is in the generation during its npm run, staged, and then gone', async () => {
    const { tarball, pinned } = upload(UPLOAD, 'up');
    const during: number[] = [];
    const npm = fx.watched(async (dir) => {
      during.push((await tarballsIn(dir)).length);
    });

    const result = await fx.install({ tarball }, { npm });

    expect(result).toMatchObject(STAGED);
    expect(result).toHaveProperty('built.installed', pinned);
    expect(during).toEqual([1]);
    expect((await fx.contents(await fx.staged())).staged).toEqual([pin(A, '1.0.0'), pinned]);
    expect(await tarballsIn(fx.pluginsDir)).toEqual([]);
  });

  it('[04 §9.3] its package stays through the next upload, install and removal', async () => {
    const first = upload(UPLOAD, 'up');
    const second = upload('@up/other', 'other');
    await fx.install({ tarball: first.tarball });

    expect(await fx.install({ tarball: second.tarball })).toMatchObject(STAGED);
    expect(await fx.install(B)).toMatchObject(STAGED);
    expect(await fx.uninstall(A)).toMatchObject(STAGED);

    const { staged, modules } = await fx.contents(await fx.staged());
    expect(staged).toEqual([pin(B, '1.0.0'), first.pinned, second.pinned]);
    expect(modules).toEqual([`${B}@1.0.0`, `${UPLOAD}@3.0.0`, '@up/other@3.0.0']);
  });
});

describe('[04 §9.3] the cache of npm', () => {
  it.each(endings)('[04 §9.3] its content is gone after %s', async (_what, ending, change) => {
    let runs = 0;
    const npm = fx.watched(async () => {
      runs += 1;
      const cache = join(fx.pluginsDir, '.cache', '_cacache');
      await mkdir(cache, { recursive: true });
      await writeFile(join(cache, 'index'), 'bytes');
    });

    expect(await change(npm)).toMatchObject(ending);

    expect(runs).toBe(1);
    expect(await fx.cache()).toEqual([]);
  });
});

describe('[03 §2.5] a removal of a package the generation does not have', () => {
  it.each([
    ['nobody installed', B],
    ['that is only a dependency', PLAIN],
    ['that is an option of npm', '--prefix=/tmp'],
  ])(
    '[03 §2.5] one %s is `unknown-package`: npm is not run, nothing changed',
    async (_what, name) => {
      const before = await fx.snapshot();

      expect(await fx.uninstall(name)).toEqual({
        ok: false,
        kind: 'unknown-package',
        message: someText,
      });

      expect(fx.npm.runs).toEqual([]);
      expect(await fx.snapshot()).toEqual(before);
      expect(fx.isLockFree()).toBe(true);
    },
  );

  it('[04 §9.2] one that `current` has and the staged `next` has not is `unknown-package`', async () => {
    await stage(`${B}@1.0.0`);

    expect(await fx.uninstall(A)).toMatchObject({ ok: false, kind: 'unknown-package' });

    expect(fx.npm.runs).toEqual([]);
    expect((await fx.pointers()).next).toBe('gen-0008');
  });

  it('[03 §2.5] with nothing ever installed it is `unknown-package`', async () => {
    const empty = await createStageFixture();
    try {
      expect(await empty.uninstall(A)).toMatchObject({ ok: false, kind: 'unknown-package' });
      expect(await empty.entries()).toEqual([]);
    } finally {
      await empty.dispose();
    }
  });
});

describe('[04 §9.3] a caller that fails while it decides', () => {
  const decide = (): never => {
    throw new Error('boom');
  };

  it.each<[string, () => Promise<unknown>]>([
    ['an install', () => fx.install(B, { decide })],
    ['a removal', () => fx.uninstall(A, { decide })],
  ])('[04 §9.3] %s stages nothing, and the lock is free', async (_what, change) => {
    await stage(`${A}@1.0.0`);
    const before = await fx.snapshot();

    await expect(change()).rejects.toThrow('boom');

    expect(await fx.snapshot()).toEqual(before);
    expect(fx.isLockFree()).toBe(true);
  });
});
