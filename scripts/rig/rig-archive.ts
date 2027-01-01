import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { z } from 'zod';

import { runCommand } from './run-command.ts';
import type { SourceCommit } from './source-commit.ts';

/**
 * The job `rig`, and what vitest reads to run `e2e-rig`: the root config loads the one of every
 * package too.
 */
const SOURCES = [
  'package.json',
  'package-lock.json',
  'tsconfig.base.json',
  'tsconfig.json',
  'vitest.config.ts',
  'packages',
  'tests/e2e',
  'scripts/rig',
];

/** Build output of the checkout, which may be stale. */
const BUILT = /^(packages\/[^/]+|tests\/e2e|scripts\/rig)\/dist$/;

/** The CPU and the system of the host (test-rig/03 §3), whatever the builder is. */
const HOST = ['--cpu=arm64', '--os=linux', '--libc=glibc'];

// Our own choice, not measured: generous upper bounds.
const NPM_TIMEOUT_MS = 10 * 60_000;
const COMPILE_TIMEOUT_MS = 5 * 60_000;
const TAR_TIMEOUT_MS = 10 * 60_000;

export interface RigArchiveOptions {
  /** The checkout the tests are taken from. It is only read, and needs no `.git`. */
  readonly repo: string;
  /** The directory with the checked release files. */
  readonly releaseFiles: string;
  readonly commit: SourceCommit;
  /** The `.tar.gz` to write; its directory exists. */
  readonly file: string;
}

/**
 * Packs what the host needs for a run (test-rig/03 §3). Unpacked, with no directory around it:
 *
 *     commit.json      a `SourceCommit`
 *     release/         the release files with SHA256SUMS, unchanged
 *     node_modules/    vitest and what the tests import, for linux arm64 with glibc
 *     tests/e2e/rig/   every file of it; beside it the other files of the checkout the tests need
 *     scripts/rig/     the job `rig`, which loads the compiled `packages/rig`
 *
 * Names that start with a dot are left out of the checkout's files: `.git`, `.npmrc` and `.env` may
 * hold a token.
 *
 * The host starts the job there, with no npm and no build:
 *
 *     node scripts/rig/rig.ts --suite full <dir>
 *
 * npm fetches `node_modules` in a directory of its own, for arm64 whatever the builder is.
 */
export async function packRigArchive(options: RigArchiveOptions): Promise<void> {
  const { repo, releaseFiles, commit, file } = options;
  const work = await mkdtemp(path.join(tmpdir(), 'rig-archive-'));
  // renamed when it is whole, so a failure leaves no archive
  const part = `${path.resolve(file)}.part`;
  try {
    const root = path.join(work, 'root');
    await mkdir(root);
    await copySources(repo, root);
    // no scripts: they would run on the builder, for its CPU
    await runCommand('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', ...HOST], {
      cwd: root,
      timeoutMs: NPM_TIMEOUT_MS,
    });
    await removeMusl(root);
    // plain node runs the job: unlike vitest, it does not load a package from its source
    await runCommand(process.execPath, ['node_modules/typescript/bin/tsc', '-b', 'packages/rig'], {
      cwd: root,
      timeoutMs: COMPILE_TIMEOUT_MS,
    });
    await cp(releaseFiles, path.join(root, 'release'), { recursive: true });
    const { sha, onMain } = commit;
    await writeFile(path.join(root, 'commit.json'), `${JSON.stringify({ sha, onMain })}\n`);

    await runCommand('tar', ['-czf', part, '-C', root, ...(await readdir(root))], {
      cwd: work,
      timeoutMs: TAR_TIMEOUT_MS,
    });
    await rename(part, file);
  } finally {
    await rm(part, { force: true });
    await rm(work, { recursive: true, force: true });
  }
}

/** What npm writes of its install: the directory of each package → what the lock file says of it. */
const Installed = z.object({
  packages: z.record(z.string(), z.object({ os: z.array(z.string()).optional() })),
});
const Manifest = z.object({ libc: z.array(z.string()).optional() });

/**
 * `--libc` is not enough: npm takes `libc` from the lock file, and ours names it for no package. Can
 * go when `package-lock.json` has `libc` fields (https://github.com/npm/cli/issues/8514).
 */
async function removeMusl(root: string): Promise<void> {
  const readJson = async (file: string): Promise<unknown> =>
    JSON.parse(await readFile(path.join(root, file), 'utf8'));
  const { packages } = Installed.parse(await readJson('node_modules/.package-lock.json'));
  for (const [dir, { os }] of Object.entries(packages)) {
    if (os === undefined) continue;
    const { libc } = Manifest.parse(await readJson(`${dir}/package.json`));
    if (libc !== undefined && !libc.includes('glibc')) {
      await rm(path.join(root, dir), { recursive: true });
    }
  }
}

async function copySources(repo: string, root: string): Promise<void> {
  const isWanted = (source: string): boolean => {
    const name = path.basename(source);
    if (name.startsWith('.') || name === 'node_modules') return false;
    return !BUILT.test(path.relative(repo, source));
  };
  for (const source of SOURCES) {
    await cp(path.join(repo, source), path.join(root, source), {
      recursive: true,
      filter: isWanted,
    });
  }
}
