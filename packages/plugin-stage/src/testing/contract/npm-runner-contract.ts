import { createHash } from 'node:crypto';
import { access, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { NpmError } from '../../npm-error.js';
import type { NpmRunner, NpmRunOptions } from '../../npm-runner.js';
import type { FakeNpmPackage } from '../fake-npm.js';

/** A runner, the registry it installs from, and an empty generation. */
export interface NpmRunnerHarness {
  readonly runner: NpmRunner;
  /** The generation, directly in a user root (04 §9.2). Nothing is installed in it yet. */
  readonly dir: string;
  /** For every call of `runner`; `registry` is the one `publish` fills. */
  readonly opts: NpmRunOptions;
  /**
   * Makes a version known to the registry. The last one published is `latest`. The `package.json`
   * in `files` names `name` and `version` too, because the real npm reads them there.
   */
  publish(pkg: Omit<FakeNpmPackage, 'integrity'>): void | Promise<void>;
  /** The bytes of a tarball `runner` can install; the registry does not know it. */
  pack(pkg: Pick<FakeNpmPackage, 'name' | 'version' | 'files'>): Uint8Array | Promise<Uint8Array>;
}

/** The dependencies in a lock; the root's key is `""`. */
const lockJson = z.object({
  packages: z.record(
    z.string(),
    z.object({ dependencies: z.record(z.string(), z.string()).optional() }),
  ),
});

/** The dependency lists of a `package.json`. */
interface Lists {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
}

/** A package with its `package.json` and the files `more`. */
const packageOf = (
  name: string,
  version: string,
  lists: Lists = {},
  more: Readonly<Record<string, string>> = {},
) => ({
  name,
  version,
  files: { 'package.json': JSON.stringify({ name, version, ...lists }), ...more },
});

/**
 * What every `NpmRunner` promises (04 §11).
 *
 * @param make a new harness for each case; it cleans up with `onTestFinished`
 */
export function npmRunnerContract(make: () => NpmRunnerHarness | Promise<NpmRunnerHarness>): void {
  /** A new harness, and what its generation holds. */
  async function setup() {
    const harness = await make();
    const { runner, dir, opts } = harness;
    const text = (...parts: string[]): Promise<string> => readFile(join(dir, ...parts), 'utf8');
    const json = async (...parts: string[]): Promise<unknown> => JSON.parse(await text(...parts));
    const has = (...parts: string[]): Promise<boolean> =>
      access(join(dir, 'node_modules', ...parts)).then(
        () => true,
        () => false,
      );
    return {
      dir,
      text,
      has,
      pack: (pkg: Parameters<NpmRunnerHarness['pack']>[0]) => harness.pack(pkg),
      manifest: () => json('package.json'),
      lock: () => json('package-lock.json'),
      install: (spec: string) => runner.install(spec, dir, opts),
      remove: (name: string) => runner.remove(name, dir, opts),
      publish: async (...packages: Omit<FakeNpmPackage, 'integrity'>[]): Promise<void> => {
        // In order: the last one is `latest`.
        for (const pkg of packages) await harness.publish(pkg);
      },
      /** `name` is in node_modules and in the lock, in this version. */
      expectInstalled: async (name: string, version: string): Promise<void> => {
        expect(await json('node_modules', name, 'package.json')).toMatchObject({ name, version });
        expect(await json('package-lock.json')).toMatchObject({
          packages: { [`node_modules/${name}`]: { version } },
        });
      },
      /** `name` is neither in node_modules nor in the lock. */
      expectGone: async (name: string): Promise<void> => {
        expect(await has(name), `node_modules/${name}`).toBe(false);
        expect(await json('package-lock.json')).not.toHaveProperty([
          'packages',
          `node_modules/${name}`,
        ]);
      },
      /** The direct dependencies are exactly `saved`, in package.json and in the lock's root. */
      expectDirect: async (saved: Readonly<Record<string, string>>): Promise<void> => {
        expect(await json('package.json')).toHaveProperty('dependencies', saved);
        const { packages } = lockJson.parse(await json('package-lock.json'));
        expect(packages['']?.dependencies).toEqual(saved);
      },
      /** Everything a failed call must leave as it was. */
      state: async () => ({
        manifest: await text('package.json'),
        lock: await text('package-lock.json'),
        files: (await readdir(join(dir, 'node_modules'), { recursive: true }))
          // npm's own notes, not packages
          .filter((file) => !file.startsWith('.'))
          .sort(),
      }),
    };
  }

  describe('[04 §11] npmRunnerContract', () => {
    it('[04 §11] an exact version: the answer, the files, package.json and the lock', async () => {
      const { publish, install, text, lock, expectDirect, expectInstalled } = await setup();
      const code = { 'dist/index.js': 'export const v = 1;' };
      await publish(
        { ...packageOf('@acme/x', '1.4.2', {}, code), publisher: 'acme-bot' },
        packageOf('@acme/x', '1.5.0'),
      );

      const answer = await install('@acme/x@1.4.2');

      const { integrity } = answer;
      expect(integrity).toMatch(/^sha512-/);
      expect(answer).toEqual({
        name: '@acme/x',
        version: '1.4.2',
        integrity,
        publisher: 'acme-bot',
      });
      expect(await text('node_modules', '@acme/x', 'dist/index.js')).toBe(code['dist/index.js']);
      await expectInstalled('@acme/x', '1.4.2');
      await expectDirect({ '@acme/x': '^1.4.2' });
      expect(await lock()).toMatchObject({
        packages: { 'node_modules/@acme/x': { version: '1.4.2', integrity } },
      });
    });

    it.each([
      ['^1.0.0', '1.5.0', '^1.5.0'],
      ['1', '1.5.0', '^1.5.0'],
      // Narrower than `^`: saved as typed.
      ['~1.4.0', '1.4.2', '~1.4.0'],
      ['1.4.x', '1.4.2', '1.4.x'],
    ])(
      '[04 §11] the range `%s` installs the highest version in it, %s, saved as `%s`',
      async (range, version, saved) => {
        const { publish, install, expectDirect, expectInstalled } = await setup();
        const versions = ['1.4.0', '1.4.2', '1.5.0', '2.0.0'];
        await publish(...versions.map((v) => packageOf('x', v)));

        expect(await install(`x@${range}`)).toMatchObject({ name: 'x', version });

        await expectInstalled('x', version);
        await expectDirect({ x: saved });
      },
    );

    it('[04 §11] an install of `latest`', async () => {
      const { publish, install, expectDirect, expectInstalled } = await setup();
      await publish(packageOf('x', '1.0.0'), packageOf('x', '2.1.0'));

      expect(await install('x@latest')).toMatchObject({ name: 'x', version: '2.1.0' });

      await expectInstalled('x', '2.1.0');
      await expectDirect({ x: '^2.1.0' });
    });

    it.each([
      ['its path', '', '.', 'file:up.tgz'],
      ['`file:`', 'file:', '..', 'file:../up.tgz'],
    ])('[04 §11] a tarball by %s', async (_what, prefix, folder, saved) => {
      const { pack, dir, install, lock, expectDirect, expectInstalled } = await setup();
      const bytes = await pack(packageOf('@acme/up', '3.0.0'));
      const file = join(folder === '.' ? dir : dirname(dir), 'up.tgz');
      await writeFile(file, bytes);
      const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

      // No publisher.
      expect(await install(`${prefix}${file}`)).toEqual({
        name: '@acme/up',
        version: '3.0.0',
        integrity,
      });

      await expectInstalled('@acme/up', '3.0.0');
      await expectDirect({ '@acme/up': saved });
      expect(await lock()).toMatchObject({ packages: { 'node_modules/@acme/up': { integrity } } });
    });

    it('[04 §11] a second package: both are in package.json, the lock, node_modules', async () => {
      const { publish, install, expectDirect, expectInstalled } = await setup();
      await publish(packageOf('x', '1.0.0'), packageOf('y', '2.0.0'));

      await install('x@1.0.0');
      await install('y@2.0.0');

      await expectInstalled('x', '1.0.0');
      await expectInstalled('y', '2.0.0');
      await expectDirect({ x: '^1.0.0', y: '^2.0.0' });
    });

    it('[04 §11] an update: the new version everywhere, no file of the old one', async () => {
      const { publish, install, has, expectDirect, expectInstalled } = await setup();
      await publish(
        packageOf('x', '1.0.0', {}, { 'old.js': '' }),
        packageOf('x', '2.0.0', {}, { 'new.js': '' }),
      );
      await install('x@1.0.0');
      expect(await has('x', 'old.js')).toBe(true);

      expect(await install('x@2.0.0')).toMatchObject({ name: 'x', version: '2.0.0' });

      await expectInstalled('x', '2.0.0');
      await expectDirect({ x: '^2.0.0' });
      expect(await has('x', 'new.js')).toBe(true);
      expect(await has('x', 'old.js')).toBe(false);
    });

    it('[04 §11] an update drops a dependency only the old version had', async () => {
      const { publish, install, expectInstalled, expectGone } = await setup();
      await publish(
        packageOf('dropped', '1.0.0'),
        packageOf('kept', '1.0.0'),
        packageOf('x', '1.0.0', { dependencies: { dropped: '^1.0.0', kept: '^1.0.0' } }),
        packageOf('x', '2.0.0', { dependencies: { kept: '^1.0.0' } }),
      );
      await install('x@1.0.0');
      await expectInstalled('dropped', '1.0.0');

      await install('x@2.0.0');

      await expectGone('dropped');
      await expectInstalled('kept', '1.0.0');
    });

    it('[04 §11] a removal: gone everywhere, the other package stays', async () => {
      const { publish, install, remove, expectDirect, expectInstalled, expectGone } = await setup();
      await publish(packageOf('x', '1.0.0'), packageOf('y', '2.0.0'));
      await install('x@1.0.0');
      await install('y@2.0.0');

      await remove('x');

      await expectGone('x');
      await expectInstalled('y', '2.0.0');
      await expectDirect({ y: '^2.0.0' });
    });

    it('[04 §11] removal of the only package: no dependencies, a lock without root', async () => {
      const { publish, install, remove, manifest, lock, has } = await setup();
      await publish(packageOf('x', '1.0.0'));
      await install('x@1.0.0');

      await remove('x');

      expect(await has('x')).toBe(false);
      expect(await manifest()).not.toHaveProperty('dependencies');
      expect(await lock()).toHaveProperty('packages', {});
    });

    it('[04 §9.2] after the removal of the only package a tarball installs', async () => {
      const { publish, pack, dir, install, remove, expectDirect, expectInstalled } = await setup();
      await publish(packageOf('x', '1.0.0'));
      await install('x@1.0.0');
      await remove('x');
      const file = join(dir, 'up.tgz');
      await writeFile(file, await pack(packageOf('up', '3.0.0')));

      expect(await install(file)).toMatchObject({ name: 'up', version: '3.0.0' });

      await expectInstalled('up', '3.0.0');
      await expectDirect({ up: 'file:up.tgz' });
    });

    it('[04 §11] a dependency is installed, its range is in the lock', async () => {
      const { publish, install, lock, expectDirect, expectInstalled } = await setup();
      await publish(
        packageOf('crc', '4.3.2'),
        packageOf('crc', '5.0.0'),
        packageOf('x', '1.0.0', { dependencies: { crc: '^4' } }),
      );

      await install('x@1.0.0');

      await expectInstalled('crc', '4.3.2');
      await expectDirect({ x: '^1.0.0' });
      expect(await lock()).toMatchObject({
        packages: { 'node_modules/x': { dependencies: { crc: '^4' } } },
      });
    });

    it('[04 §11] a dependency of a dependency is installed too', async () => {
      const { publish, install, lock, expectInstalled } = await setup();
      await publish(
        packageOf('deep', '1.2.0'),
        packageOf('crc', '4.3.2', { dependencies: { deep: '~1.2.0' } }),
        packageOf('x', '1.0.0', { dependencies: { crc: '^4' } }),
      );

      await install('x@1.0.0');

      await expectInstalled('deep', '1.2.0');
      expect(await lock()).toMatchObject({
        packages: { 'node_modules/crc': { dependencies: { deep: '~1.2.0' } } },
      });
    });

    it('[04 §11] a peer dependency is installed', async () => {
      const { publish, install, lock, expectDirect, expectInstalled } = await setup();
      const peerDependencies = { peer: '^2.0.0' };
      await publish(packageOf('peer', '2.3.0'), packageOf('x', '1.0.0', { peerDependencies }));

      await install('x@1.0.0');

      await expectInstalled('peer', '2.3.0');
      await expectDirect({ x: '^1.0.0' });
      expect(await lock()).toMatchObject({ packages: { 'node_modules/x': { peerDependencies } } });
    });

    it('[04 §11] an installed dependency that fits stays, though a higher one exists', async () => {
      const { publish, install, expectInstalled } = await setup();
      const dependencies = { crc: '^4.0.0' };
      await publish(packageOf('crc', '4.0.0'), packageOf('x', '1.0.0', { dependencies }));
      await install('x@1.0.0');
      await publish(packageOf('crc', '4.5.0'), packageOf('y', '1.0.0', { dependencies }));

      await install('y@1.0.0');

      await expectInstalled('crc', '4.0.0');
    });

    it('[04 §11] an installed dependency that does not fit: the highest that fits all', async () => {
      const { publish, install, expectInstalled } = await setup();
      await publish(
        packageOf('crc', '4.0.0'),
        packageOf('x', '1.0.0', { dependencies: { crc: '^4.0.0' } }),
      );
      await install('x@1.0.0');
      await publish(
        packageOf('crc', '4.5.0'),
        packageOf('crc', '4.6.0'),
        packageOf('crc', '5.0.0'),
        packageOf('y', '1.0.0', { dependencies: { crc: '^4.5.0' } }),
      );

      await install('y@1.0.0');

      await expectInstalled('crc', '4.6.0');
    });

    it('[04 §11] a removal: a shared dependency stays, an unneeded one goes', async () => {
      const { publish, install, remove, expectInstalled, expectGone } = await setup();
      await publish(
        packageOf('deep', '1.0.0'),
        packageOf('only-x', '1.0.0', { dependencies: { deep: '1.0.0' } }),
        packageOf('shared', '1.0.0'),
        packageOf('x', '1.0.0', { dependencies: { 'only-x': '1.0.0', shared: '1.0.0' } }),
        packageOf('y', '1.0.0', { dependencies: { shared: '1.0.0' } }),
      );
      await install('x@1.0.0');
      await install('y@1.0.0');
      await expectInstalled('deep', '1.0.0');

      await remove('x');

      for (const name of ['x', 'only-x', 'deep']) await expectGone(name);
      for (const name of ['y', 'shared']) await expectInstalled(name, '1.0.0');
    });

    it('[04 §11] a removed package another one needs stays, but not as direct', async () => {
      const { publish, install, remove, expectDirect, expectInstalled } = await setup();
      await publish(
        packageOf('crc', '4.0.0'),
        packageOf('x', '1.0.0', { dependencies: { crc: '^4.0.0' } }),
      );
      await install('crc@4.0.0');
      await install('x@1.0.0');
      await expectDirect({ crc: '^4.0.0', x: '^1.0.0' });

      await remove('crc');

      await expectInstalled('crc', '4.0.0');
      await expectDirect({ x: '^1.0.0' });
    });

    it('[04 §11] an optional dependency: installed when published, else left out', async () => {
      const { publish, install, has, lock, expectInstalled } = await setup();
      const optionalDependencies = { there: '^1.0.0', unknown: '^1.0.0', 'too-old': '^2.0.0' };
      await publish(
        packageOf('there', '1.1.0'),
        packageOf('too-old', '1.0.0'),
        packageOf('x', '1.0.0', { optionalDependencies }),
      );

      await install('x@1.0.0');

      await expectInstalled('x', '1.0.0');
      await expectInstalled('there', '1.1.0');
      expect(await has('unknown')).toBe(false);
      expect(await has('too-old')).toBe(false);
      expect(await lock()).toMatchObject({
        packages: { 'node_modules/x': { optionalDependencies } },
      });
    });

    it.each<[string, string, Lists]>([
      ['an unknown package', 'nobody@1.0.0', {}],
      ['an unknown version', 'x@9.9.9', {}],
      ['a range without a version', 'x@^9.0.0', {}],
      ['a missing dependency', 'x@1.0.0', { dependencies: { nobody: '^1.0.0' } }],
      ['a missing peer dependency', 'x@1.0.0', { peerDependencies: { nobody: '^1.0.0' } }],
      ['a dependency range without a version', 'x@1.0.0', { dependencies: { base: '^9.0.0' } }],
    ])('[04 §11] %s is `npm-failed`, and nothing changes', async (_what, spec, lists) => {
      const { publish, install, state } = await setup();
      await publish(packageOf('base', '1.0.0'), packageOf('x', '1.0.0', lists));
      await install('base@1.0.0');
      const before = await state();

      const error: unknown = await install(spec).then(
        () => undefined,
        (reason: unknown) => reason,
      );

      expect(error).toBeInstanceOf(NpmError);
      expect(error).toHaveProperty('kind', 'npm-failed');
      expect(await state()).toEqual(before);
    });
  });
}
