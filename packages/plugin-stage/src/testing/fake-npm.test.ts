import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import { NpmError } from '../npm-error.js';
import { npmRunnerContract } from './contract/npm-runner-contract.js';
import { FakeNpm } from './fake-npm.js';

const OPTS = { registry: 'https://registry.test', deadlineMs: 1000 };
const WM3F = {
  name: '@acme/kapsle-wm3f',
  version: '1.4.2',
  files: { 'package.json': '{"name":"@acme/kapsle-wm3f"}', 'dist/index.js': 'export {};' },
  integrity: 'sha512-wm3f',
  publisher: 'acme-bot',
};
const SOLAR = {
  name: 'solar-profiles',
  version: '2.1.0',
  files: { 'package.json': '{"name":"solar-profiles"}' },
  integrity: 'sha512-solar',
};

let dir: string;
let npm: FakeNpm;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kapsle-fake-npm-'));
  npm = new FakeNpm();
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const installed = (...parts: string[]): string => join(dir, 'node_modules', ...parts);
const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

/** package.json and the lock, as they are on disk. */
const records = (): Promise<string[]> =>
  Promise.all(['package.json', 'package-lock.json'].map((f) => readFile(join(dir, f), 'utf8')));
const lock = async (): Promise<unknown> =>
  JSON.parse(await readFile(join(dir, 'package-lock.json'), 'utf8'));

/** What a call that must fail rejected with. */
async function failure(call: Promise<unknown>): Promise<NpmError> {
  const error: unknown = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof NpmError)) throw new Error(`not an NpmError: ${String(error)}`);
  return error;
}

describe('[04 §11] FakeNpm keeps the contract', () => {
  npmRunnerContract(async () => {
    const root = await mkdtemp(join(tmpdir(), 'kapsle-fake-npm-contract-'));
    onTestFinished(() => rm(root, { recursive: true, force: true }));
    const generation = join(root, 'plugins', 'gen-0001');
    await mkdir(generation, { recursive: true });
    await writeFile(join(generation, 'package.json'), '{"private":true}');
    const fake = new FakeNpm();
    return {
      runner: fake,
      dir: generation,
      opts: OPTS,
      publish: (pkg) => {
        fake.publish(pkg);
      },
      pack: (pkg) => fake.pack(pkg),
    };
  });
});

describe('[04 §11] FakeNpm', () => {
  it('[04 §11] an install of an exact version writes `files` to node_modules/<name>/', async () => {
    npm.publish(WM3F);
    npm.publish(SOLAR);

    await npm.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);
    await npm.install('solar-profiles@2.1.0', dir, OPTS);

    for (const [file, content] of Object.entries(WM3F.files)) {
      expect(await readFile(installed('@acme', 'kapsle-wm3f', file), 'utf8')).toBe(content);
    }
    expect(await readFile(installed('solar-profiles', 'package.json'), 'utf8')).toBe(
      SOLAR.files['package.json'],
    );
  });

  it('[04 §11] an exact version is the one installed when the registry knows several', async () => {
    npm.publish({ ...SOLAR, version: '2.0.0', files: { 'v.txt': 'old' }, integrity: 'sha512-old' });
    npm.publish({ ...SOLAR, files: { 'v.txt': 'new' } });

    const answer = await npm.install('solar-profiles@2.0.0', dir, OPTS);

    expect(answer).toMatchObject({ version: '2.0.0', integrity: 'sha512-old' });
    expect(await readFile(installed('solar-profiles', 'v.txt'), 'utf8')).toBe('old');
  });

  it('[04 §11] an install resolves `latest`', async () => {
    npm.publish(SOLAR);

    const answer = await npm.install('solar-profiles@latest', dir, OPTS);

    expect(answer).toMatchObject({ name: 'solar-profiles', version: '2.1.0' });
    expect(await exists(installed('solar-profiles', 'package.json'))).toBe(true);
  });

  it('[04 §11] `latest` is the last one published, also when it is not the highest', async () => {
    npm.publish({ ...SOLAR, version: '3.0.0' });
    npm.publish(SOLAR);

    expect(await npm.install('solar-profiles@latest', dir, OPTS)).toMatchObject({
      version: '2.1.0',
    });
  });

  it('[04 §11] the lock has the `integrity` given to `publish`', async () => {
    npm.publish(WM3F);

    await npm.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);

    expect(await lock()).toMatchObject({
      packages: { 'node_modules/@acme/kapsle-wm3f': { integrity: 'sha512-wm3f' } },
    });
  });

  it('[04 §11] dependencies come from the `package.json` in `files`; without one, none', async () => {
    npm.publish({ name: 'crc', version: '4.3.2', files: {} });
    const files = { 'package.json': '{"dependencies":{"crc":"^4"}}' };
    npm.publish({ name: '@acme/x', version: '1.4.2', files });

    await npm.install('@acme/x@^1.0.0', dir, OPTS);

    expect(await exists(installed('@acme/x', 'package.json'))).toBe(true);
    expect(await exists(installed('crc'))).toBe(true);
    expect(await lock()).toMatchObject({
      packages: {
        '': { dependencies: { '@acme/x': '^1.4.2' } },
        'node_modules/@acme/x': { version: '1.4.2', dependencies: { crc: '^4' } },
        'node_modules/crc': { version: '4.3.2' },
      },
    });
    expect(await lock()).not.toHaveProperty(['packages', 'node_modules/crc', 'dependencies']);
  });

  it('[04 §11] a dependency no version of which fits every range is `npm-failed`', async () => {
    const needs = (crc: string) => ({ 'package.json': JSON.stringify({ dependencies: { crc } }) });
    npm.publish({ name: 'crc', version: '3.0.0', files: {} });
    npm.publish({ name: 'crc', version: '4.0.0', files: {} });
    npm.publish({ name: 'x', version: '1.0.0', files: needs('^4.0.0') });
    npm.publish({ name: 'y', version: '1.0.0', files: needs('^3.0.0') });
    await npm.install('x@1.0.0', dir, OPTS);
    const before = await records();

    expect((await failure(npm.install('y@1.0.0', dir, OPTS))).kind).toBe('npm-failed');

    expect(await records()).toEqual(before);
    expect(await exists(installed('y'))).toBe(false);
  });

  it('[04 §11] a file without the bytes of `pack` is `npm-failed`', async () => {
    const file = join(dir, 'upload.tgz');
    await writeFile(file, 'not a package');

    for (const spec of [file, `file:${file}`]) {
      expect((await failure(npm.install(spec, dir, OPTS))).kind).toBe('npm-failed');
    }
    expect(await exists(join(dir, 'node_modules'))).toBe(false);
  });

  it('[04 §11] a tarball is what its bytes hold: of another fake, of the same path', async () => {
    const file = join(dir, 'upload.tgz');
    const packer = new FakeNpm();
    await writeFile(file, packer.pack({ name: 'one', version: '1.0.0', files: { 'a.js': 'a' } }));
    expect(await npm.install(file, dir, OPTS)).toMatchObject({ name: 'one', version: '1.0.0' });

    await writeFile(file, packer.pack({ name: 'two', version: '2.0.0', files: { 'b.js': 'b' } }));
    expect(await npm.install(file, dir, OPTS)).toMatchObject({ name: 'two', version: '2.0.0' });

    expect(await readFile(installed('one', 'a.js'), 'utf8')).toBe('a');
    expect(await readFile(installed('two', 'b.js'), 'utf8')).toBe('b');
  });

  it('[04 §11] an install answers name, version, `integrity` and `publisher`', async () => {
    npm.publish(WM3F);

    expect(await npm.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS)).toEqual({
      name: '@acme/kapsle-wm3f',
      version: '1.4.2',
      integrity: 'sha512-wm3f',
      publisher: 'acme-bot',
    });
  });

  it('[04 §11] `publisher` is absent when the package was published without one', async () => {
    npm.publish(SOLAR);

    expect(await npm.install('solar-profiles@2.1.0', dir, OPTS)).not.toHaveProperty('publisher');
  });

  it.each([
    ['an unknown name', 'nobody-knows@1.0.0'],
    ['an unknown version', 'solar-profiles@9.9.9'],
    ['a name without a version', 'solar-profiles'],
    ['a tag other than `latest`', 'solar-profiles@next'],
    ['a `.tgz` that is not there', '/nowhere/solar-profiles.tgz'],
    ['a `file:` that is not there', 'file:/nowhere/solar-profiles.tgz'],
  ])('[04 §11] an install of %s is `npm-failed` and writes nothing', async (_what, spec) => {
    npm.publish(SOLAR);

    expect((await failure(npm.install(spec, dir, OPTS))).kind).toBe('npm-failed');
    expect(await exists(installed('solar-profiles'))).toBe(false);
  });

  it('[04 §11] a removal deletes node_modules/<name>/ and leaves the others', async () => {
    npm.publish(WM3F);
    npm.publish(SOLAR);
    await npm.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS);
    await npm.install('solar-profiles@2.1.0', dir, OPTS);

    await npm.remove('@acme/kapsle-wm3f', dir, OPTS);

    expect(await exists(installed('@acme', 'kapsle-wm3f'))).toBe(false);
    expect(await exists(installed('solar-profiles', 'package.json'))).toBe(true);
  });

  it('[04 §11] `fail` fails one call by default, and it changes nothing on disk', async () => {
    npm.publish(SOLAR);
    npm.fail('npm-failed');

    expect((await failure(npm.install('solar-profiles@2.1.0', dir, OPTS))).kind).toBe('npm-failed');
    expect(await exists(installed('solar-profiles'))).toBe(false);

    await npm.install('solar-profiles@2.1.0', dir, OPTS);
    expect(await exists(installed('solar-profiles', 'package.json'))).toBe(true);
  });

  it('[04 §11] `fail(kind, times)` fails the next installs and removals, then they work', async () => {
    npm.publish(SOLAR);
    await npm.install('solar-profiles@2.1.0', dir, OPTS);
    npm.fail('timeout', 2);

    expect((await failure(npm.remove('solar-profiles', dir, OPTS))).kind).toBe('timeout');
    expect(await exists(installed('solar-profiles', 'package.json'))).toBe(true);
    expect((await failure(npm.install('solar-profiles@2.1.0', dir, OPTS))).kind).toBe('timeout');

    await npm.remove('solar-profiles', dir, OPTS);
    expect(await exists(installed('solar-profiles'))).toBe(false);
  });

  it('[04 §11] a call that `fail` fails leaves package.json and the lock unchanged', async () => {
    npm.publish(WM3F);
    npm.publish(SOLAR);
    await npm.install('solar-profiles@2.1.0', dir, OPTS);
    const before = await records();
    npm.fail('npm-failed', 2);

    await failure(npm.install('@acme/kapsle-wm3f@1.4.2', dir, OPTS));
    await failure(npm.remove('solar-profiles', dir, OPTS));

    expect(await records()).toEqual(before);
  });

  it('[04 §11] `runs` lists every run in order, failed ones too', async () => {
    const other = { registry: 'https://other.test', deadlineMs: 1000 };
    npm.publish(SOLAR);
    expect(npm.runs).toEqual([]);

    await failure(npm.install('nobody-knows@1.0.0', dir, OPTS));
    await npm.install('solar-profiles@latest', dir, other);
    npm.fail('timeout');
    await failure(npm.remove('solar-profiles', dir, OPTS));
    await npm.remove('solar-profiles', dir, OPTS);

    const { registry } = OPTS;
    expect(npm.runs).toEqual([
      { op: 'install', spec: 'nobody-knows@1.0.0', dir, registry },
      { op: 'install', spec: 'solar-profiles@latest', dir, registry: other.registry },
      { op: 'remove', spec: 'solar-profiles', dir, registry },
      { op: 'remove', spec: 'solar-profiles', dir, registry },
    ]);
  });
});
