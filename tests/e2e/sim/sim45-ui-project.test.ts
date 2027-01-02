/** The project `e2e-ui`, in a copy of the workspace: what selects its files. Needs no browser. */
import path from 'node:path';

import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { sh, tryRun } from '../harness/shell.js';
import { EMPTY_TEST, REPO, selectedBy, TSC, workspace } from '../harness/workspace-copy.js';

const config = makeConfig({
  id: 'ui-project',
  title: 'the project e2e-ui',
  description: 'What `npm run test:ui` runs, and who leaves these files out',
});

/** Each case starts Vitest or `tsc` a few times. A generous upper bound. */
const TIMEOUT_MS = 120_000;

const UI_FILES = ['tests/e2e/ui/ui01-a.test.ts', 'tests/e2e/ui/ui02-b.test.ts'];
/** One file of each other E2E project, by the script that runs it. */
const OTHERS = {
  'test:simulate': { file: 'tests/e2e/sim/sim01-a.test.ts', projectName: 'e2e-sim' },
  'test:packages': { file: 'tests/e2e/packages/a.test.ts', projectName: 'e2e-packages' },
  'test:rig': { file: 'tests/e2e/rig/rig01-a.test.ts', projectName: 'e2e-rig' },
};
const FILES = Object.fromEntries(
  [...UI_FILES, ...Object.values(OTHERS).map(({ file }) => file)].map((file) => [file, EMPTY_TEST]),
);

e2e(config, (test) => {
  test(
    '[basics/03 §2.3] test:ui selects the files of tests/e2e/ui and nothing else',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const root = await workspace(ctx.dir, FILES);

      const selected = await selectedBy(root, 'test:ui');

      expect(selected.toSorted((a, b) => a.file.localeCompare(b.file))).toEqual(
        UI_FILES.map((file) => ({ file, projectName: 'e2e-ui' })),
      );
    },
  );

  test(
    '[basics/03 §2.3] no other script selects a browser test',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const root = await workspace(ctx.dir, FILES);

      const [unit, coverage, ...others] = await Promise.all(
        ['test', 'coverage', ...Object.keys(OTHERS)].map((script) => selectedBy(root, script)),
      );

      expect(others).toEqual(Object.values(OTHERS).map((file) => [file]));
      for (const files of [unit, coverage]) {
        expect(files?.length).toBeGreaterThan(0);
        expect(files?.filter(({ file }) => file.startsWith('tests/'))).toEqual([]);
      }
    },
  );

  test(
    '[basics/03 §2.3] `npm run build` type-checks a test in tests/e2e/ui',
    { timeout: TIMEOUT_MS },
    async ({ ctx }) => {
      const file = 'tests/e2e/ui/ui01-a.test.ts';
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
