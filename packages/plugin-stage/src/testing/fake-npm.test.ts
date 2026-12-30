import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { NpmError } from '../npm-error.js';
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

/** What a call that must fail rejected with. */
async function failure(call: Promise<unknown>): Promise<NpmError> {
  const error: unknown = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof NpmError)) throw new Error(`not an NpmError: ${String(error)}`);
  return error;
}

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
    ['a range', 'solar-profiles@^2.0.0'],
    ['a `.tgz`', '/tmp/solar-profiles.tgz'],
    ['a `file:` source', 'file:/opt/pkgs/solar-profiles.tgz'],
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
