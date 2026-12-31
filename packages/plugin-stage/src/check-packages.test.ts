import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PackageStatus } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { BuiltGeneration, BuiltInstall, StageDecision } from './built-generation.js';
import type { NpmRunner } from './npm-runner.js';
import {
  createStageFixture,
  pin,
  pluginBlock,
  type Lists,
  type StageFixture,
} from './testing/stage-fixtures.js';

/** The package to install. */
const X = '@acme/x';
/** Installed before, and healthy. */
const OTHER = '@bee/other';
const HOME = '@kapsle/home';
const textWith = (text: string): unknown => expect.stringContaining(text);

let fx: StageFixture;

beforeEach(async () => {
  fx = await createStageFixture();
  fx.publish('kapsle', '1.4.0');
  fx.publish(HOME, '1.2.0', {
    kapsle: { manifest: 2, contributes: [{ kind: 'driver', id: 'home', path: './dist/index.js' }] },
  });
  fx.publish(OTHER, '1.0.0', { kapsle: pluginBlock('bee') });
  await running(`${OTHER}@1.0.0`);
});
afterEach(() => fx.dispose());

const running = async (...specs: readonly string[]): Promise<void> => {
  await fx.generation('gen-0007', specs);
  await fx.link('current', 'gen-0007');
};
/** `next` → gen-0008 with `specs`. */
const stage = async (...specs: readonly string[]): Promise<void> => {
  await fx.generation('gen-0008', specs);
  await fx.link('next', 'gen-0008');
};

const publishX = (lists: Lists = {}, more: Readonly<Record<string, unknown>> = {}): void => {
  fx.publish(X, '1.0.0', { ...lists, kapsle: pluginBlock('acme', more) });
};

/** The install is refused with this status, `detail` holds `cause`, and nothing changed. */
async function expectRefused(
  name: string,
  status: Exclude<PackageStatus, 'active'>,
  cause: string,
  npm: NpmRunner = fx.npm,
): Promise<BuiltInstall> {
  const before = await fx.snapshot();

  const result = await fx.install(name, { npm });

  expect(result).toMatchObject({
    ok: false,
    kind: 'not-active',
    built: { installed: { name }, check: { status, detail: textWith(cause) } },
  });
  expect(await fx.snapshot()).toEqual(before);
  if (result.ok || result.kind !== 'not-active') throw new Error('not refused');
  return result.built;
}

async function expectStaged(name: string, npm: NpmRunner = fx.npm): Promise<void> {
  expect(await fx.install(name, { npm })).toMatchObject({
    ok: true,
    outcome: 'staged',
    built: { installed: { name }, check: { status: 'active' } },
  });
  expect((await fx.contents(await fx.staged())).manifest).toContain(name);
}

/** The status of each user package in the assembly. */
const statusesOf = ({ assembly }: BuiltGeneration): Record<string, PackageStatus> =>
  Object.fromEntries(
    assembly.packages
      .filter(({ source }) => source === 'user')
      .map(({ name, status }) => [name, status]),
  );

describe('[04 §9.3] no package brings `kapsle` or `@kapsle/*` along', () => {
  const lists = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;

  it.each(lists.flatMap((list) => ['kapsle', HOME].map((name) => ({ list, name }))))(
    '[04 §11] `$name` in `$list` is `invalid`',
    async ({ list, name }) => {
      publishX({ [list]: { [name]: '^1.0.0' } });

      await expectRefused(X, 'invalid', name);
    },
  );

  it('[04 §9.3] an optional one that is not published, so not installed, is `invalid`', async () => {
    publishX({ optionalDependencies: { '@kapsle/nowhere': '^1.0.0' } });

    await expectRefused(X, 'invalid', '@kapsle/nowhere');
  });

  it.each(lists)('[04 §11] one in `%s` of a dependency is `invalid`', async (list) => {
    fx.publish('lib', '1.0.0', { [list]: { [HOME]: '^1.0.0' } });
    publishX({ dependencies: { lib: '^1.0.0' } });

    await expectRefused(X, 'invalid', HOME);
  });

  it('[04 §11] one named by a dependency of a dependency is `invalid`', async () => {
    fx.publish('deep', '1.0.0', { dependencies: { [HOME]: '^1.0.0' } });
    fx.publish('lib', '1.0.0', { peerDependencies: { deep: '^1.0.0' } });
    publishX({ dependencies: { lib: '^1.0.0' } });

    await expectRefused(X, 'invalid', HOME);
  });

  it('[04 §11] it is `invalid` also when that package is installed by name', async () => {
    await stage(`${OTHER}@1.0.0`, `${HOME}@1.2.0`);
    publishX({ dependencies: { [HOME]: '^1.0.0' } });

    await expectRefused(X, 'invalid', HOME);
  });

  it('[04 §9.3] an `@kapsle/*` package that names another one is `invalid`', async () => {
    fx.publish('@kapsle/unipi', '1.0.0', {
      dependencies: { [HOME]: '^1.0.0' },
      kapsle: { manifest: 2 },
    });

    await expectRefused('@kapsle/unipi', 'invalid', HOME);
  });

  it('[04 §9.3] one named by a dependency npm nested is `invalid`', async () => {
    fx.publish('lib', '1.0.0');
    publishX({ dependencies: { lib: '^1.0.0' } });
    const lockJson = z.looseObject({ packages: z.record(z.string(), z.unknown()) });
    // `FakeNpm` never nests: it has a clean `lib` at the top, this adds the one X would load
    const npm: NpmRunner = {
      install: async (spec, dir, opts) => {
        const installed = await fx.npm.install(spec, dir, opts);
        const path = `node_modules/${X}/node_modules/lib`;
        const lists = { version: '1.0.1', dependencies: { [HOME]: '^1.0.0' } };
        await mkdir(join(dir, path), { recursive: true });
        await writeFile(join(dir, path, 'package.json'), JSON.stringify({ name: 'lib', ...lists }));
        const lockPath = join(dir, 'package-lock.json');
        const lock = lockJson.parse(JSON.parse(await readFile(lockPath, 'utf8')));
        lock.packages[path] = { ...lists, integrity: 'sha512-nested' };
        await writeFile(lockPath, JSON.stringify(lock));
        return installed;
      },
      remove: (name, dir, opts) => fx.npm.remove(name, dir, opts),
    };

    await expectRefused(X, 'invalid', HOME, npm);
  });

  it('[04 §9.3] dependencies that need each other: the check ends, the package is staged', async () => {
    fx.publish('ping', '1.0.0', { dependencies: { pong: '^1.0.0' } });
    fx.publish('pong', '1.0.0', { dependencies: { ping: '^1.0.0' } });
    publishX({ dependencies: { ping: '^1.0.0' } });

    await expectStaged(X);
  });

  it('[04 §9.3] one named behind dependencies that need each other is `invalid`', async () => {
    fx.publish('ping', '1.0.0', { dependencies: { pong: '^1.0.0' } });
    fx.publish('pong', '1.0.0', { dependencies: { ping: '^1.0.0', [HOME]: '^1.0.0' } });
    publishX({ dependencies: { ping: '^1.0.0' } });

    await expectRefused(X, 'invalid', HOME);
  });

  it('[04 §9.3] in `devDependencies` only, the package is staged', async () => {
    publishX({ devDependencies: { kapsle: '^1.2.0', [HOME]: '^1.2.0' } });

    await expectStaged(X);
  });
});

describe('[04 §9.3] what is a plugin package', () => {
  it.each<[string, object]>([
    ['without', {}],
    ['with', { kapsle: pluginBlock('acme') }],
  ])('[04 §11] `kapsle` itself, %s a `kapsle` key, is `invalid`', async (_what, content) => {
    fx.publish('kapsle', '1.4.1', content);

    await expectRefused('kapsle', 'invalid', 'kapsle');
  });

  it('[04 §11] a package without a `kapsle` key is `invalid`', async () => {
    fx.publish('crc', '4.3.2');

    await expectRefused('crc', 'invalid', 'kapsle');
  });

  it('[04 §11] a dependency without a `kapsle` key is fine', async () => {
    fx.publish('crc', '4.3.2');
    publishX({ dependencies: { crc: '^4.0.0' } });

    await expectStaged(X);
  });

  it('[04 §11] an `@kapsle/*` plugin package installed by name is staged', async () => {
    await expectStaged(HOME);
  });

  it('[04 §9.3] one that `requires` an installed `@kapsle/*` package is staged', async () => {
    await stage(`${OTHER}@1.0.0`, `${HOME}@1.2.0`);
    publishX({}, { requires: { [HOME]: '>=1.2 <2' } });

    await expectStaged(X);
  });

  it('[04 §9.3] one that `requires` an `@kapsle/*` package not installed is `incompatible`', async () => {
    publishX({}, { requires: { [HOME]: '>=1.2 <2' } });

    await expectRefused(X, 'incompatible', HOME);
  });
});

describe('[04 §7] assembly over the would-be roots', () => {
  it('[04 §7] a malformed `kapsle` block is `invalid`', async () => {
    publishX({}, { contributes: 'x' });

    await expectRefused(X, 'invalid', 'contributes');
  });

  it('[04 §7] a `requires.kapsle` the release does not meet is `incompatible`', async () => {
    publishX({}, { requires: { kapsle: '>=2' } });

    await expectRefused(X, 'incompatible', 'kapsle');
  });

  it.each(['builtin', 'system'] as const)(
    '[04 §7] the name of a package in the %s root is `conflict`',
    async (source) => {
      const name = '@kapsle/driver-dali';
      const kapsle = { manifest: 2 };
      await fx.addToRoot(source, name, kapsle);
      fx.publish(name, '1.0.0', { kapsle });

      await expectRefused(name, 'conflict', name);
    },
  );

  it('[04 §7] the namespace of an installed user package is `conflict`', async () => {
    fx.publish(X, '1.0.0', { kapsle: { manifest: 2, namespaces: ['bee'] } });

    await expectRefused(X, 'conflict', 'bee');
  });

  it('[04 §9.3] a package that `plugins.json` disables is `disabled`', async () => {
    await fx.writePluginsJson(JSON.stringify({ disabled: [X] }));
    publishX();

    await expectRefused(X, 'disabled', 'plugins.json');
  });

  it('[04 §9.2] with a broken `plugins.json` nothing is installed, `detail` names the file', async () => {
    await fx.writePluginsJson('{ "disabled": [');
    publishX();

    const { assembly } = await expectRefused(X, 'disabled', 'plugins.json');

    expect(assembly.pluginsJsonProblem).toContain('plugins.json');
  });

  it('[03 §2.5] a refusal carries the whole result', async () => {
    publishX({ dependencies: { [HOME]: '^1.0.0' } });

    const built = await expectRefused(X, 'invalid', HOME);

    expect(built.installed).toEqual(pin(X, '1.0.0'));
    expect(statusesOf(built)).toMatchObject({ [OTHER]: 'active' });
  });

  it('[04 §9.3] a refused package is not staged whatever the caller decides', async () => {
    publishX({ dependencies: { [HOME]: '^1.0.0' } });
    const before = await fx.snapshot();
    const asked: string[] = [];

    const result = await fx.install(X, {
      decide: async ({ dir, check }): Promise<StageDecision> => {
        asked.push(check.status);
        // for the report, its files are still there
        await access(join(dir, 'node_modules', X, 'package.json'));
        return 'stage';
      },
    });

    expect(result).toMatchObject({ ok: false, kind: 'not-active' });
    expect(asked).toEqual(['invalid']);
    expect(await fx.snapshot()).toEqual(before);
  });
});

describe('[04 §9.3] another package that drops out with the change', () => {
  const OWNER = '@acme/owner';
  const DEPENDANT = '@dee/dependant';

  beforeEach(async () => {
    fx.publish(OWNER, '1.0.0', { kapsle: pluginBlock('acme') });
    fx.publish(OWNER, '2.0.0', { kapsle: pluginBlock('acme') });
    fx.publish(DEPENDANT, '1.0.0', {
      kapsle: pluginBlock('dee', { requires: { [OWNER]: '>=1 <2' } }),
    });
    await stage(`${OWNER}@1.0.0`, `${DEPENDANT}@1.0.0`);
  });

  it('[04 §9.3] an update is staged, and the result shows the other one `incompatible`', async () => {
    const result = await fx.install({ npm: { name: OWNER, version: '2.0.0' } });

    expect(result).toMatchObject({ ok: true, outcome: 'staged' });
    if (!result.ok) throw new Error('not built');
    expect(statusesOf(result.built)).toEqual({ [OWNER]: 'active', [DEPENDANT]: 'incompatible' });
    expect((await fx.contents(await fx.staged())).staged).toEqual([
      pin(OWNER, '2.0.0'),
      pin(DEPENDANT, '1.0.0'),
    ]);
  });

  it('[04 §9.3] a removal is staged, and the result shows the other one `incompatible`', async () => {
    const result = await fx.uninstall(OWNER);

    expect(result).toMatchObject({ ok: true, outcome: 'staged' });
    if (!result.ok) throw new Error('not built');
    expect(statusesOf(result.built)).toEqual({ [DEPENDANT]: 'incompatible' });
    expect((await fx.contents(await fx.staged())).staged).toEqual([pin(DEPENDANT, '1.0.0')]);
  });
});
