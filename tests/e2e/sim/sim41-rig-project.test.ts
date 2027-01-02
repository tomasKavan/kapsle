/** The project `e2e-rig`, in a copy of the workspace: it has rig files of its own. */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { expect } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { cleanEnv, sh, tryRun } from '../harness/shell.js';
import { EMPTY_TEST, REPO, selectedBy, TSC, workspace } from '../harness/workspace-copy.js';

const config = makeConfig({
  id: 'rig-project',
  title: 'the project e2e-rig',
  description: 'What `npm run test:rig` runs and in which order, and who leaves these files out',
});

/** Each case starts Vitest or `tsc` a few times. A generous upper bound. */
const TIMEOUT_MS = 120_000;

const RIG_DIR = 'tests/e2e/rig';

/** A rig file that writes when it starts and ends. */
function logging(log: string, name: string, body: string): string {
  return `
    import { appendFileSync, readFileSync } from 'node:fs';
    import { afterAll, expect, test, vi } from 'vitest';
    const log = ${JSON.stringify(log)};
    appendFileSync(log, 'start ${name}\\n');
    // room for a file that runs beside this one; nobody waits for it to come
    const starts = () => readFileSync(log, 'utf8').split('start').length;
    const before = starts();
    await vi.waitUntil(() => starts() > before, { timeout: 700 }).catch(() => undefined);
    afterAll(() => appendFileSync(log, 'end ${name}\\n'));
    ${body}
  `;
}

e2e(config, (test) => {
  test(
    '[basics/03 §1.3.2] test:rig selects the rig files and nothing else; no other script selects one',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const rigFiles = [`${RIG_DIR}/rig01-a.test.ts`, `${RIG_DIR}/rig02-b.test.ts`];
      const simFile = 'tests/e2e/sim/sim01-a.test.ts';
      const root = await workspace(
        ctx.dir,
        Object.fromEntries([...rigFiles, simFile].map((file) => [file, EMPTY_TEST])),
      );

      const [rig, unit, coverage, simulate] = await Promise.all(
        ['test:rig', 'test', 'coverage', 'test:simulate'].map((script) => selectedBy(root, script)),
      );

      expect(rig?.map(({ file }) => file).toSorted()).toEqual(rigFiles);
      expect(new Set(rig?.map(({ projectName }) => projectName))).toEqual(new Set(['e2e-rig']));
      expect(simulate).toEqual([{ file: simFile, projectName: 'e2e-sim' }]);
      for (const files of [unit, coverage]) {
        expect(files?.length).toBeGreaterThan(0);
        expect(files?.filter(({ projectName }) => projectName.startsWith('e2e-'))).toEqual([]);
        expect(files?.filter(({ file }) => file.startsWith('tests/'))).toEqual([]);
      }
    },
  );

  test(
    '[test-rig/02 §4] one file at a time in the order of the name, whatever its size, time and last result',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const log = path.join(ctx.dir, 'log');
      const root = await workspace(ctx.dir, {
        // the order is the subject here, not the start of the rig
        'tests/e2e/harness/rig-setup.ts': 'export {};\n',
        [`${RIG_DIR}/rig01-a.test.ts`]: logging(log, 'rig01', "test('passes', () => undefined);"),
        // the slowest
        [`${RIG_DIR}/rig02-b.test.ts`]: logging(
          log,
          'rig02',
          "test('slow', () => vi.waitUntil(() => false, { timeout: 500 }).catch(() => undefined));",
        ),
        // the largest, and the only one that fails
        [`${RIG_DIR}/rig10-c.test.ts`]: logging(
          log,
          'rig10',
          `test('fails', () => expect(1).toBe(2));\n// ${'x'.repeat(20_000)}`,
        ),
      });
      const inOrder = ['rig01', 'rig02', 'rig10'].flatMap((name) => [
        `start ${name}`,
        `end ${name}`,
      ]);

      // the second run knows the times and the results of the first
      for (const run of ['first', 'second']) {
        await writeFile(log, '');
        const { code, stdout } = await tryRun('npm', ['run', 'test:rig', '--', '--run'], root);

        expect(code, stdout).toBe(1);
        expect((await readFile(log, 'utf8')).trim().split('\n'), run).toEqual(inOrder);
      }
    },
  );

  test(
    '[test-rig/02 §4] every file starts with the rig of the DUT the run names, without asking for it',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const root = await workspace(ctx.dir, {
        [`${RIG_DIR}/rig01-a.test.ts`]: EMPTY_TEST,
        [`${RIG_DIR}/rig02-b.test.ts`]: EMPTY_TEST,
      });
      const report = path.join(ctx.dir, 'report.json');

      // a DUT that does not exist, so that nothing moves where this runs on the rig
      const { code } = await tryRun(
        'npm',
        ['run', 'test:rig', '--', '--run', '--reporter=json', `--outputFile=${report}`],
        root,
        { ...cleanEnv(), KAPSLE_RIG_DUT: 'MC.09' },
      );

      expect(code).toBe(1);
      const { testResults } = z
        .looseObject({
          testResults: z.array(
            z.looseObject({ name: z.string(), status: z.string(), message: z.string() }),
          ),
        })
        .parse(JSON.parse(await readFile(report, 'utf8')));
      expect(testResults.map(({ name }) => path.basename(name)).toSorted()).toEqual([
        'rig01-a.test.ts',
        'rig02-b.test.ts',
      ]);
      for (const { status, message } of testResults) {
        expect(status).toBe('failed');
        expect(message).toContain('MC.09');
      }
    },
  );

  test(
    '[test-rig/02 §4] every file starts with the reset, then the base configuration unless it brings its own',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const log = path.join(ctx.dir, 'log');
      const platformFile = 'tests/e2e/harness/platform-rig.ts';
      const body = (name: string): string => `
        import { appendFileSync } from 'node:fs';
        import { test } from 'vitest';
        test('runs', () => appendFileSync(${JSON.stringify(log)}, '${name}\\n'));
      `;
      const root = await workspace(ctx.dir, {
        // the real hooks and the real setup file, over a platform that only notes what it is asked
        'tests/e2e/harness/platform-rig-real.ts': await readFile(
          path.join(REPO, platformFile),
          'utf8',
        ),
        [platformFile]: `
          import { appendFileSync } from 'node:fs';
          import { createRigPlatform } from './platform-rig-real.js';
          export * from './platform-rig-real.js';
          const note = (what) => async () => appendFileSync(${JSON.stringify(log)}, what + '\\n');
          const real = createRigPlatform();
          export const platform = {
            getRig: note('reset'),
            useBaseConfig: note('base configuration'),
            close: note('close'),
            bringOwnConfig: () => real.bringOwnConfig(),
            get bringsOwnConfig() { return real.bringsOwnConfig; },
          };
        `,
        [`${RIG_DIR}/rig01-a.test.ts`]: `
          import { platform } from '../harness/platform-rig.js';
          ${body('rig01')}
          platform.bringOwnConfig();
        `,
        [`${RIG_DIR}/rig02-b.test.ts`]: body('rig02'),
      });

      const { code, stdout } = await tryRun('npm', ['run', 'test:rig', '--', '--run'], root);

      expect(code, stdout).toBe(0);
      expect((await readFile(log, 'utf8')).trim().split('\n')).toEqual([
        ...['reset', 'rig01', 'close'],
        // what the file before said does not count here
        ...['reset', 'base configuration', 'rig02', 'close'],
      ]);
    },
  );

  test(
    '[basics/03 §1.3.2] `npm run build` type-checks a test in tests/e2e/rig',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const file = `${RIG_DIR}/rig01-a.test.ts`;
      const root = await workspace(ctx.dir, { [file]: "export const wrong: number = 'text';\n" });

      const [build, check] = await Promise.all([
        // what the build of the repository holds; `--dry` writes nothing
        sh(process.execPath, [TSC, '-b', '--dry'], REPO),
        tryRun(process.execPath, [TSC, '-p', 'tests/e2e', '--noEmit', '--pretty', 'false'], root),
      ]);

      expect(build).toContain(path.join('tests', 'e2e', 'tsconfig.json'));
      expect(check.code).not.toBe(0);
      expect(check.stdout).toContain(`${file}(1,14): error TS2322`);
    },
  );
});
