/**
 * The release files: what `npm run pack:release` leaves in `dist/` (basics/08 §3). The content of
 * `kapsle` and of the Debian packages is in `pkg01`–`pkg03`.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';

import { DIST, filesBelow, isObject, readJson, REPO } from '../harness/debian.js';
import { sh } from '../harness/shell.js';

// Builds the workspace and both Debian packages.
const BUILD = 600_000;

/** The published packages (basics/01 §1.1): name on npm, directory, start of the file name. */
const PUBLISHED = [
  { name: 'kapsle', dir: 'main', file: 'kapsle' },
  { name: '@kapsle/unipi', dir: 'unipi', file: 'kapsle-unipi' },
  { name: '@kapsle/client', dir: 'client', file: 'kapsle-client' },
  { name: '@kapsle/ui-sdk', dir: 'ui-sdk', file: 'kapsle-ui-sdk' },
] as const;
/** Those whose tarball no other file looks into. */
const LIBRARIES = PUBLISHED.filter(({ dir }) => dir === 'client' || dir === 'ui-sdk');

const REPOSITORY = 'git+https://github.com/tomasKavan/kapsle.git';

const OLDER = ['kapsle-0.0.0-older.1.tgz', 'kapsle_0.0.0~older.1_all.deb'];

describe.skipIf(inject('packagesTarget') !== 'npm-linux')('the release files', () => {
  let work = '';
  let version = '';

  beforeAll(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'kp-'));
    version = String((await readJson(path.join(REPO, 'packages/main/package.json')))['version']);
    // only the files of an older version may be there before
    await rm(DIST, { recursive: true, force: true });
    await mkdir(DIST);
    for (const name of OLDER) await writeFile(path.join(DIST, name), 'older\n');

    await sh('npm', ['run', 'pack:release'], REPO);

    for (const { file } of PUBLISHED) {
      await mkdir(path.join(work, file));
      const tarball = path.join(DIST, `${file}-${version}.tgz`);
      await sh('tar', ['-xzf', tarball, '-C', path.join(work, file)], work);
    }
  }, BUILD);

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  /** The six files `SHA256SUMS` is about. */
  const packages = (): string[] => {
    const debianVersion = version.replace('-', '~');
    return [
      ...PUBLISHED.map(({ file }) => `${file}-${version}.tgz`),
      `kapsle_${debianVersion}_all.deb`,
      `kapsle-unipi_${debianVersion}_all.deb`,
    ].sort();
  };

  /** The names in `SHA256SUMS`. */
  async function listed(): Promise<string[]> {
    const text = await readFile(path.join(DIST, 'SHA256SUMS'), 'utf8');
    expect(text.endsWith('\n')).toBe(true);
    return text
      .trimEnd()
      .split('\n')
      .map((line) => /^[0-9a-f]{64} [ *](.+)$/.exec(line)?.[1] ?? `malformed: ${line}`);
  }

  const unpacked = (file: string): string => path.join(work, file, 'package');
  const manifest = (file: string): Promise<Readonly<Record<string, unknown>>> =>
    readJson(path.join(unpacked(file), 'package.json'));

  test('[basics/08 §3] one command leaves exactly the seven files in `dist/`', async () => {
    expect((await readdir(DIST)).sort()).toEqual([...packages(), 'SHA256SUMS'].sort());
  });

  test('[basics/08 §3] `SHA256SUMS` lists the six others by plain name, and `sha256sum` agrees', async () => {
    expect((await listed()).sort()).toEqual(packages());
    await expect(
      sh('sha256sum', ['--check', '--strict', 'SHA256SUMS'], DIST),
    ).resolves.toBeDefined();
  });

  test('[basics/08 §3] files of an older version are neither listed nor left in `dist/`', async () => {
    const found = [...(await readdir(DIST)), ...(await listed())];

    expect(found.filter((name) => OLDER.includes(name))).toEqual([]);
  });

  test('[basics/08 §3] each tarball is its package, in the version of the checkout', async () => {
    for (const { name, dir, file } of PUBLISHED) {
      const source = await readJson(path.join(REPO, 'packages', dir, 'package.json'));
      const { name: packed, version: packedVersion } = await manifest(file);

      expect({ packed, packedVersion }).toEqual({
        packed: name,
        packedVersion: source['version'],
      });
    }
  });

  test.each(LIBRARIES)(
    '[basics/08 §3] the tarball of $name holds the text of the license',
    async ({ file }) => {
      const text = await readFile(path.join(unpacked(file), 'LICENSE.md'), 'utf8');

      expect(text).toBe(await readFile(path.join(REPO, 'LICENSE.md'), 'utf8'));
    },
  );

  test.each(PUBLISHED)(
    '[basics/08 §3] $name names its license and this repository, and is not private',
    async ({ file }) => {
      const { license, repository, private: isPrivate } = await manifest(file);

      expect(license).toBe('Apache-2.0');
      expect(isObject(repository) ? repository['url'] : repository).toBe(REPOSITORY);
      expect(isPrivate).not.toBe(true);
    },
  );

  test.each(LIBRARIES)(
    '[basics/03 §1.1.6] no test file and no `testing` subpath is in the tarball of $name',
    async ({ file }) => {
      const files = await filesBelow(unpacked(file));
      const { exports } = await manifest(file);

      expect(files).toContain('dist/index.js');
      expect(files.filter((name) => /\.test(-d)?\.|(^|\/)dist\/testing(\/|\.)/.test(name))).toEqual(
        [],
      );
      const subpaths = Object.keys(isObject(exports) ? exports : {});
      expect(subpaths).toContain('.');
      expect(subpaths.filter((subpath) => subpath.startsWith('./testing'))).toEqual([]);
    },
  );
});
