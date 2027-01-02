/** A copy of the workspace with E2E tests of its own, to test the projects of Vitest themselves. */
import { cp, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { sh } from './shell.js';

export const REPO: string = fileURLToPath(new URL('../../../', import.meta.url));
export const TSC: string = path.join(REPO, 'node_modules/typescript/bin/tsc');
const VITEST = path.join(REPO, 'node_modules/vitest/vitest.mjs');

const COPIED = [
  'package.json',
  'tsconfig.base.json',
  'vitest.config.ts',
  'tests/e2e/tsconfig.json',
  'tests/e2e/vitest.config.ts',
  'tests/e2e/packages/vitest.config.ts',
  'tests/e2e/rig/vitest.config.ts',
  'tests/e2e/ui/vitest.config.ts',
  'tests/e2e/harness',
];

/** A test file that passes. */
export const EMPTY_TEST = "import { test } from 'vitest';\ntest('empty', () => undefined);\n";

/** Links each entry of a directory of the repository, so that the copy can add its own. */
async function linkEntries(root: string, dir: string): Promise<void> {
  await mkdir(path.join(root, dir), { recursive: true });
  const names = await readdir(path.join(REPO, dir));
  await Promise.all(
    names
      // the cache of Vitest: the copy has its own results of the last run
      .filter((name) => name !== '.vite')
      .map((name) => symlink(path.join(REPO, dir, name), path.join(root, dir, name))),
  );
}

/** The configuration of the repository, with `files` as its E2E tests. @returns its root */
export async function workspace(
  dir: string,
  files: Readonly<Record<string, string>>,
): Promise<string> {
  const root = path.join(dir, 'workspace');
  await mkdir(root);
  for (const file of COPIED) {
    await cp(path.join(REPO, file), path.join(root, file), { recursive: true });
  }
  await linkEntries(root, 'node_modules');
  await symlink(path.join(REPO, 'packages'), path.join(root, 'packages'));
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  return root;
}

const manifest = z.looseObject({ scripts: z.record(z.string(), z.string()) });
const listed = z.array(z.looseObject({ file: z.string(), projectName: z.string() }));

export interface SelectedFile {
  /** From the root of the copy. */
  readonly file: string;
  readonly projectName: string;
}

/** The files a script of `package.json` would run, by Vitest itself. */
export async function selectedBy(root: string, script: string): Promise<readonly SelectedFile[]> {
  const { scripts } = manifest.parse(
    JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')),
  );
  const [program, ...args] = (scripts[script] ?? '')
    .split(' ')
    .map((word) => word.replaceAll("'", ''));
  if (program !== 'vitest') throw new Error(`the script ${script} does not run vitest`);
  const options = args.filter((arg) => arg !== 'run');
  const json = path.join(root, `${script.replace(':', '-')}.json`);
  await sh(process.execPath, [VITEST, 'list', '--filesOnly', `--json=${json}`, ...options], root);
  return listed
    .parse(JSON.parse(await readFile(json, 'utf8')))
    .map(({ file, projectName }) => ({ file: path.relative(root, file), projectName }));
}
