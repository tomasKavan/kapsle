/**
 * The archive of a rig run: what the host unpacks and starts with `node` alone (test-rig/03 §3).
 *
 * It is packed from a copy of the checkout, which has a rig test of its own, the files that must
 * stay out of it, and no build. CI has no arm64: the container gets the native parts of its own CPU
 * beside those of the archive, whose first start is on the host.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, test } from 'vitest';

import {
  buildImage,
  Container,
  differences,
  filesBelow,
  isObject,
  readJson,
  REPO,
  WITH_NODESOURCE,
} from '../harness/debian.js';
import { sh, tryRun } from '../harness/shell.js';

// npm fetches the packages for arm64, and images are built.
const BUILD = 600_000;
const RUN = { timeout: 120_000 };

const SHA = '0123456789abcdef0123456789abcdef01234567';
/** As actions/checkout leaves one in `.git/config`. Joined: this file, in the copy too, must not hold it. */
const TOKEN = ['token', 'of', 'pkg08'].join('-');
const SECRET_FILES: Readonly<Record<string, string>> = {
  '.git/config': `[http "https://github.com/"]\n\textraheader = AUTHORIZATION: basic ${TOKEN}\n`,
  '.npmrc': `//registry.example.invalid/:_authToken=${TOKEN}\n`,
  '.env': `TOKEN=${TOKEN}\n`,
  'tests/e2e/.env': `TOKEN=${TOKEN}\n`,
  'packages/rig/.env': `TOKEN=${TOKEN}\n`,
};

const RIG = 'tests/e2e/rig';
const RIG_TEST = `${RIG}/rig99-archive.test.ts`;
const RIG_FILES: Readonly<Record<string, string>> = {
  // it imports what every rig test does (basics/03 §2.2)
  [RIG_TEST]: `
import { e2e, makeConfig } from '../harness/define.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({ id: 'rig99-archive', title: 'Archive', description: 'For pkg08' });

e2e(config, (test) => {
  test('the rig answers', async () => {
    await platform.getRig();
  });
});
`,
  // without a rig01 every suite is refused
  [`${RIG}/rig01-archive.test.ts`]: `
import { test } from 'vitest';

test('nothing', () => {});
`,
  [`${RIG}/baseline.json`]: '{ "idleCpuPct": { "value": 6.0, "worse": 1.25 } }\n',
  [`${RIG}/data/deeper.txt`]: 'not a test\n',
};

/** The archive does not look into them, so their content is free. */
const PACKAGES: Readonly<Record<string, string>> = {
  'kapsle-0.1.0.tgz': 'tarball of kapsle\n',
  'kapsle-unipi-0.1.0.tgz': 'tarball of unipi\n',
  'kapsle-client-0.1.0.tgz': 'tarball of client\n',
  'kapsle-ui-sdk-0.1.0.tgz': 'tarball of ui-sdk\n',
  'kapsle_0.1.0_all.deb': 'Debian package of kapsle\n',
  'kapsle-unipi_0.1.0_all.deb': 'Debian package of unipi\n',
};

async function writeFiles(dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
}

const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** `EM_AARCH64` of the ELF specification. */
const AARCH64 = 183;

describe.skipIf(inject('packagesTarget') !== 'debian-13')('the archive of a rig run', () => {
  let work = '';
  /** The copy of the checkout, and the release files. */
  let repo = '';
  let releaseFiles = '';
  /** The archive, and its content. */
  let archive = '';
  let root = '';

  /** Packs the archive into `file`. */
  const pack = (file: string, ...options: readonly string[]): Promise<string> =>
    sh(
      process.execPath,
      [
        path.join(REPO, 'scripts/rig/archive.ts'),
        ...['--repo', repo, '--release-files', releaseFiles, '--commit', SHA],
        ...options,
        file,
      ],
      REPO,
    );

  const commitOf = (dir: string): Promise<Readonly<Record<string, unknown>>> =>
    readJson(path.join(dir, 'commit.json'));

  beforeAll(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'kp-'));
    repo = path.join(work, 'repo');
    releaseFiles = path.join(work, 'release-files');
    archive = path.join(work, 'rig.tar.gz');
    root = path.join(work, 'x');

    // as after `npm ci`: the files git knows, and node_modules, whose links stay relative
    const known = await sh(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      REPO,
    );
    for (const file of known.split('\0')) {
      if (file === '' || !existsSync(path.join(REPO, file))) continue;
      await mkdir(path.dirname(path.join(repo, file)), { recursive: true });
      await copyFile(path.join(REPO, file), path.join(repo, file));
    }
    await sh('cp', ['-a', path.join(REPO, 'node_modules'), repo], work);
    await writeFiles(repo, { ...SECRET_FILES, ...RIG_FILES });

    const sums = Object.entries(PACKAGES).map(
      ([name, text]) => `${createHash('sha256').update(text).digest('hex')}  ${name}\n`,
    );
    await writeFiles(releaseFiles, { ...PACKAGES, SHA256SUMS: sums.join('') });

    await pack(archive, '--on-main');
    await mkdir(root);
    await sh('tar', ['-xzf', archive, '-C', root], work);
  }, BUILD);

  // it removes whole copies of node_modules, which a slow disk does not do in the default 10 s
  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  }, BUILD);

  /** The directories in `node_modules` of packages that are for some machines only. */
  async function nativePackages(): Promise<string[]> {
    const manifests = (await filesBelow(path.join(root, 'node_modules'))).filter((file) =>
      /(^|\/)node_modules\/(@[^/]+\/)?[^/]+\/package\.json$/.test(`node_modules/${file}`),
    );
    const found: string[] = [];
    for (const file of manifests) {
      const json = await readJson(path.join(root, 'node_modules', file));
      if (json['cpu'] !== undefined || json['os'] !== undefined) found.push(path.dirname(file));
    }
    return found.sort();
  }

  test('[test-rig/03 §3] the release files are in it, unchanged, with `SHA256SUMS`', async () => {
    const release = path.join(root, 'release');

    expect((await readdir(release)).sort()).toEqual(
      [...Object.keys(PACKAGES), 'SHA256SUMS'].sort(),
    );
    expect(await differences(releaseFiles, release)).toEqual([]);
  });

  test(
    '[test-rig/03 §3] it says the full commit, and whether that is on `main`',
    { timeout: BUILD },
    async () => {
      expect(await commitOf(root)).toEqual({ sha: SHA, onMain: true });

      const branch = path.join(work, 'branch');
      await mkdir(branch);
      await pack(path.join(work, 'branch.tar.gz'));
      await sh('tar', ['-xzf', path.join(work, 'branch.tar.gz'), '-C', branch], work);
      expect(await commitOf(branch)).toEqual({ sha: SHA, onMain: false });
    },
  );

  test('[test-rig/03 §3] every file of `tests/e2e/rig` is in it, also those that are no tests', async () => {
    const files = await filesBelow(path.join(repo, RIG));

    expect(files).toEqual(expect.arrayContaining(['rig.example.yaml', 'data/deeper.txt']));
    expect(await differences(path.join(repo, RIG), path.join(root, RIG))).toEqual([]);
  });

  test('[test-rig/03 §3] the native parts of vitest are those of linux arm64 with glibc, and no others', async () => {
    const native = await nativePackages();

    expect(native).toEqual(
      expect.arrayContaining(['@rolldown/binding-linux-arm64-gnu', 'lightningcss-linux-arm64-gnu']),
    );
    const problems: string[] = [];
    for (const name of native) {
      const dir = path.join(root, 'node_modules', name);
      const { cpu, os, libc } = await readJson(path.join(dir, 'package.json'));
      if (cpu !== undefined && !list(cpu).includes('arm64')) problems.push(`${name}: cpu`);
      if (os !== undefined && !list(os).includes('linux')) problems.push(`${name}: os`);
      if (libc !== undefined && !list(libc).includes('glibc')) problems.push(`${name}: libc`);
      for (const file of (await filesBelow(dir)).filter((one) => one.endsWith('.node'))) {
        const head = (await readFile(path.join(dir, file))).subarray(0, 20);
        const isElf = head.toString('latin1', 1, 4) === 'ELF';
        if (!isElf || head.readUInt16LE(18) !== AARCH64) problems.push(`${name}: ${file}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test('[test-rig/03 §3] no link in it points outside or to nothing', async () => {
    const top = await realpath(root);
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    const wrong: string[] = [];
    for (const entry of entries.filter((one) => one.isSymbolicLink())) {
      const link = path.join(entry.parentPath, entry.name);
      const target = await realpath(link).catch(() => undefined);
      if (target?.startsWith(`${top}${path.sep}`) !== true) wrong.push(path.relative(root, link));
    }

    expect(entries).not.toEqual([]);
    expect(wrong).toEqual([]);
  });

  test('[test-rig/03 §1] no `.git`, `.npmrc` or `.env` is in it, and no token', async () => {
    const entries = await readdir(root, { recursive: true });
    const secret = entries.filter((file) =>
      ['.git', '.npmrc', '.env'].includes(path.basename(file)),
    );

    expect(entries).toContain('commit.json');
    expect(secret).toEqual([]);
    // grep: exit code 1 when no file holds it
    const found = await tryRun('grep', ['-rlF', TOKEN, root], work);
    expect(found).toMatchObject({ code: 1, stdout: '' });
  });

  describe('on Debian 13 with Node, without npm and without a network', () => {
    let box: Container | undefined;

    beforeAll(async () => {
      const image = await buildImage(path.join(work, 'image'), [
        'FROM debian:13',
        ...WITH_NODESOURCE,
        'RUN apt-get install --yes --no-install-recommends nodejs',
        'RUN rm -rf /usr/lib/node_modules /usr/bin/npm /usr/bin/npx',
      ]);
      box = await Container.start(image, ['--network', 'none']);
      await box.copy(archive);
      await box.shell('mkdir /root/rig && tar -xzf /root/rig.tar.gz -C /root/rig');

      if (process.arch === 'arm64') return;
      const own = [
        `@rolldown/binding-linux-${process.arch}-gnu`,
        `lightningcss-linux-${process.arch}-gnu`,
      ];
      for (const name of own) {
        await box.copy(path.join(REPO, 'node_modules', name));
        await box.run('mv', `/root/${path.basename(name)}`, `/root/rig/node_modules/${name}`);
      }
    }, BUILD);

    afterAll(async () => {
      await box?.remove();
    }, BUILD);

    /** Runs vitest as the host does. */
    async function vitest(...args: readonly string[]): ReturnType<Container['try']> {
      if (box === undefined) throw new Error('no container');
      const script = 'cd /root/rig && exec node node_modules/vitest/vitest.mjs "$@"';
      return box.try(['env', 'KAPSLE_RIG_DUT=MC.09', 'sh', '-c', script, 'sh', ...args]);
    }

    test(
      '[test-rig/03 §3] vitest lists the rig test in `e2e-rig`, and nothing else',
      RUN,
      async () => {
        const npm = await box?.try(['sh', '-c', 'command -v npm npx']);
        expect(npm?.stdout).toBe('');

        const { code, stdout, stderr } = await vitest('list', '--project', 'e2e-rig', '--json');

        expect(code, stderr).toBe(0);
        const tests = list(JSON.parse(stdout)).map((one) =>
          isObject(one) ? { project: one['projectName'], file: one['file'] } : one,
        );
        expect(tests).toContainEqual({ project: 'e2e-rig', file: `/root/rig/${RIG_TEST}` });
        expect(tests.filter((one) => !isObject(one) || one['project'] !== 'e2e-rig')).toEqual([]);
      },
    );

    test(
      '[test-rig/03 §3] a run loads the setup and the harness, and refuses the DUT MC.09',
      RUN,
      async () => {
        const { code, stdout, stderr } = await vitest(
          'run',
          '--project',
          'e2e-rig',
          'rig99-archive',
        );

        expect(code).toBe(1);
        expect(`${stdout}${stderr}`).toContain(
          "KAPSLE_RIG_DUT must be MC.02 or MC.03, it is 'MC.09'",
        );
      },
    );

    test(
      '[test-rig/03 §3] the command of the job `rig` starts there, and refuses an unknown suite',
      RUN,
      async () => {
        const script =
          'cd /root/rig && node scripts/rig/rig.ts --suite nope /root/results; code=$?; ls /root/results; exit $code';

        const ended = await box?.try(['sh', '-c', script]);

        expect(ended?.code, ended?.stderr).toBe(2);
        expect(ended?.stderr).toContain('nope');
        // refused: no results were written
        expect(ended?.stdout).toBe('');
      },
    );
  });
});
