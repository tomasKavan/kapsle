import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** SQLite's primary result code, the low byte of `errcode` (sqlite.org/rescode.html). */
const SQLITE_BUSY = 5;

function isBusy(error: unknown): boolean {
  return (
    error instanceof Error &&
    'errcode' in error &&
    typeof error.errcode === 'number' &&
    (error.errcode & 0xff) === SQLITE_BUSY
  );
}

/**
 * Takes the lock of `<pluginsDir>/.lock` without waiting (04 §9.3). `release()` gives it back;
 * the OS does when the process dies.
 *
 * @returns `undefined` while someone else holds it
 */
export function tryLock(pluginsDir: string): { release(): void } | undefined {
  const db = new DatabaseSync(join(pluginsDir, '.lock'));
  try {
    db.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    db.close();
    if (isBusy(error)) return undefined;
    throw error;
  }
  // closing rolls the transaction back
  return {
    release: () => {
      db.close();
    },
  };
}
