import type { StageBusy } from './built-generation.js';

/**
 * Removes the pointer `next` (03 §2.5); the next start deletes its generation. With nothing staged
 * there is nothing to do, which is no failure.
 */
export function discardNext(stateDir: string): Promise<{ readonly ok: true } | StageBusy> {
  return Promise.reject(new Error('NotImplemented: discardNext', { cause: stateDir }));
}
