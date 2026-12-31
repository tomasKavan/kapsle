import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { NpmError, type NpmErrorKind } from './npm-error.js';

/** 04 §9.3: an install takes at most 5 minutes. */
export const NPM_DEADLINE_MS: number = 5 * 60 * 1000;

/** What came of `runNpm`. */
export type NpmOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly kind: NpmErrorKind; readonly message: string };

/** Runs `work`, turns its `NpmError` into a value and empties the cache of npm (04 §9.3). */
export async function runNpm<T>(
  pluginsDir: string,
  work: () => Promise<T>,
): Promise<NpmOutcome<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (!(error instanceof NpmError)) throw error;
    return { ok: false, kind: error.kind, message: error.message };
  } finally {
    await rm(join(pluginsDir, '.cache'), { recursive: true, force: true });
  }
}
