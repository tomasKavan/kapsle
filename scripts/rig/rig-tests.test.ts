// One vitest run of one rig file: test-rig/03 §3. The folder stands for the unpacked archive. Where
// the result counts, it has the real vitest and a project `e2e-rig` without a rig; where the process
// counts, a script in the place of vitest.

import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { FileAttempt } from './rig-results.ts';
import { createRigTests } from './rig-tests.ts';

const MODULES = fileURLToPath(new URL('../../node_modules/', import.meta.url));
const FILE = 'rig05-extensions.test.ts';
/** A generous upper bound for a run that ends by itself. */
const DEADLINE_MS = 60_000;

const TMP = mkdtempSync(path.join(tmpdir(), 'rig-tests-'));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});

type Files = Readonly<Record<string, string>>;

function newRoot(files: Files): string {
  const root = realpathSync(mkdtempSync(path.join(TMP, 'root-')));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  }
  return root;
}

/** As the root config of the repository: a run that finds no file ends with 0. */
const CONFIG = `
export default {
  test: {
    passWithNoTests: true,
    projects: [
      { test: { name: 'e2e-rig', include: ['tests/e2e/rig/*.test.ts'] } },
      { test: { name: 'other', include: ['packages/*.test.ts'] } },
    ],
  },
};
`;

/** A folder with the real vitest. `tests`: file name → its text, below an import of vitest. */
function withVitest(tests: Files): string {
  const root = newRoot({
    'package.json': '{ "type": "module" }',
    'vitest.config.js': CONFIG,
    ...Object.fromEntries(
      Object.entries(tests).map(([name, text]) => [
        `tests/e2e/rig/${name}`,
        `import { beforeAll, describe, expect, test } from 'vitest';\n${text}`,
      ]),
    ),
  });
  // one link for each package: vite writes into the folder itself
  mkdirSync(path.join(root, 'node_modules'));
  for (const name of readdirSync(MODULES).filter((one) => !one.startsWith('.'))) {
    symlinkSync(path.join(MODULES, name), path.join(root, 'node_modules', name));
  }
  return root;
}

/** A folder where `script` is in the place of vitest. */
const withScript = (script: string): string =>
  newRoot({
    'package.json': '{ "type": "module" }',
    'node_modules/vitest/vitest.mjs': script,
    [`tests/e2e/rig/${FILE}`]: '',
  });

const runFile = (root: string): Promise<FileAttempt> =>
  createRigTests(root).run('MC.02', FILE, DEADLINE_MS);

type RedAttempt = Extract<FileAttempt, { readonly green: false }>;

function assertRed(attempt: FileAttempt): asserts attempt is RedAttempt {
  assert.equal(attempt.green, false);
}

/** Sets variables of this process, which the run may inherit, and puts them back. */
async function withEnv(values: Files, body: () => Promise<void>): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- the environment the run may inherit
  const { env } = process;
  const before = Object.keys(values).map((name) => [name, env[name]] as const);
  Object.assign(env, values);
  try {
    await body();
  } finally {
    for (const [name, value] of before) {
      if (value === undefined) Reflect.deleteProperty(env, name);
      else env[name] = value;
    }
  }
}

describe('the process', () => {
  /** Writes how it was started, and gives no result. */
  const RECORD = `
import { writeFileSync } from 'node:fs';
const { argv, execPath, env } = process;
writeFileSync('record.json', JSON.stringify({ args: argv.slice(2), execPath, env, cwd: process.cwd() }));
`;
  const Started = z.object({
    args: z.array(z.string()),
    execPath: z.string(),
    env: z.record(z.string(), z.string()),
    cwd: z.string(),
  });
  const startedIn = (root: string): z.infer<typeof Started> =>
    Started.parse(JSON.parse(readFileSync(path.join(root, 'record.json'), 'utf8')));

  test('[test-rig/03 §3] it is vitest of the archive with e2e-rig, this file and the DUT, started by node', async () => {
    const root = withScript(RECORD);

    // with an empty PATH neither npm nor npx is found
    await withEnv({ PATH: path.join(root, 'nothing') }, async () => {
      await createRigTests(root).run('MC.03', FILE, DEADLINE_MS);
    });

    const { args, execPath, env, cwd } = startedIn(root);
    assert.equal(execPath, process.execPath);
    assert.equal(cwd, root);
    assert.equal(env['KAPSLE_RIG_DUT'], 'MC.03');
    assert.equal(args[0], 'run');
    assert.match(args.join(' '), /--project[ =]e2e-rig( |$)/);
    const files = args.filter((arg) => arg.includes('rig05'));
    assert.equal(files.length, 1, args.join(' '));
  });

  test('[test-rig/03 §3] no token is in its environment', async () => {
    const root = withScript(RECORD);
    const secret = 'token-of-this-test';
    const names = ['GH_TOKEN', 'GITHUB_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];

    await withEnv(Object.fromEntries(names.map((name) => [name, secret])), async () => {
      await runFile(root);
    });

    const { env } = startedIn(root);
    assert.deepEqual(
      Object.keys(env).filter((name) => env[name] === secret),
      [],
    );
  });

  test('[test-rig/03 §3] one that never ends is stopped with its workers, and the file is red', async () => {
    const root = withScript(`
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
writeFileSync('pids.json', JSON.stringify([process.pid, worker.pid]));
setInterval(() => {}, 1000);
`);

    const attempt = await createRigTests(root).run('MC.02', FILE, 5_000);

    assertRed(attempt);
    assert.ok(attempt.problem, 'it does not say why');
    assert.ok(existsSync(path.join(root, 'pids.json')), 'it was stopped before it started');
    const pids = z
      .tuple([z.number(), z.number()])
      .parse(JSON.parse(readFileSync(path.join(root, 'pids.json'), 'utf8')));
    // the system may need a moment to remove a killed process
    for (let tries = 0; tries < 100 && pids.some(isAlive); tries++) await delay(50);
    const alive = pids.filter(isAlive);
    for (const pid of alive) process.kill(pid, 'SIGKILL');
    assert.deepEqual(alive, []);
  });
});

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

describe('the result', () => {
  test('[test-rig/03 §3] a file with only passing tests is green', async () => {
    const root = withVitest({ [FILE]: `test('passes', () => {});` });

    assert.deepEqual(await runFile(root), { green: true });
  });

  test('[test-rig/03 §3] a red file names each failed test with its suites and its message', async () => {
    const root = withVitest({
      [FILE]: `
describe('Extensions', () => {
  test('passes', () => {});
  test('[14 §10] a relay closes', () => { expect('open', 'IE.02.RO.01').toBe('closed'); });
  test('[14 §10] an input follows', () => { throw new Error('IE.03.DI.12 stays 0'); });
});
`,
    });

    const attempt = await runFile(root);

    assertRed(attempt);
    assert.deepEqual(
      attempt.failedTests.map(({ title }) => title),
      ['Extensions > [14 §10] a relay closes', 'Extensions > [14 §10] an input follows'],
    );
    assert.match(attempt.failedTests[0]?.message ?? '', /IE\.02\.RO\.01/);
    assert.match(attempt.failedTests[1]?.message ?? '', /IE\.03\.DI\.12 stays 0/);
  });

  test('[test-rig/03 §3] only the file that was asked for runs', async () => {
    const root = withVitest({
      [FILE]: `test('passes', () => {});`,
      'rig06-extension-lost.test.ts': `test('fails', () => { throw new Error('rig06 ran'); });`,
    });

    assert.deepEqual(await runFile(root), { green: true });
  });

  test('[test-rig/03 §3] a file that fails outside a test is red and says why', async () => {
    const hook = withVitest({
      [FILE]: `
beforeAll(() => { throw new Error('the rig does not answer'); });
test('passes', () => {});
`,
    });
    const load = withVitest({ [FILE]: `throw new Error('the file does not load');` });

    const ofHook = await runFile(hook);
    const ofLoad = await runFile(load);

    assertRed(ofHook);
    assert.match(JSON.stringify(ofHook), /the rig does not answer/);
    assertRed(ofLoad);
    assert.match(ofLoad.problem ?? '', /the file does not load/);
  });

  test('[test-rig/03 §3] an error that no test catches is red, although every test passed', async () => {
    const root = withVitest({
      [FILE]: `
test('passes', async () => {
  void Promise.reject(new Error('nobody waits for this'));
  await new Promise((resolve) => { setTimeout(resolve, 50); });
});
`,
    });

    const attempt = await runFile(root);

    assertRed(attempt);
    assert.ok(attempt.problem, 'it does not say why');
  });

  test('[test-rig/03 §3] a run that did not find the file is red, although vitest ends with 0', async () => {
    const root = withVitest({ 'rig01-install.test.ts': `test('passes', () => {});` });

    const attempt = await runFile(root);

    assertRed(attempt);
    assert.ok(attempt.problem, 'it does not say why');
  });

  test('[test-rig/03 §3] a run that leaves no result is red, also after a green one', async () => {
    const root = withVitest({ [FILE]: `test('passes', () => {});` });
    assert.deepEqual(await runFile(root), { green: true });
    rmSync(path.join(root, 'node_modules/vitest'));
    mkdirSync(path.join(root, 'node_modules/vitest'));
    writeFileSync(path.join(root, 'node_modules/vitest/vitest.mjs'), 'process.exitCode = 0;\n');

    const attempt = await runFile(root);

    assertRed(attempt);
    assert.ok(attempt.problem, 'it does not say why');
  });
});
