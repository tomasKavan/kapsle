/**
 * The npm tarball of `kapsle`: what `npm run pack:kapsle` writes, and a user's install of it
 * (basics/01 §3.1, basics/03 §1.2.9). `@kapsle/client` is not on npm yet, so the install is given
 * its tarball too.
 */
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, inject, onTestFinished, test, vi } from 'vitest';

import { BOOTSTRAP_PORT, takeBootstrapPort } from '../harness/bootstrap-port.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const VITEST = path.join(REPO, 'node_modules/vitest/vitest.mjs');
const TSC = path.join(REPO, 'node_modules/typescript/bin/tsc');

/** The built-ins of basics/01 §1.1, without `main`, which is `kapsle` itself. */
const BUILT_INS = [
  'api-bootstrap',
  'api-ws',
  'driver-auth',
  'driver-dali',
  'driver-kit',
  'driver-kv-store',
  'driver-main',
  'driver-modbus-io',
  'driver-onewire',
  'driver-system',
  'hw-definitions',
  'line-kit',
  'modbus-kit',
  'module-sdk',
  'plugin-stage',
  'ui',
  'ws-kit',
] as const;
const BUILT_IN_NAMES = BUILT_INS.map((name) => `@kapsle/${name}`);

// Builds, installs and process starts take real time.
const BUILD = 600_000;
const INSTALL = 300_000;
const START = { timeout: 30_000, interval: 100 };

const NPM_TARGET = inject('packagesTarget').startsWith('npm-');

const run = promisify(execFile);

/** The environment without what the outer `npm run` adds, which would steer a nested npm. */
function cleanEnv(): Record<string, string> {
  return Object.fromEntries(
    // eslint-disable-next-line no-restricted-syntax -- the environment of a child process
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined || /^(npm_|INIT_CWD$|VITEST)/.test(name) ? [] : [[name, value]],
    ),
  );
}

/** Runs a command; a failure carries its whole output. */
async function sh(
  command: string,
  args: readonly string[],
  cwd: string,
  env: Record<string, string> = cleanEnv(),
): Promise<string> {
  try {
    return (await run(command, args, { cwd, env, maxBuffer: 64 * 1024 * 1024 })).stdout;
  } catch (error) {
    const { stdout, stderr } = isObject(error) ? error : { stdout: '', stderr: '' };
    throw new Error(`${command} ${args.join(' ')} failed\n${String(stdout)}\n${String(stderr)}`, {
      cause: error,
    });
  }
}

const isObject = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

async function readJson(file: string): Promise<Readonly<Record<string, unknown>>> {
  const json: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isObject(json)) throw new Error(`${file} holds no object`);
  return json;
}

const keys = (x: unknown): string[] => (isObject(x) ? Object.keys(x) : []);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** Every file below `dir`, relative to it, with `/`. */
async function filesBelow(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .map((file) => file.split(path.sep).join('/'));
}

/** The files that are ours: `kapsle` and the `@kapsle/*` inside it, no third-party package. */
function ownFiles(files: readonly string[]): string[] {
  return files.filter(
    (file) => !file.replace(/^node_modules\/@kapsle\//, '').includes('node_modules/'),
  );
}

/** The files of a plugin author, who has only the installed `kapsle` (04 §5.1a). */
const AUTHOR_FILES: Readonly<Record<string, string>> = {
  'driver.ts': `
import type { DriverPlugin, ModuleInstance } from 'kapsle';

interface Config { scanMs: number }
declare const instance: ModuleInstance<Config>;

const example: DriverPlugin<Config> = ({ Values, driverKit }) => ({
  meta: { label: { en: 'Example' } },
  config: Values.struct({ scanMs: Values.uint32({ min: 10, default: 100 }) }),
  isConfigEqual: (a, b) => a.scanMs === b.scanMs,
  createInstance: (ctx) => {
    driverKit.create(ctx).attach();
    return instance;
  },
});
export default example;
`,
  'api.ts': `
import type { ApiPlugin, ModuleInstance } from 'kapsle';

interface Config { port: number }
declare const instance: ModuleInstance<Config>;

const example: ApiPlugin<Config> = ({ Values, ws }) => ({
  meta: { label: { en: 'Example' } },
  config: Values.struct({ port: Values.uint16() }),
  isConfigEqual: (a, b) => a.port === b.port,
  createInstance: () => {
    ws.refusal(4401, 'no auth');
    return instance;
  },
});
export default example;
`,
  'wrong-driver.ts': `
import type { DriverPlugin, ModuleInstance } from 'kapsle';

interface Config { scanMs: number }
declare const instance: ModuleInstance<Config>;

export const example: DriverPlugin<Config> = ({ Values }) => ({
  meta: { label: { en: 'Example' } },
  config: Values.struct({ scanMs: Values.uint32() }),
  createInstance: () => instance,
});
`,
  'wrong-api.ts': `
import type { ApiPlugin } from 'kapsle';

export const example = (kit: Parameters<ApiPlugin<unknown>>[0]): unknown => kit.driverKit;
`,
  'kits.mjs': `
import { createKit, hostKits, isModuleDescriptor } from 'kapsle';
import api from './api.ts';
import driver from './driver.ts';

const ofDriver = createKit('driver', { hostKits });
const ofApi = createKit('api', { hostKits });
console.log(JSON.stringify({
  driver: Object.keys(ofDriver).sort(),
  api: Object.keys(ofApi).sort(),
  descriptors: [isModuleDescriptor(await driver(ofDriver)), isModuleDescriptor(await api(ofApi))],
}));
`,
};

/** A temp directory with a short path: a socket path is limited (basics/01 §3.2). */
const tempDir = (): Promise<string> =>
  mkdtemp(path.join(process.platform === 'darwin' ? '/tmp' : tmpdir(), 'kp-'));

describe('the tarball', () => {
  let work = '';
  /** The tarball of `kapsle` and the one of `@kapsle/client`. */
  let tarball = '';
  let clientTarball = '';
  /** The content of the tarball of `kapsle`. */
  let root = '';

  beforeAll(async () => {
    work = await tempDir();
    const { version } = await readJson(path.join(REPO, 'packages/main/package.json'));
    tarball = path.join(REPO, 'dist', `kapsle-${String(version)}.tgz`);
    // a tarball of an earlier run must not pass for this one
    await rm(tarball, { force: true });
    await sh('npm', ['run', 'pack:kapsle'], REPO);

    const packed: unknown = JSON.parse(
      await sh(
        'npm',
        ['pack', '--workspace', '@kapsle/client', '--pack-destination', work, '--json'],
        REPO,
      ),
    );
    const [first] = list(packed);
    if (!isObject(first)) throw new Error('npm pack named no file');
    clientTarball = path.join(work, String(first['filename']));

    await mkdir(path.join(work, 'x'));
    await sh('tar', ['-xzf', tarball, '-C', path.join(work, 'x')], work);
    root = path.join(work, 'x', 'package');
  }, BUILD);

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  const manifest = (): Promise<Readonly<Record<string, unknown>>> =>
    readJson(path.join(root, 'package.json'));
  const builtIn = (name: string): string => path.join(root, 'node_modules/@kapsle', name);

  test('[basics/01 §3.1] one command builds the tarball of the package `kapsle`', async () => {
    const json = await manifest();
    const source = await readJson(path.join(REPO, 'packages/main/package.json'));

    expect(json['name']).toBe('kapsle');
    expect(json['version']).toBe(source['version']);
    expect(json['private']).not.toBe(true);
  });

  test('[basics/01 §3.1] the one bin is `kapsle`, an executable node script', async () => {
    const { bin } = await manifest();
    // npm takes a string as the bin with the name of the package
    const bins = typeof bin === 'string' ? { kapsle: bin } : bin;

    expect(keys(bins)).toEqual(['kapsle']);
    const file = path.join(root, String(isObject(bins) ? bins['kapsle'] : ''));
    expect((await readFile(file, 'utf8')).split('\n')[0]).toBe('#!/usr/bin/env node');
    expect((await stat(file)).mode & 0o111).not.toBe(0);
  });

  test('[basics/01 §3.1] `engines` says Node 24 or newer', async () => {
    const { engines } = await manifest();

    expect(isObject(engines) ? engines['node'] : undefined).toMatch(/^>=\s*24(\.0){0,2}$/);
  });

  test('[basics/01 §3.1] the license text is in the tarball', async () => {
    const text = await readFile(path.join(root, 'LICENSE.md'), 'utf8');

    expect(text.trim()).not.toBe('');
    expect(text).toBe(await readFile(path.join(REPO, 'LICENSE.md'), 'utf8'));
  });

  test('[basics/01 §1.1] every built-in is a bundle dependency and inside the tarball', async () => {
    const json = await manifest();
    const bundled = list(json['bundleDependencies'] ?? json['bundledDependencies']);

    expect(bundled).toEqual(expect.arrayContaining(BUILT_IN_NAMES));
    // npm bundles only what is also a dependency
    expect(keys(json['dependencies'])).toEqual(expect.arrayContaining(BUILT_IN_NAMES));
    const missing = BUILT_INS.filter((name) => !existsSync(path.join(builtIn(name), 'dist')));
    expect(missing).toEqual([]);
  });

  test.each(BUILT_INS)(
    '[basics/01 §3.1] the built-in %s keeps its `package.json` and `kapsle` manifest',
    async (name) => {
      const json = await readJson(path.join(builtIn(name), 'package.json'));
      const source = await readJson(path.join(REPO, 'packages', name, 'package.json'));

      expect(json['name']).toBe(`@kapsle/${name}`);
      expect(json['kapsle']).toEqual(source['kapsle']);
    },
  );

  test('[04 §3] every `path` of a bundled manifest is a file in the tarball', async () => {
    const paths: string[] = [];
    for (const name of BUILT_INS) {
      const { kapsle } = await readJson(path.join(builtIn(name), 'package.json'));
      if (!isObject(kapsle)) continue;
      for (const entry of [...list(kapsle['defines']), ...list(kapsle['contributes'])]) {
        if (isObject(entry)) paths.push(path.join(builtIn(name), String(entry['path'])));
      }
    }

    expect(paths).not.toEqual([]);
    expect(paths.filter((file) => !existsSync(file))).toEqual([]);
  });

  test('[basics/01 §1.1] no other workspace package is bundled', async () => {
    // wherever in the tarball it lies
    const inside = (await filesBelow(root)).flatMap((file) =>
      [...file.matchAll(/node_modules\/(@kapsle\/[^/]+)\//g)].map((match) => match[1]),
    );

    expect([...new Set(inside)].sort()).toEqual([...BUILT_IN_NAMES].sort());
  });

  test('[basics/01 §3.1] `@kapsle/client` is a normal dependency, the only `@kapsle/*` to fetch', async () => {
    const json = await manifest();
    expect(keys(json['dependencies'])).toContain('@kapsle/client');
    expect(list(json['bundleDependencies'] ?? json['bundledDependencies'])).not.toContain(
      '@kapsle/client',
    );

    const fetched = new Set<string>();
    for (const dir of [root, ...BUILT_INS.map(builtIn)]) {
      const pkg = await readJson(path.join(dir, 'package.json'));
      for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
        for (const name of keys(pkg[field])) {
          if (name.startsWith('@kapsle/') && !BUILT_IN_NAMES.includes(name)) fetched.add(name);
        }
      }
    }
    expect([...fetched]).toEqual(['@kapsle/client']);
  });

  test('[basics/03 §1.1.6] no test file and no `testing` subpath is in the tarball', async () => {
    const files = ownFiles(await filesBelow(root));

    expect(files).not.toEqual([]);
    expect(files.filter((file) => /\.test(-d)?\.|(^|\/)dist\/testing(\/|\.)/.test(file))).toEqual(
      [],
    );
  });

  describe.skipIf(!NPM_TARGET)('installed with npm', () => {
    /**
     * Starts `kapsle run` by `command`, in user mode with its own directories, waits for the answer
     * to `GET /` and stops it.
     */
    async function startAndAsk(
      command: string,
      args: readonly string[],
      cwd: string,
      binDirs: readonly string[],
    ): Promise<void> {
      const home = await tempDir();
      const runtime = await tempDir();
      onTestFinished(async () => {
        await rm(home, { recursive: true, force: true });
        await rm(runtime, { recursive: true, force: true });
      });
      await mkdir(path.join(home, 'config'));
      await mkdir(path.join(home, 'state'));
      await takeBootstrapPort();
      const url = `http://127.0.0.1:${String(BOOTSTRAP_PORT)}/`;
      // whoever answers afterwards is the daemon of this test
      await expect(fetch(url)).rejects.toThrow();

      const child = spawn(command, args, {
        cwd,
        // its own process group: `npx` puts processes between us and the daemon
        detached: true,
        env: {
          PATH: [...binDirs, path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
          HOME: home,
          KAPSLE_HOME: home,
          KAPSLE_RUNTIME_DIR: runtime,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      const collect = (chunk: unknown): void => {
        output += String(chunk);
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      let exited = false;
      const closed = new Promise<void>((resolve) => {
        child.on('error', (error) => {
          output += error.message;
          exited = true;
          resolve();
        });
        child.on('close', () => {
          exited = true;
          resolve();
        });
      });
      onTestFinished(async () => {
        if (!exited && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
        await closed;
      });

      await vi.waitFor(async () => {
        expect(exited, output).toBe(false);
        expect((await fetch(url)).status, output).toBe(200);
      }, START);
    }

    /** Whether `name` is found from `dir` as Node looks for it, up to `top`. */
    function installed(name: string, dir: string, top: string): boolean {
      for (let at = dir; at.startsWith(top); at = path.dirname(at)) {
        if (existsSync(path.join(at, 'node_modules', name, 'package.json'))) return true;
      }
      return false;
    }

    test(
      '[basics/03 §1.2.9] a local install, then `npx kapsle run`: the daemon answers `GET /`',
      { timeout: INSTALL },
      async () => {
        const deployment = path.join(work, 'deployment');
        await mkdir(deployment);
        await writeFile(path.join(deployment, 'package.json'), '{ "private": true }\n');
        await sh('npm', ['install', tarball, clientTarball], deployment);

        const modules = path.join(deployment, 'node_modules/kapsle/node_modules/@kapsle');
        const missing: string[] = [];
        for (const name of BUILT_INS) {
          const dir = path.join(modules, name);
          const { dependencies } = await readJson(path.join(dir, 'package.json'));
          for (const needed of keys(dependencies)) {
            if (!installed(needed, dir, deployment)) missing.push(`${name}: ${needed}`);
          }
        }
        expect(missing).toEqual([]);

        await startAndAsk('npx', ['--no-install', 'kapsle', 'run'], deployment, []);
      },
    );

    test(
      '[basics/01 §3.1] a global install, then `kapsle run`: the daemon answers `GET /`',
      { timeout: INSTALL },
      async () => {
        const prefix = path.join(work, 'global');
        await sh('npm', ['install', '--global', '--prefix', prefix, tarball, clientTarball], work);

        await startAndAsk('kapsle', ['run'], work, [path.join(prefix, 'bin')]);
      },
    );

    describe('for a plugin author', () => {
      let author = '';

      beforeAll(async () => {
        author = path.join(work, 'author');
        await mkdir(author);
        const json = '{ "private": true, "type": "module" }\n';
        await writeFile(path.join(author, 'package.json'), json);
        await sh('npm', ['install', tarball, clientTarball], author);
        for (const [name, text] of Object.entries(AUTHOR_FILES)) {
          await writeFile(path.join(author, name), text);
        }
      }, INSTALL);

      /**
       * Type-checks one file and the declarations of `kapsle` with it: no `skipLibCheck`. They need
       * `exactOptionalPropertyTypes`, which `tsc --init` writes.
       */
      const typeCheck = (file: string): Promise<string> =>
        sh(
          process.execPath,
          [
            TSC,
            ...['--noEmit', '--strict', '--exactOptionalPropertyTypes', '--pretty', 'false'],
            ...['--target', 'ES2023', '--module', 'NodeNext'],
            ...['--types', 'node', '--typeRoots', path.join(REPO, 'node_modules/@types')],
            file,
          ],
          author,
        );

      test.each(['driver.ts', 'api.ts'])(
        "[basics/01 §3.1] a plugin with `import type … from 'kapsle'` compiles: %s",
        { timeout: INSTALL },
        async (file) => {
          await expect(typeCheck(file)).resolves.toBe('');
        },
      );

      // each message names the mistake: a type that is not found fails too, with another one
      test.each([
        ['wrong-driver.ts', /wrong-driver\.ts\(.*error TS[\s\S]*'isConfigEqual' is missing/],
        ['wrong-api.ts', /wrong-api\.ts\(.*error TS2339: Property 'driverKit' does not exist/],
      ])(
        '[basics/01 §3.1] a wrong plugin does not compile: %s',
        { timeout: INSTALL },
        async (file, message) => {
          await expect(typeCheck(file)).rejects.toThrow(message);
        },
      );

      test('[04 §5.1a] `hostKits` and `createKit` of the installed `kapsle` build the kits', async () => {
        const kits: unknown = JSON.parse(await sh(process.execPath, ['kits.mjs'], author));

        expect(kits).toEqual({
          driver: ['Values', 'driverKit', 'line', 'modbus', 'plugins'],
          api: ['Values', 'plugins', 'ws'],
          descriptors: [true, true],
        });
      });
    });
  });
});

describe('the test commands', () => {
  /** The `--project` of an npm script of the root. */
  async function projectOf(script: string): Promise<string> {
    const { scripts } = await readJson(path.join(REPO, 'package.json'));
    const command = isObject(scripts) ? String(scripts[script]) : '';
    const filter = /--project[ =]'?([^' ]+)'?/.exec(command)?.[1];
    if (filter === undefined) throw new Error(`\`${script}\` names no project: ${command}`);
    return filter;
  }

  /** What vitest would run, without running it. */
  const vitestList = (args: readonly string[], target?: string): Promise<string> =>
    sh(process.execPath, [VITEST, 'list', ...args], REPO, {
      ...cleanEnv(),
      ...(target === undefined ? {} : { KAPSLE_PACKAGES_TARGET: target }),
    });

  const SELF = 'tests/e2e/packages/pkg01-npm-tarball.test.ts';

  test(
    '[basics/03 §1.2.9] `npm run test:packages` runs the project `e2e-packages`',
    { timeout: INSTALL },
    async () => {
      const project = await projectOf('test:packages');

      expect(project).toBe('e2e-packages');
      expect(await vitestList(['--filesOnly', '--project', project])).toContain(SELF);
    },
  );

  test.each(['test', 'coverage', 'test:simulate'])(
    '[basics/03 §1.2.9] `npm run %s` leaves the package tests out',
    { timeout: INSTALL },
    async (script) => {
      const files = await vitestList(['--filesOnly', '--project', await projectOf(script)]);

      expect(files).toContain('.test.ts');
      expect(files).not.toContain('tests/e2e/packages/');
    },
  );

  test.each([
    ['debian-12', false],
    ['debian-13', false],
    ['npm-linux', true],
    ['npm-macos', true],
  ])(
    '[basics/07 §1] on the target %s the npm install cases run: %s',
    { timeout: INSTALL },
    async (target, installs) => {
      const tests = await vitestList(['--project', 'e2e-packages'], target);

      expect(tests).toContain('builds the tarball');
      expect(tests.includes('a local install')).toBe(installs);
      expect(tests.includes('a global install')).toBe(installs);
    },
  );
});
