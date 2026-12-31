import type { StageBusy } from './built-generation.js';
import { removeNext } from './generation-pointer.js';
import { withLock } from './with-lock.js';

/**
 * Removes the pointer `next` (03 §2.5); the next start deletes its generation. With nothing staged
 * there is nothing to do, which is no failure.
 */
export async function discardNext(stateDir: string): Promise<{ readonly ok: true } | StageBusy> {
  return withLock(stateDir, async (pluginsDir) => {
    await removeNext(pluginsDir);
    return { ok: true } as const;
  });
}
