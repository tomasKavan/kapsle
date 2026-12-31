import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import type { StageBusy } from './built-generation.js';
import { tryLock } from './lock.js';

/** Runs `change` on `<stateDir>/plugins`, created when missing, while holding its lock (04 §9.3). */
export async function withLock<T>(
  stateDir: string,
  change: (pluginsDir: string) => Promise<T>,
): Promise<T | StageBusy> {
  const pluginsDir = join(stateDir, 'plugins');
  await mkdir(pluginsDir, { recursive: true });
  const lock = tryLock(pluginsDir);
  if (lock === undefined) return { ok: false, kind: 'busy' };
  try {
    return await change(pluginsDir);
  } finally {
    lock.release();
  }
}
