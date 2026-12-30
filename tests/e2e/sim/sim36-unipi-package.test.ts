import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, stat, symlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import ts from 'typescript';
import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import type { LoadedPack } from '../harness/load-pack.js';

const config = makeConfig({
  id: 'unipi-package',
  title: 'the packed `@kapsle/unipi` as a system package',
  description: '`npm pack`, unpacked into a system root as `kapsle-unipi` does (basics/01 §3.3.2)',
});

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const LOAD_PACK = fileURLToPath(new URL('../harness/load-pack.ts', import.meta.url));
const NAME = '@kapsle/unipi';
/** The packages of the host that define the kinds `unipi` contributes to. */
const HOST = ['module-sdk', 'modbus-kit', 'hw-definitions'];
/** `npm pack` and a `node` child take real time. */
const TIMEOUT = { timeout: 60_000 };

const run = promisify(execFile);

interface PackageJson {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly kapsle: {
    readonly contributes: readonly {
      readonly kind: string;
      readonly id: string;
      readonly path: string;
    }[];
  };
}
const isPackageJson = (value: unknown): value is PackageJson =>
  typeof value === 'object' && value !== null && 'kapsle' in value;

/** Packs the built package and unpacks it into a new system root under `dir`. */
async function unpack(dir: string) {
  const tarballs = path.join(dir, 'tarballs');
  const systemRoot = path.join(dir, 'system', 'node_modules');
  const root = path.join(systemRoot, NAME);
  await mkdir(tarballs);
  await mkdir(root, { recursive: true });
  await run('npm', ['pack', '--pack-destination', tarballs, path.join(REPO, 'packages/unipi')]);
  const [tarball] = await readdir(tarballs);
  if (tarball === undefined) throw new Error('npm pack wrote no tarball');
  await run('tar', ['-xzf', path.join(tarballs, tarball), '-C', root, '--strip-components=1']);
  const json: unknown = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  if (!isPackageJson(json)) throw new Error('not the manifest');
  return { systemRoot, root, json };
}

/** The `path` of the driver `onboard`, as a file of the unpacked package. */
async function onboardFile(root: string, json: PackageJson) {
  const entry = json.kapsle.contributes.find((c) => c.kind === 'driver' && c.id === 'onboard');
  expect(entry, 'the packed manifest contributes the driver `onboard`').toBeDefined();
  const file = path.resolve(root, entry?.path ?? '');
  expect(path.relative(root, file).startsWith('..'), `${file} is in the package`).toBe(false);
  expect((await stat(file)).isFile()).toBe(true);
}

const isLoadedPack = (value: unknown): value is LoadedPack =>
  typeof value === 'object' && value !== null && 'status' in value && 'plugins' in value;

/** Adds the third-party dependencies, and only them, then loads the pack in plain `node`. */
async function load(dir: string) {
  const { systemRoot, json } = await unpack(dir);
  for (const name of Object.keys(json.dependencies ?? {})) {
    if (/^(kapsle$|@kapsle\/)/.test(name)) continue;
    await mkdir(path.dirname(path.join(systemRoot, name)), { recursive: true });
    await symlink(path.join(REPO, 'node_modules', name), path.join(systemRoot, name));
  }
  const builtInRoot = path.join(dir, 'kapsle', 'node_modules');
  await mkdir(path.join(builtInRoot, '@kapsle'), { recursive: true });
  for (const name of HOST) {
    await symlink(path.join(REPO, 'packages', name), path.join(builtInRoot, '@kapsle', name));
  }
  const { stdout } = await run(process.execPath, [LOAD_PACK, builtInRoot, systemRoot, NAME]);
  const loaded: unknown = JSON.parse(stdout);
  if (!isLoadedPack(loaded)) throw new Error(`not a result: ${stdout}`);
  return { loaded, json };
}

e2e(config, (test) => {
  test(
    '[04 §3] the `path` of the driver `onboard` is a file inside the pack',
    TIMEOUT,
    async ({ ctx }) => {
      const { root, json } = await unpack(ctx.dir);
      await onboardFile(root, json);
    },
  );

  test(
    '[04 §9.3] no packed module imports `kapsle` or `@kapsle/*` at runtime',
    TIMEOUT,
    async ({ ctx }) => {
      const { root, json } = await unpack(ctx.dir);
      // So that the code of `onboard` is among what is looked at.
      await onboardFile(root, json);
      const files = (await readdir(root, { recursive: true })).filter((f) => /\.[cm]?js$/.test(f));
      const found: string[] = [];
      for (const file of files) {
        const text = await readFile(path.join(root, file), 'utf8');
        for (const { fileName } of ts.preProcessFile(text, true, true).importedFiles) {
          if (/^(kapsle|@kapsle)($|\/)/.test(fileName)) found.push(`${file} → ${fileName}`);
        }
      }
      expect(found).toEqual([]);
    },
  );

  test(
    '[04 §5.1a] with only its third-party dependencies it is `active` and `onboard` loads',
    TIMEOUT,
    async ({ ctx }) => {
      const { loaded } = await load(ctx.dir);
      expect(loaded).toMatchObject({ status: 'active' });
      expect(loaded.plugins.find((p) => p.kind === 'driver' && p.id === 'onboard')).toEqual({
        kind: 'driver',
        id: 'onboard',
        result: 'ok',
        createsInstances: true,
      });
    },
  );

  test(
    '[04 §5.1a] from that root every contribution of the pack resolves, `onboard` among them',
    TIMEOUT,
    async ({ ctx }) => {
      const { loaded, json } = await load(ctx.dir);
      expect(loaded.plugins).toContainEqual(expect.objectContaining({ id: 'onboard' }));
      expect(loaded.plugins).toHaveLength(json.kapsle.contributes.length);
      expect(loaded.plugins.filter((p) => p.result !== 'ok')).toEqual([]);
    },
  );
});
