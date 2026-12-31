import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { millis, type Clock } from '@kapsle/module-sdk';

import type { StageBusy } from './built-generation.js';
import { tryLock } from './lock.js';

/** How often a waiting caller tries the lock. Our choice: short against an npm run. */
const RETRY_MS = millis(1000);

/** How long a caller waits for the lock. */
export interface LockWait {
  readonly clock: Clock;
  readonly limitMs: number;
}

/**
 * Runs `change` on `<stateDir>/plugins`, created when missing, while holding its lock (04 §9.3).
 * Without `wait` a held lock is `busy` at once.
 */
export async function withLock<T>(
  stateDir: string,
  change: (pluginsDir: string) => Promise<T>,
  wait?: LockWait,
): Promise<T | StageBusy> {
  const pluginsDir = join(stateDir, 'plugins');
  await mkdir(pluginsDir, { recursive: true });
  const lock = wait === undefined ? tryLock(pluginsDir) : await waitForLock(pluginsDir, wait);
  if (lock === undefined) return { ok: false, kind: 'busy' };
  try {
    return await change(pluginsDir);
  } finally {
    lock.release();
  }
}

/** @returns `undefined` when someone else held it for the whole wait */
async function waitForLock(
  pluginsDir: string,
  { clock, limitMs }: LockWait,
): Promise<ReturnType<typeof tryLock>> {
  const due = clock.now() + limitMs;
  let lock = tryLock(pluginsDir);
  while (lock === undefined && clock.now() < due) {
    await clock.sleep(RETRY_MS);
    lock = tryLock(pluginsDir);
  }
  return lock;
}
