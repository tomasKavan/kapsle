// Tests of the job `build` of a rig run (test-rig/03 §3) and of its check of the release files
// (basics/08 §3). GitHub, the build command and the packing are stand-ins; the commit comes from a
// real git checkout in a temp folder.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import { runBuildJob, type BuildJobFailure, type BuildJobResult } from './build-job.ts';
import { FakeKapsleGitHub } from './fake-kapsle-github.ts';
import type { Artifact, WorkflowRun } from './kapsle-github.ts';
import { checkReleaseFiles } from './release-files.ts';
import type { RigArchiveOptions } from './rig-archive.ts';

type Files = Readonly<Record<string, string>>;

const TMP = mkdtempSync(path.join(tmpdir(), 'rig-build-'));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const newDir = (): string => mkdtempSync(path.join(TMP, 'd-'));
const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

const DEB = 'kapsle_0.1.0_all.deb';
const TGZ = 'kapsle-0.1.0.tgz';

/** The release files of a build, with a correct `SHA256SUMS`. `build` makes the content differ. */
function releaseFiles(build: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const name of [
    TGZ,
    'kapsle-unipi-0.1.0.tgz',
    'kapsle-client-0.1.0.tgz',
    'kapsle-ui-sdk-0.1.0.tgz',
    DEB,
    'kapsle-unipi_0.1.0_all.deb',
  ]) {
    files[name] = `${name} of ${build}\n`;
  }
  const sums = Object.entries(files).map(([name, text]) => `${sha256(text)}  ${name}\n`);
  return { ...files, SHA256SUMS: sums.join('') };
}

function write(dir: string, files: Files): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
  return dir;
}

function read(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir).map((name) => [name, readFileSync(path.join(dir, name), 'utf8')]),
  );
}

const checksumOf = (files: Files): string => sha256(files['SHA256SUMS'] ?? '');

// ---------------------------------------------------------------- the check

describe('the release files', () => {
  async function problemsOf(dir: string): Promise<string> {
    const result = await checkReleaseFiles(dir);
    assert.ok(!result.ok, 'the files were accepted');
    assert.notEqual(result.problems.length, 0);
    return result.problems.join('\n');
  }

  test('[basics/08 §3] the checksum of a build is the SHA-256 of the bytes of SHA256SUMS', async () => {
    const dir = write(newDir(), releaseFiles('a'));

    const result = await checkReleaseFiles(dir);

    assert.ok(result.ok);
    assert.equal(result.checksum, sha256(readFileSync(path.join(dir, 'SHA256SUMS'))));
  });

  test('[test-rig/03 §3] files that match SHA256SUMS are accepted', async () => {
    const files = releaseFiles('a');

    const result = await checkReleaseFiles(write(newDir(), files));

    assert.ok(result.ok);
    const listed = Object.keys(files).filter((name) => name !== 'SHA256SUMS');
    assert.deepEqual([...result.files].sort(), listed.sort());
  });

  test('[test-rig/03 §3] a changed file is refused by name', async () => {
    const dir = write(newDir(), { ...releaseFiles('a'), [DEB]: 'changed' });

    const problems = await problemsOf(dir);

    assert.ok(problems.includes(DEB), problems);
    assert.ok(!problems.includes(TGZ), problems);
  });

  test('[test-rig/03 §3] a file that is listed but missing is refused by name', async () => {
    const dir = write(newDir(), releaseFiles('a'));
    rmSync(path.join(dir, DEB));

    const problems = await problemsOf(dir);

    assert.ok(problems.includes(DEB), problems);
    assert.ok(!problems.includes(TGZ), problems);
  });

  test('[test-rig/03 §3] a file that is there but not listed is refused by name', async () => {
    const dir = write(newDir(), { ...releaseFiles('a'), 'kapsle_0.0.9_all.deb': 'older' });

    const problems = await problemsOf(dir);

    assert.ok(problems.includes('kapsle_0.0.9_all.deb'), problems);
    assert.ok(!problems.includes(DEB), problems);
  });

  test('[test-rig/03 §3] without SHA256SUMS, or with an empty one, the files are refused', async () => {
    const missing = write(newDir(), releaseFiles('a'));
    rmSync(path.join(missing, 'SHA256SUMS'));
    assert.match(await problemsOf(missing), /SHA256SUMS/);

    // also with no file beside it: nothing listed and nothing there is no build
    assert.match(await problemsOf(write(newDir(), { SHA256SUMS: '' })), /SHA256SUMS/);
    assert.match(
      await problemsOf(write(newDir(), { ...releaseFiles('a'), SHA256SUMS: '' })),
      /SHA256SUMS/,
    );
  });

  test('[test-rig/03 §3] a line that is malformed or names a path is refused', async () => {
    const files = releaseFiles('a');
    const sums = files['SHA256SUMS'] ?? '';
    const parent = newDir();
    // it exists and its sum is right: only the path is wrong
    writeFileSync(path.join(parent, 'outside.deb'), 'outside');
    const sum = sha256('outside');
    const lines = [
      'not a checksum',
      `${sum.slice(1)}  short.deb`,
      sum,
      `${sum}  ../outside.deb`,
      `${sum}  ${path.join(parent, 'outside.deb')}`,
    ];

    for (const [at, line] of lines.entries()) {
      const dir = path.join(parent, String(at));
      write(dir, { ...files, SHA256SUMS: `${sums}${line}\n` });
      const result = await checkReleaseFiles(dir);
      assert.equal(result.ok, false, `accepted: ${line}`);
    }
  });
});

// ---------------------------------------------------------------- the job

function git(cwd: string, ...args: readonly string[]): string {
  return execFileSync(
    'git',
    [
      ...['-c', 'user.name=test', '-c', 'user.email=test@example.invalid'],
      ...['-c', 'commit.gpgSign=false', '-c', 'init.defaultBranch=main'],
      ...args,
    ],
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
}

interface Checkout {
  readonly repo: string;
  /** The older and the newest commit of `main`, and one of a branch. */
  readonly older: string;
  readonly newest: string;
  readonly branch: string;
}

/** A clone of a repository with two commits on `main` and one on a branch. */
function checkout(): Checkout {
  const origin = newDir();
  const commit = (message: string): string => {
    git(origin, 'commit', '--quiet', '--allow-empty', '--message', message);
    return git(origin, 'rev-parse', 'HEAD');
  };
  git(origin, 'init', '--quiet');
  const older = commit('one');
  const newest = commit('two');
  git(origin, 'switch', '--quiet', '--create', 'fix/1-branch');
  const branch = commit('three');
  git(origin, 'switch', '--quiet', 'main');

  const repo = path.join(newDir(), 'kapsle');
  git(origin, 'clone', '--quiet', origin, repo);
  return { repo, older, newest, branch };
}

const NAME = 'release-files';

const runOfMain = (id: number, headSha: string): WorkflowRun => ({
  id,
  workflow: '.github/workflows/main.yml',
  event: 'push',
  headSha,
  headBranch: 'main',
  headRepository: 'tomasKavan/kapsle',
});

const artifact = (id: number, change: Partial<Artifact> = {}): Artifact => ({
  id,
  name: NAME,
  expired: false,
  createdAt: '2027-01-01T10:00:00Z',
  ...change,
});

interface Packed {
  readonly options: RigArchiveOptions;
  /** What was in `releaseFiles` at the call: the job may remove the directory afterwards. */
  readonly files: Files;
}

interface Ran {
  readonly result: BuildJobResult;
  /** The repositories the build command ran in. */
  readonly builds: readonly string[];
  readonly packed: readonly Packed[];
  readonly file: string;
}

/** Runs the job for `sha`. `build` is what the build command does. */
async function job(
  repo: string,
  sha: string,
  github: FakeKapsleGitHub,
  build: (repo: string) => void = () => undefined,
): Promise<Ran> {
  git(repo, 'checkout', '--quiet', '--detach', sha);
  const builds: string[] = [];
  const packed: Packed[] = [];
  const file = path.join(newDir(), 'rig.tar.gz');
  const result = await runBuildJob(
    { repo, file },
    {
      github,
      packRelease: async (dir) => {
        builds.push(dir);
        await Promise.resolve();
        build(dir);
      },
      packArchive: async (options) => {
        packed.push({ options, files: read(options.releaseFiles) });
        await Promise.resolve();
        writeFileSync(options.file, 'archive');
      },
    },
  );
  return { result, builds, packed, file };
}

function assertFailed(ran: Ran, kind: BuildJobFailure): string {
  assert.ok(!ran.result.ok, 'the job succeeded');
  assert.equal(ran.result.kind, kind);
  assert.equal(ran.packed.length, 0, 'an archive was packed');
  assert.equal(existsSync(ran.file), false, 'there is an archive');
  return ran.result.message;
}

/** The job took exactly `files` and packed them for this commit. */
function assertPacked(ran: Ran, files: Files, sha: string, onMain: boolean): void {
  assert.ok(ran.result.ok, JSON.stringify(ran.result));
  assert.deepEqual(ran.result.commit, { sha, onMain });
  assert.equal(ran.result.checksum, checksumOf(files));
  const [only, ...more] = ran.packed;
  assert.ok(only, 'no archive was packed');
  assert.equal(more.length, 0);
  assert.deepEqual(only.files, files);
  assert.deepEqual(only.options.commit, { sha, onMain });
  assert.equal(only.options.file, ran.file);
}

describe('the job build', () => {
  test('[test-rig/03 §3] for a commit on main it takes the files of the workflow main and builds none', async () => {
    const { repo, newest } = checkout();
    const files = releaseFiles('main');
    const github = new FakeKapsleGitHub();
    github.addRun(runOfMain(1, newest));
    github.addArtifact(1, artifact(10, { name: 'coverage' }), { 'lcov.info': '' });
    github.addArtifact(1, artifact(11), files);

    const ran = await job(repo, newest, github);

    assertPacked(ran, files, newest, true);
    assert.deepEqual(ran.builds, []);
  });

  test('[test-rig/03 §3] an older commit of main is on main too', async () => {
    const { repo, older, newest } = checkout();
    const files = releaseFiles('older');
    const github = new FakeKapsleGitHub();
    github.addRun(runOfMain(1, older));
    github.addArtifact(1, artifact(11), files);
    github.addRun(runOfMain(2, newest));
    github.addArtifact(2, artifact(12), releaseFiles('newest'));

    const ran = await job(repo, older, github);

    assertPacked(ran, files, older, true);
    assert.deepEqual(ran.builds, []);
  });

  test('[basics/08 §3] of two runs of main for one commit it takes the newest files', async () => {
    const { repo, newest } = checkout();
    const files = releaseFiles('second');
    const early = artifact(11, { createdAt: '2027-01-01T10:00:00Z' });
    const late = artifact(12, { createdAt: '2027-01-02T09:00:00Z' });

    // whatever the order GitHub gives them in
    for (const order of [
      [1, 2],
      [2, 1],
    ]) {
      const github = new FakeKapsleGitHub();
      for (const id of order) github.addRun(runOfMain(id, newest));
      github.addArtifact(1, early, releaseFiles('first'));
      github.addArtifact(2, late, files);

      assertPacked(await job(repo, newest, github), files, newest, true);
    }
  });

  test('[test-rig/03 §3] an artifact of another workflow, a pull request or a fork is not taken', async () => {
    const { repo, newest } = checkout();
    const own = runOfMain(1, newest);
    const others: readonly WorkflowRun[] = [
      { ...own, workflow: '.github/workflows/pr.yml' },
      { ...own, event: 'pull_request' },
      { ...own, event: 'pull_request', headRepository: 'someone/kapsle' },
      { ...own, headRepository: 'someone/kapsle' },
      { ...own, headRepository: null },
    ];

    for (const other of others) {
      const github = new FakeKapsleGitHub();
      github.addRun(other);
      github.addArtifact(1, artifact(11), releaseFiles('other'));

      const ran = await job(repo, newest, github);

      assertFailed(ran, 'no-artifact');
      assert.ok(!github.calls.some(({ kind }) => kind === 'download'), JSON.stringify(other));
    }
  });

  test('[test-rig/03 §3] without an artifact it fails, and names the artifact and the commit', async () => {
    const { repo, newest } = checkout();
    const noRun = new FakeKapsleGitHub();
    const noArtifact = new FakeKapsleGitHub();
    noArtifact.addRun(runOfMain(1, newest));

    for (const github of [noRun, noArtifact]) {
      const ran = await job(repo, newest, github);

      const message = assertFailed(ran, 'no-artifact');
      assert.ok(message.includes(NAME), message);
      assert.ok(message.includes(newest), message);
      assert.deepEqual(ran.builds, []);
    }
  });

  test('[test-rig/03 §3] with an expired artifact it fails, and names the artifact and the commit', async () => {
    const { repo, newest } = checkout();
    const github = new FakeKapsleGitHub();
    github.addRun(runOfMain(1, newest));
    github.addArtifact(1, artifact(11, { expired: true }), releaseFiles('expired'));

    const ran = await job(repo, newest, github);

    const message = assertFailed(ran, 'no-artifact');
    assert.ok(message.includes(NAME), message);
    assert.ok(message.includes(newest), message);
    assert.deepEqual(ran.builds, []);
  });

  test('[test-rig/03 §3] a downloaded file that does not match SHA256SUMS is refused', async () => {
    const { repo, newest } = checkout();
    const github = new FakeKapsleGitHub();
    github.addRun(runOfMain(1, newest));
    github.addArtifact(1, artifact(11), { ...releaseFiles('main'), [DEB]: 'changed' });

    const message = assertFailed(await job(repo, newest, github), 'files-refused');

    assert.ok(message.includes(DEB), message);
  });

  test('[test-rig/03 §3] for a branch it runs the build command and asks GitHub for nothing', async () => {
    const { repo, branch } = checkout();
    const files = releaseFiles('branch');
    const github = new FakeKapsleGitHub();

    const ran = await job(repo, branch, github, (dir) => write(path.join(dir, 'dist'), files));

    assertPacked(ran, files, branch, false);
    assert.deepEqual(ran.builds, [repo]);
    assert.deepEqual(github.calls, []);
  });

  test('[test-rig/03 §3] when the build command fails, the job fails and packs no archive', async () => {
    const { repo, branch } = checkout();

    const ran = await job(repo, branch, new FakeKapsleGitHub(), (dir) => {
      // good files of an earlier build must not pass for those of this one
      write(path.join(dir, 'dist'), releaseFiles('earlier'));
      throw new Error('tsc: exit code 2');
    });

    assertFailed(ran, 'build-failed');
    assert.deepEqual(ran.builds, [repo]);
  });

  test('[test-rig/03 §3] a checkout without the history fails and is never taken for a branch', async () => {
    const { repo: full, older, newest } = checkout();
    const shallow = path.join(newDir(), 'shallow');
    // `file://`: git ignores the depth of a local path
    git(full, 'clone', '--quiet', '--depth', '1', `file://${path.join(full, '.git')}`, shallow);
    // both commits of main are here, but not that one is the parent of the other
    git(shallow, 'fetch', '--quiet', '--depth', '1', 'origin', older);
    assert.equal(git(shallow, 'rev-parse', 'origin/main'), newest);
    const { repo: withoutMain, branch } = checkout();
    git(withoutMain, 'update-ref', '-d', 'refs/remotes/origin/main');

    const cases: readonly (readonly [string, string])[] = [
      [shallow, older],
      [withoutMain, branch],
    ];
    for (const [repo, sha] of cases) {
      const github = new FakeKapsleGitHub();

      const ran = await job(repo, sha, github);

      assertFailed(ran, 'no-commit');
      assert.deepEqual(ran.builds, []);
      assert.deepEqual(github.calls, []);
    }
  });
});
