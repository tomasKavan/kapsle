import { createHash } from 'node:crypto';
import { access, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { createNpmRunner, NpmError } from '@kapsle/plugin-stage';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { sh } from '../harness/shell.js';

const config = makeConfig({
  id: 'npm-runner',
  title: '`NpmRunner` with the real `npm`',
  description: 'Installs and removals in a generation, from a `.tgz` and from a local registry',
});

/** Every run of `npm` is a real process. */
const TIMEOUT = { timeout: 60_000 };
const DEADLINE_MS = 50_000;

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly scripts?: Readonly<Record<string, string>>;
}

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** Packs a package that is only its manifest into the file `to`. */
async function pack(dir: string, manifest: Manifest, to: string): Promise<void> {
  const work = await mkdtemp(path.join(dir, 'pack-'));
  await mkdir(path.join(work, 'package'));
  await writeFile(path.join(work, 'package', 'package.json'), JSON.stringify(manifest));
  await sh('tar', ['-czf', to, '-C', work, 'package'], work);
}

const integrityOf = (bytes: Buffer): string =>
  `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

/** A registry with one version of each package, stopped when the test ends. */
async function startRegistry(dir: string) {
  const known = new Map<string, { manifest: Manifest; bytes: Buffer; publisher?: string }>();
  const refusing = new Set<string>();
  const refused = new Set<string>();
  let silent = false;
  let asked = 0;
  let open = 0;

  const server = createServer((request, response) => {
    asked += 1;
    if (silent) return;
    const url = decodeURIComponent((request.url ?? '/').slice(1));
    const isTarball = url.startsWith('tarballs/');
    const name = isTarball ? url.slice('tarballs/'.length) : url;
    const found = known.get(name);
    if (found === undefined || (!isTarball && refused.has(name))) {
      response.writeHead(found === undefined ? 404 : 403).end('{"error":"refused"}');
      return;
    }
    const { manifest, bytes, publisher } = found;
    if (isTarball) {
      if (refusing.has(name)) refused.add(name);
      response.end(bytes);
      return;
    }
    const version = {
      ...manifest,
      dist: {
        tarball: `${registry.url}/tarballs/${encodeURIComponent(name)}`,
        integrity: integrityOf(bytes),
      },
      ...(publisher === undefined ? {} : { _npmUser: { name: publisher, email: 'a@acme.test' } }),
    };
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        name,
        'dist-tags': { latest: manifest.version },
        versions: { [manifest.version]: version },
      }),
    );
  });
  server.on('connection', (socket) => {
    open += 1;
    socket.once('close', () => (open -= 1));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  });
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') throw new Error('no TCP address');

  const registry = {
    url: `http://127.0.0.1:${String(address.port)}`,
    async publish(manifest: Manifest, publisher?: string): Promise<void> {
      const file = path.join(await mkdtemp(path.join(dir, 'published-')), 'package.tgz');
      await pack(dir, manifest, file);
      const bytes = await readFile(file);
      known.set(manifest.name, {
        manifest,
        bytes,
        ...(publisher === undefined ? {} : { publisher }),
      });
    },
    /** Once the tarball of `name` was fetched, its metadata is answered with 403. */
    refuseAfterTarball: (name: string): void => {
      refusing.add(name);
    },
    /** From now on requests get no answer. */
    silence: (): void => {
      silent = true;
    },
    get asked(): number {
      return asked;
    },
    get open(): number {
      return open;
    },
  };
  return registry;
}

/** A user root with an empty generation, and a registry. */
async function setUp(dir: string) {
  const registry = await startRegistry(dir);
  const pluginsDir = path.join(dir, 'plugins');
  const first = path.join(pluginsDir, 'gen-0001');
  await mkdir(first, { recursive: true });
  await writeFile(path.join(first, 'package.json'), '{"private":true}');
  let count = 1;
  return {
    registry,
    first,
    opts: { registry: registry.url, deadlineMs: DEADLINE_MS },
    runner: createNpmRunner(),
    /** The next generation: a copy, with an empty cache (04 §9.2, §9.3). */
    copy: async (generation: string): Promise<string> => {
      count += 1;
      const next = path.join(pluginsDir, `gen-000${String(count)}`);
      await cp(generation, next, { recursive: true, verbatimSymlinks: true });
      await rm(path.join(pluginsDir, '.cache'), { recursive: true, force: true });
      return next;
    },
  };
}

/** The version of `name` on disk in the generation; `undefined` when it is not there. */
async function versionOf(generation: string, name: string): Promise<unknown> {
  const file = path.join(generation, 'node_modules', name, 'package.json');
  if (!(await exists(file))) return undefined;
  const json: unknown = JSON.parse(await readFile(file, 'utf8'));
  return typeof json === 'object' && json !== null && 'version' in json ? json.version : json;
}

async function lockOf(generation: string): Promise<unknown> {
  return JSON.parse(await readFile(path.join(generation, 'package-lock.json'), 'utf8'));
}

/** What a call that must fail rejected with. */
async function failure(call: Promise<unknown>): Promise<NpmError> {
  const error: unknown = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof NpmError)) throw new Error(`not an NpmError: ${String(error)}`);
  return error;
}

e2e(config, (test) => {
  /** A generation with `uploaded@1.0.0` from a `.tgz` that is deleted again. */
  async function withUpload(dir: string) {
    const world = await setUp(dir);
    const file = path.join(world.first, 'upload.tgz');
    await pack(dir, { name: 'uploaded', version: '1.0.0' }, file);
    const integrity = integrityOf(await readFile(file));
    expect(await world.runner.install(file, world.first, world.opts)).toEqual({
      name: 'uploaded',
      version: '1.0.0',
      integrity,
    });
    await rm(file);
    const expectUploaded = async (generation: string): Promise<void> => {
      expect(await versionOf(generation, 'uploaded')).toBe('1.0.0');
      expect(await lockOf(generation)).toMatchObject({
        packages: { 'node_modules/uploaded': { version: '1.0.0', integrity } },
      });
    };
    return { ...world, expectUploaded };
  }

  test(
    '[04 §11] a package from a deleted `.tgz` stays through the install of another one',
    TIMEOUT,
    async ({ ctx }) => {
      const { registry, first, opts, runner, copy, expectUploaded } = await withUpload(ctx.dir);
      await registry.publish({ name: 'other', version: '2.0.0' });

      const second = await copy(first);
      const answer = await runner.install('other@2.0.0', second, opts);

      expect(answer).toMatchObject({ name: 'other', version: '2.0.0' });
      expect(await versionOf(second, 'other')).toBe('2.0.0');
      await expectUploaded(second);
    },
  );

  test(
    '[04 §11] a package from a deleted `.tgz` stays through the removal of another one',
    TIMEOUT,
    async ({ ctx }) => {
      const { registry, first, opts, runner, copy, expectUploaded } = await withUpload(ctx.dir);
      await registry.publish({ name: 'other', version: '2.0.0' });
      const second = await copy(first);
      await runner.install('other@2.0.0', second, opts);

      const third = await copy(second);
      await runner.remove('other', third, opts);

      expect(await versionOf(third, 'other')).toBeUndefined();
      await expectUploaded(third);
    },
  );

  test(
    '[04 §9.3] a second `.tgz` with the file name of the first is answered as itself',
    TIMEOUT,
    async ({ ctx }) => {
      const { first, opts, runner, copy, expectUploaded } = await withUpload(ctx.dir);
      const second = await copy(first);
      const file = path.join(second, 'upload.tgz');
      await pack(ctx.dir, { name: 'uploaded-too', version: '3.0.0' }, file);

      expect(await runner.install(file, second, opts)).toEqual({
        name: 'uploaded-too',
        version: '3.0.0',
        integrity: integrityOf(await readFile(file)),
      });
      await expectUploaded(second);
    },
  );

  test(
    '[04 §11] a removal drops the dependencies only that package had, a shared one stays',
    TIMEOUT,
    async ({ ctx }) => {
      const { registry, first, opts, runner, copy } = await setUp(ctx.dir);
      await registry.publish({ name: 'only-a', version: '1.0.0' });
      await registry.publish({ name: 'shared', version: '1.0.0' });
      await registry.publish({
        name: 'a',
        version: '1.0.0',
        dependencies: { 'only-a': '1.0.0', shared: '1.0.0' },
      });
      await registry.publish({ name: 'b', version: '1.0.0', dependencies: { shared: '1.0.0' } });
      await runner.install('a@1.0.0', first, opts);
      await runner.install('b@1.0.0', first, opts);
      expect(await versionOf(first, 'only-a')).toBe('1.0.0');

      const second = await copy(first);
      await runner.remove('a', second, opts);

      const left = ['a', 'only-a', 'b', 'shared'].map((name) => versionOf(second, name));
      expect(await Promise.all(left)).toEqual([undefined, undefined, '1.0.0', '1.0.0']);
    },
  );

  test(
    '[04 §9.3] no install script runs, of a package or of its dependency',
    TIMEOUT,
    async ({ ctx }) => {
      const { registry, first, opts, runner } = await setUp(ctx.dir);
      const ran = path.join(ctx.dir, 'script-ran');
      const script = `touch '${ran}'`;
      await sh('sh', ['-c', script], ctx.dir);
      expect(await exists(ran), 'the script itself works').toBe(true);
      await rm(ran);
      const scripts = Object.fromEntries(
        ['preinstall', 'install', 'postinstall', 'prepare', 'preuninstall', 'postuninstall'].map(
          (name) => [name, script],
        ),
      );
      await registry.publish({ name: 'dependency', version: '1.0.0', scripts });
      const dependencies = { dependency: '1.0.0' };
      await registry.publish({ name: 'scripted', version: '1.0.0', scripts, dependencies });
      const file = path.join(ctx.dir, 'scripted-file.tgz');
      await pack(ctx.dir, { name: 'scripted-file', version: '1.0.0', scripts }, file);

      await runner.install('scripted@1.0.0', first, opts);
      await runner.install(`file:${file}`, first, opts);
      expect(await versionOf(first, 'dependency')).toBe('1.0.0');
      expect(await versionOf(first, 'scripted-file')).toBe('1.0.0');
      await runner.remove('scripted', first, opts);

      expect(await exists(ran)).toBe(false);
    },
  );

  test(
    '[04 §9.3] the publisher is the one the registry names, absent when it names none',
    TIMEOUT,
    async ({ ctx }) => {
      const { registry, first, opts, runner } = await setUp(ctx.dir);
      await registry.publish({ name: '@acme/signed', version: '1.0.0' }, 'acme-bot');
      await registry.publish({ name: 'unsigned', version: '1.0.0' });

      const signed = await runner.install('@acme/signed@1.0.0', first, opts);
      const unsigned = await runner.install('unsigned@1.0.0', first, opts);

      expect(signed).toMatchObject({ name: '@acme/signed', publisher: 'acme-bot' });
      expect(unsigned).toMatchObject({ name: 'unsigned', version: '1.0.0' });
      expect(unsigned).not.toHaveProperty('publisher');
    },
  );

  test(
    '[04 §9.3] a lookup of the publisher that the registry refuses is `npm-failed`',
    TIMEOUT,
    async ({ ctx }) => {
      const { registry, first, opts, runner } = await setUp(ctx.dir);
      await registry.publish({ name: 'known', version: '1.0.0' }, 'acme-bot');
      registry.refuseAfterTarball('known');

      const error = await failure(runner.install('known@1.0.0', first, opts));

      expect(error.kind).toBe('npm-failed');
      expect(error.message).toContain('403');
      expect(await versionOf(first, 'known'), 'the install itself went through').toBe('1.0.0');
    },
  );

  test('[04 §9.3] a stray `.npmrc` of the user changes nothing', TIMEOUT, async ({ ctx }) => {
    const { registry, first, opts } = await setUp(ctx.dir);
    await registry.publish({ name: '@acme/scoped', version: '1.0.0' }, 'acme-bot');
    // The registry of a scope wins over `--registry`, so npm would ask this one.
    const stray = await startRegistry(ctx.dir);
    const npmrc = path.join(ctx.env.KAPSLE_HOME, '.npmrc');
    await writeFile(npmrc, `@acme:registry=${stray.url}/\n`);
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    vi.stubEnv('HOME', ctx.env.KAPSLE_HOME);
    vi.stubEnv('npm_config_userconfig', npmrc);

    const answer = await createNpmRunner().install('@acme/scoped@1.0.0', first, opts);

    expect(answer).toMatchObject({ version: '1.0.0', publisher: 'acme-bot' });
    expect(stray.asked).toBe(0);
  });

  test(
    '[04 §9.3] a registry that does not answer: `timeout` at the deadline, no npm is left',
    TIMEOUT,
    async ({ ctx }) => {
      const { registry, first, runner } = await setUp(ctx.dir);
      registry.silence();

      const opts = { registry: registry.url, deadlineMs: 5000 };
      const error = await failure(runner.install('slow@1.0.0', first, opts));

      expect(error.kind).toBe('timeout');
      expect(registry.asked).toBeGreaterThan(0);
      // The connection of npm closes when its process ends.
      await expect.poll(() => registry.open).toBe(0);
    },
  );
});
