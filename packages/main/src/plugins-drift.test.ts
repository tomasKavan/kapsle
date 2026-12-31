// The issues of the user root in `main:config`: drift from `packages` (04 §9.5), a broken
// `plugins.json` (04 §9.2). A real daemon on fake runners.
import { createHash } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Issue, Value } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkConfig } from './check-config.js';
import { ApplyHarness, ok, type Entries } from './testing/apply-fixtures.js';
import {
  createGenerationFixture,
  type GenerationFixture,
  type StagedPackage,
} from './testing/generation-fixtures.js';

type Packages = Readonly<Record<string, string>>;

const WM3F = '@acme/kapsle-wm3f';
const SOLAR = '@other/solar-profiles';
const GONE = '@third/gone';
const ALL = [WM3F, SOLAR, GONE];

const DECLARED: Packages = { [WM3F]: '^1.4.0', [SOLAR]: '2.1.0' };

const built = (name: string, version: string, spec?: string): StagedPackage => ({
  name,
  version,
  integrity: `sha512-${name}`,
  ...(spec === undefined ? {} : { spec }),
});
/** What a `sync` of `DECLARED` leaves. */
const AS_DECLARED = [built(WM3F, '1.4.2', '^1.4.0'), built(SOLAR, '2.1.0', '2.1.0')];

let h: ApplyHarness;
let generations: GenerationFixture;

beforeEach(async () => {
  h = await ApplyHarness.create();
  generations = await createGenerationFixture(h.stateDir);
});
afterEach(() => h.dispose());

const writeStatic = (
  packages: Packages | undefined,
  { drivers = {}, main = {} }: { drivers?: Entries; main?: Readonly<Record<string, Value>> } = {},
): Promise<void> =>
  h.writeStatic(
    { drivers },
    {
      main: { plugins: packages === undefined ? {} : { locked: true, packages }, ...main },
    },
  );

/** `pointer` → `gen` with these packages; `staged` as in `GenerationContent`. */
async function has(
  pointer: 'current' | 'next',
  gen: string,
  packages: readonly StagedPackage[],
  staged: readonly StagedPackage[] | null = packages,
): Promise<void> {
  await generations.generation(gen, { packages, staged });
  await generations.link(pointer, gen);
}

const issuesWith = (rule: string): Issue[] =>
  h.control.snapshot().config.issues.filter((issue) => issue.rule === rule);

/** One `plugins-drift`, which names these packages and no other. */
function expectDrift(...names: readonly string[]): void {
  const issues = issuesWith('plugins-drift');
  expect(issues).toEqual([
    expect.objectContaining({ code: 'rule', path: ['main', 'plugins', 'packages'] }),
  ]);
  const text = JSON.stringify(issues[0]?.message);
  expect(ALL.filter((name) => text.includes(name))).toEqual(names);
}

describe('[04 §9.5] `plugins-drift` at the start', () => {
  it('[04 §11] `current` differs by a spec: the issue names that package, the daemon starts', async () => {
    await writeStatic(DECLARED, { drivers: { S: ok('s') } });
    await has('current', 'gen-0007', [
      built(WM3F, '1.4.2', '^1.3.0'),
      built(SOLAR, '2.1.0', '2.1.0'),
    ]);

    await h.start();

    expectDrift(WM3F);
    expect(h.runners.runner('driver', 'S').state).toBe('running');
  });

  it('[04 §11] `current` differs by its lock', async () => {
    await writeStatic(DECLARED);
    const [wm3f, solar] = AS_DECLARED;
    if (wm3f === undefined || solar === undefined) throw new Error('no packages');
    await has('current', 'gen-0007', AS_DECLARED, [wm3f, { ...solar, integrity: 'sha512-hand' }]);

    await h.start();

    expectDrift(SOLAR);
  });

  it('[04 §9.5] a package too many and one too few are both named', async () => {
    await writeStatic({ [WM3F]: '^1.4.0', [GONE]: '1.0.0' });
    await has('current', 'gen-0007', AS_DECLARED);

    await h.start();

    expectDrift(SOLAR, GONE);
  });

  it('[04 §11] a tarball: none while it is as installed, the issue once it is gone', async () => {
    const path = join(h.stateDir, 'gone-1.0.0.tgz');
    await writeFile(path, 'bytes');
    const spec = `file:${path}`;
    const integrity = `sha512-${createHash('sha512').update('bytes').digest('base64')}`;
    await writeStatic({ ...DECLARED, [GONE]: spec });
    await has('current', 'gen-0007', [
      ...AS_DECLARED,
      { ...built(GONE, '1.0.0', spec), integrity },
    ]);

    await h.start();
    expect(issuesWith('plugins-drift')).toEqual([]);
    await rm(path);
    await h.start();

    expectDrift(GONE);
  });

  it('[04 §9.5] never synced: all declared packages are named', async () => {
    await writeStatic(DECLARED);

    await h.start();

    expectDrift(WM3F, SOLAR);
  });

  it('[04 §9.5] no `staged.json`: all declared packages are named', async () => {
    await writeStatic(DECLARED);
    await has('current', 'gen-0007', AS_DECLARED, null);

    await h.start();

    expectDrift(WM3F, SOLAR);
  });

  it('[04 §9.5] `{}` and a `current` with a package', async () => {
    await writeStatic({});
    await has('current', 'gen-0007', [built(WM3F, '1.4.2')]);

    await h.start();

    expectDrift(WM3F);
  });
});

describe('[04 §9.5] no `plugins-drift`', () => {
  it('[04 §9.5] when `current` is built from `packages`', async () => {
    await writeStatic(DECLARED);
    await has('current', 'gen-0007', AS_DECLARED);

    await h.start();

    expect(issuesWith('plugins-drift')).toEqual([]);
  });

  it.each<[string, readonly StagedPackage[], null | undefined]>([
    ['made by an install', [built(WM3F, '1.4.2')], undefined],
    ['without `staged.json`', [built(WM3F, '1.4.2')], null],
  ])('[04 §11] without `packages`, with a `current` %s', async (_what, packages, staged) => {
    await writeStatic(undefined);
    await has('current', 'gen-0007', packages, staged);

    await h.start();

    expect(issuesWith('plugins-drift')).toEqual([]);
  });

  it('[02 §7] in `config check`, which runs only steps 1–5 of the start', async () => {
    const staticFile = join(h.stateDir, 'candidate.yaml');
    const plugins = { locked: true, packages: DECLARED };
    await writeFile(staticFile, JSON.stringify({ main: { dynamicConfig: false, plugins } }));
    await has('current', 'gen-0007', [built(GONE, '1.0.0')]);

    const issues = await checkConfig({
      builtInRoot: h.builtInRoot,
      stateDir: h.stateDir,
      kapsleVersion: '1.4.0',
      files: { staticFile, dynamicFile: join(h.stateDir, 'none.yaml') },
      log: new FakeLogger(),
    });

    expect(issues).toEqual([]);
  });
});

describe('[04 §9.5] drift is checked after promotion', () => {
  beforeEach(async () => {
    await writeStatic(DECLARED);
    await has('current', 'gen-0007', [built(GONE, '1.0.0', '1.0.0')]);
  });

  it('[04 §9.5] a synced `next` becomes `current`: no issue', async () => {
    await has('next', 'gen-0008', AS_DECLARED);

    await h.start();

    expect(await generations.target('current')).toBe('gen-0008');
    expect(issuesWith('plugins-drift')).toEqual([]);
  });

  it('[04 §9.5] a refused `next`: the issue of `current`', async () => {
    await has('next', 'gen-0008', AS_DECLARED, null);

    await h.start();

    expect(await generations.target('current')).toBe('gen-0007');
    expectDrift(WM3F, SOLAR, GONE);
  });
});

describe('[03 §2.3] the issues of the start stay in `main:config`', () => {
  /** One issue of this rule, with a path below `main`. */
  const expectOne = (rule: string): void => {
    expect(issuesWith(rule).map(({ code, path }) => [code, path[0]])).toEqual([['rule', 'main']]);
  };

  it('[04 §9.2] `plugins-json-invalid` is there, and the daemon starts', async () => {
    await writeStatic(undefined);
    await generations.generation('gen-0007', { packages: [] });
    await writeFile(join(generations.pluginsDir, 'plugins.json'), '{ "disabled": [');

    await h.start();

    expectOne('plugins-json-invalid');
  });

  it.each([
    ['an accepted', {}, true],
    ['a rejected', { keepRevisions: 0 }, false],
  ])('[03 §2.3] both issues, after %s reload', async (_what, main, accepted) => {
    await writeStatic(DECLARED);
    await has('current', 'gen-0007', [built(GONE, '1.0.0')]);
    await writeFile(join(generations.pluginsDir, 'plugins.json'), '{ "disabled": [');
    const daemon = await h.start();

    await writeStatic(DECLARED, { main });
    expect((await daemon.reload()).ok).toBe(accepted);

    expectDrift(WM3F, SOLAR, GONE);
    expectOne('plugins-json-invalid');
  });
});

describe('[04 §9.5] a plugin that is missing', () => {
  it('[04 §9.5] of a static entry still stops the start', async () => {
    await writeStatic(DECLARED, { drivers: { W: { type: 'acme.one' } } });

    await expect(h.start()).rejects.toThrow('unknown-type');
  });
});
