/** Compiles as a user with plain `strict` does (basics/01 §3.1). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sh } from './shell.js';

const MODULES = fileURLToPath(new URL('../../../node_modules/', import.meta.url));

/**
 * Type-checks `file` and every declaration it reaches: `--strict` only, without
 * `exactOptionalPropertyTypes` and `skipLibCheck`. Returns what `tsc` prints, nothing when it
 * compiles; an error rejects with the messages.
 *
 * @param lib the library `tsc` loads; left out: its default, which has the DOM
 */
export const typeCheck = (file: string, cwd: string, lib?: string): Promise<string> =>
  sh(
    process.execPath,
    [
      path.join(MODULES, 'typescript/bin/tsc'),
      // the workspace has a `tsconfig.json`, whose options must not count
      ...['--ignoreConfig', '--noEmit', '--strict', '--pretty', 'false'],
      ...['--target', 'ES2023', '--module', 'NodeNext'],
      ...(lib === undefined ? [] : ['--lib', lib]),
      ...['--types', 'node', '--typeRoots', path.join(MODULES, '@types')],
      file,
    ],
    cwd,
  );
