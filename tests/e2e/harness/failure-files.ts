/** What the failed browser cases of the last run left (basics/03 §2.3). */
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Not in git. CI uploads it. */
export const FAILURES_DIR: string = fileURLToPath(new URL('../ui-failures/', import.meta.url));

/** A file name may have 255 bytes; the rest is for a number and the extension. */
const MAX_NAME = 200;

/** Removes the files of the run before. */
export function clearFailures(): Promise<void> {
  return rm(FAILURES_DIR, { recursive: true, force: true });
}

/**
 * The path of the files of one case, without an extension.
 *
 * @param testFile the path of the test file
 * @param fullName the names of the case and its suites; the profile is one of them
 */
export function failureFile(testFile: string, fullName: string): string {
  const name = `${path.basename(testFile, '.test.ts')}-${fullName}`
    .replace(/[^A-Za-z0-9]+/g, '-')
    .slice(0, MAX_NAME)
    .replace(/-$/, '');
  return path.join(FAILURES_DIR, name);
}
