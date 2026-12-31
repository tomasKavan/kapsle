import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeCalendarClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assemblePlugins } from './assemble-plugins.js';
import { promoteGeneration } from './promote-generation.js';
import { resolveUserRoot } from './resolve-user-root.js';
import {
  createGenerationFixture,
  LOCK_FILE,
  STAGED_FILE,
  type GenerationContent,
  type GenerationFixture,
  type PinnedPackage,
} from './testing/generation-fixtures.js';
import { createPluginRootFixture, driverBlock } from './testing/plugin-root-fixtures.js';

const NOW = new Date('2026-06-15T12:00:00Z');
const hoursAgo = (hours: number): Date => new Date(NOW.getTime() - hours * 3_600_000);

const WM3F: PinnedPackage = {
  name: '@acme/kapsle-wm3f',
  version: '1.4.2',
  integrity: 'sha512-wm3f',
};
const SOLAR: PinnedPackage = {
  name: '@other/solar-profiles',
  version: '2.1.0',
  integrity: 'sha512-solar',
};
const LIB: PinnedPackage = { name: 'some-lib', version: '3.0.0', integrity: 'sha512-lib' };

let fx: GenerationFixture;
let log: FakeLogger;
let release: (() => void) | undefined;

beforeEach(async () => {
  fx = await createGenerationFixture();
  log = new FakeLogger();
});
afterEach(async () => {
  release?.();
  release = undefined;
  await fx.remove();
});

const promote = () =>
  promoteGeneration({ stateDir: fx.stateDir, log, calendar: new FakeCalendarClock(NOW) });

const holdLock = async (): Promise<void> => {
  release = await fx.holdLock();
};

/** `previous` → gen-0006, `current` → gen-0007. */
async function installed(): Promise<void> {
  await fx.generation('gen-0006', { packages: [WM3F] });
  await fx.generation('gen-0007', { packages: [WM3F] });
  await fx.link('previous', 'gen-0006');
  await fx.link('current', 'gen-0007');
}

/** `next` → gen-0008. */
async function stage(content: GenerationContent = { packages: [WM3F, SOLAR] }): Promise<void> {
  await fx.generation('gen-0008', content);
  await fx.link('next', 'gen-0008');
}

async function pointers(): Promise<Record<string, string | undefined>> {
  return {
    previous: await fx.target('previous'),
    current: await fx.target('current'),
    next: await fx.target('next'),
  };
}

const PROMOTED = { previous: 'gen-0007', current: 'gen-0008', next: undefined };
const UNMOVED = { previous: 'gen-0006', current: 'gen-0007', next: undefined };

/** `next` is gone with its generation, the other two stay, and something was logged. */
async function expectRefused(): Promise<void> {
  await promote();

  expect(await pointers()).toEqual(UNMOVED);
  expect(await fx.entries()).toEqual(['current', 'gen-0006', 'gen-0007', 'previous']);
  expect(log.entries).not.toEqual([]);
}

describe('[04 §9.2] promotion of a staged generation', () => {
  it('[04 §11] an accepted `next` becomes `current`, the old `current` is `previous`, `next` is removed', async () => {
    await installed();
    await stage();

    await promote();

    expect(await pointers()).toEqual(PROMOTED);
  });

  it('[04 §9.2] an accepted `next` without a `current` becomes `current`, with no `previous`', async () => {
    await stage();

    await promote();

    expect(await pointers()).toEqual({
      previous: undefined,
      current: 'gen-0008',
      next: undefined,
    });
    expect(await fx.entries()).toEqual(['current', 'gen-0008']);
  });

  it('[04 §9.2] without a `next`, `current` and `previous` stay', async () => {
    await installed();

    await promote();

    expect(await pointers()).toEqual(UNMOVED);
    expect(await fx.entries()).toEqual(['current', 'gen-0006', 'gen-0007', 'previous']);
  });

  it('[04 §9.2] a state directory with nothing installed yet lets the start go on', async () => {
    await expect(promote()).resolves.toBeUndefined();
  });
});

describe('[04 §9.2] a refused staged generation', () => {
  beforeEach(installed);

  it('[04 §11] a direct dependency in the lock that `staged.json` does not name is refused', async () => {
    await stage({ packages: [WM3F, SOLAR], staged: [WM3F] });

    await expectRefused();
  });

  it('[04 §11] a direct dependency of `staged.json` that the lock lacks is refused', async () => {
    await stage({ packages: [WM3F], staged: [WM3F, SOLAR] });

    await expectRefused();
  });

  it('[04 §11] another `version` than in `staged.json` is refused', async () => {
    await stage({ packages: [WM3F, SOLAR], staged: [WM3F, { ...SOLAR, version: '2.1.1' }] });

    await expectRefused();
  });

  it('[04 §11] another `integrity` than in `staged.json` is refused', async () => {
    await stage({
      packages: [WM3F, SOLAR],
      staged: [WM3F, { ...SOLAR, integrity: 'sha512-other' }],
    });

    await expectRefused();
  });

  it('[04 §11] a generation without `staged.json` is refused', async () => {
    await stage({ packages: [WM3F], staged: null });

    await expectRefused();
  });

  it('[04 §11] a generation without `package-lock.json` is refused', async () => {
    await stage();
    await rm(join(fx.pluginsDir, 'gen-0008', LOCK_FILE));

    await expectRefused();
  });

  it.each([STAGED_FILE, LOCK_FILE])(
    '[04 §9.2] a `%s` that does not parse is refused',
    async (file) => {
      await stage();
      await writeFile(join(fx.pluginsDir, 'gen-0008', file), '{ "packages": [');

      await expectRefused();
    },
  );

  it.each([STAGED_FILE, LOCK_FILE])(
    '[04 §9.2] a `%s` that cannot be read is refused',
    async (file) => {
      await stage();
      const path = join(fx.pluginsDir, 'gen-0008', file);
      // a directory fails to read for root too, unlike a file mode
      await rm(path);
      await mkdir(path);

      await expectRefused();
    },
  );

  it.each<[string, GenerationContent]>([
    ['no entry at all', { packages: [], staged: [WM3F], rootEntry: false }],
    [
      'only its `node_modules/<name>`',
      { packages: [], transitive: [WM3F], staged: [WM3F], rootEntry: false },
    ],
  ])(
    '[04 §9.2] a lock without a root entry is refused when `staged.json` names a package and the lock has %s',
    async (_, content) => {
      await stage(content);

      await expectRefused();
    },
  );

  // `staged.json` names no package, so a broken lock read as "no dependencies" would pass
  it('[04 §11] a missing lock is refused when `staged.json` names no package', async () => {
    await stage({ packages: [] });
    await rm(join(fx.pluginsDir, 'gen-0008', LOCK_FILE));

    await expectRefused();
  });

  it.each([
    ['does not parse', '{ "packages": ['],
    ['has no `packages`', '{ "lockfileVersion": 3 }'],
  ])(
    '[04 §9.2] a lock that %s is refused when `staged.json` names no package',
    async (_, content) => {
      await stage({ packages: [] });
      await writeFile(join(fx.pluginsDir, 'gen-0008', LOCK_FILE), content);

      await expectRefused();
    },
  );
});

describe('[04 §9.2] an accepted staged generation', () => {
  beforeEach(installed);

  it('[04 §9.2] no packages in `staged.json` and no root `dependencies` is accepted', async () => {
    await stage({ packages: [] });

    await promote();

    expect(await pointers()).toEqual(PROMOTED);
  });

  it('[04 §11] a lock without a root entry is accepted when `staged.json` names no package', async () => {
    await stage({ packages: [], rootEntry: false });

    await promote();

    expect(await pointers()).toEqual(PROMOTED);
  });

  it('[04 §11] a transitive dependency that `staged.json` does not name is accepted', async () => {
    await stage({ packages: [WM3F], transitive: [LIB] });

    await promote();

    expect(await pointers()).toEqual(PROMOTED);
  });
});

describe('[04 §9.2] clean-up', () => {
  beforeEach(async () => {
    await installed();
    await fx.generation('gen-0001', { packages: [WM3F] });
  });

  it('[04 §11] unused `gen-*` are deleted after a `next` is promoted', async () => {
    await stage();

    await promote();

    expect(await fx.entries()).toEqual(['current', 'gen-0007', 'gen-0008', 'previous']);
  });

  it('[04 §11] unused `gen-*` are deleted without a `next`, and the lock is given back', async () => {
    await promote();

    expect(await fx.entries()).toEqual(['current', 'gen-0006', 'gen-0007', 'previous']);
    await holdLock(); // throws while the clean-up still holds it
  });

  it('[04 §11] unused `gen-*` are kept while the lock is held', async () => {
    await holdLock();

    await promote();

    expect(await fx.entries()).toEqual(['current', 'gen-0001', 'gen-0006', 'gen-0007', 'previous']);
  });

  it('[04 §9.2] while the lock is held, a `next` is still promoted without waiting', async () => {
    await stage();
    await holdLock();

    // the lock is released only after the test, so a promotion that waits never ends
    await promote();

    expect(await pointers()).toEqual(PROMOTED);
  });

  it('[04 §9.2] a `.building-*` younger than a day stays', async () => {
    await fx.building('.building-0009', hoursAgo(23));

    await promote();

    expect(await fx.entries()).toContain('.building-0009');
  });

  it('[04 §9.2] a `.building-*` older than a day is removed', async () => {
    await fx.building('.building-0009', hoursAgo(25));

    await promote();

    expect(await fx.entries()).not.toContain('.building-0009');
  });
});

describe('[02 §10.3] `config check`: the user root the daemon will start with', () => {
  const rootOf = (pointer: 'current' | 'next'): string =>
    join(fx.stateDir, 'plugins', pointer, 'node_modules');

  it('[02 §10.3] is that of an accepted `next`', async () => {
    await installed();
    await stage();

    expect(await resolveUserRoot(fx.stateDir)).toBe(rootOf('next'));
  });

  it('[02 §10.3] is that of a `next` without packages whose lock has no root entry', async () => {
    await installed();
    await stage({ packages: [], rootEntry: false });

    expect(await resolveUserRoot(fx.stateDir)).toBe(rootOf('next'));
  });

  it('[02 §10.3] is that of `current` when nothing is staged', async () => {
    await installed();

    expect(await resolveUserRoot(fx.stateDir)).toBe(rootOf('current'));
  });

  it('[02 §10.3] is that of `current` when nothing is installed', async () => {
    expect(await resolveUserRoot(fx.stateDir)).toBe(rootOf('current'));
  });

  it.each<[string, GenerationContent]>([
    ['another `version`', { packages: [WM3F], staged: [{ ...WM3F, version: '1.4.3' }] }],
    ['no `staged.json`', { packages: [WM3F], staged: null }],
  ])('[02 §10.3] is that of `current` when `next` has %s', async (_, content) => {
    await installed();
    await stage(content);

    expect(await resolveUserRoot(fx.stateDir)).toBe(rootOf('current'));
  });

  it.each<[string, GenerationContent]>([
    ['accepted', { packages: [WM3F] }],
    ['refused', { packages: [WM3F], staged: null }],
  ])('[02 §10.3] asking changes nothing on disk, with an %s `next`', async (_, content) => {
    await installed();
    await fx.generation('gen-0001', { packages: [WM3F] });
    await fx.building('.building-0009', hoursAgo(25));
    await stage(content);
    const before = await fx.snapshot();

    await resolveUserRoot(fx.stateDir);

    expect(await fx.snapshot()).toEqual(before);
  });
});

describe('[02 §10.3] promotion before assembly', () => {
  it('[02 §10.3] a staged `next` becomes `current` before assembly', async () => {
    const roots = await createPluginRootFixture();
    try {
      await roots.addHost();
      await roots.add('user', '@usr/kapsle-old', driverBlock('old'));
      // the staged generation, in the state dir the assembly reads
      const staged = await createGenerationFixture(roots.stateDir);
      await staged.generation('gen-0008', { packages: [{ ...WM3F, version: '1.0.0' }] });
      await roots.addToGeneration('gen-0008', WM3F.name, driverBlock('new'));
      await roots.link('next', 'gen-0008');

      await promoteGeneration({
        stateDir: roots.stateDir,
        log,
        calendar: new FakeCalendarClock(NOW),
      });
      const { manifest } = await assemblePlugins(roots.input());

      expect([...(manifest.plugins.get('driver')?.keys() ?? [])]).toEqual(['new.one']);
    } finally {
      await roots.remove();
    }
  });
});
