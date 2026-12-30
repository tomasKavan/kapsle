import { isAbsolute, join } from 'node:path';

/** The database file the driver opens: a relative `path` is taken from `ctx.stateDir` (10 §6). */
export function databasePath(path: string, stateDir: string): string {
  return isAbsolute(path) ? path : join(stateDir, path);
}
