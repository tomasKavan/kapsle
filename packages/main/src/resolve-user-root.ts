import { join } from 'node:path';

import { checkGeneration } from './check-generation.js';

/**
 * The user root the daemon will start with: that of `next` when one is staged and would be
 * accepted, else that of `current` (basics/01 §3.4). Changes nothing on disk.
 *
 * @returns `<stateDir>/plugins/next/node_modules` or `<stateDir>/plugins/current/node_modules`,
 * also when the latter does not exist
 */
export async function resolveUserRoot(stateDir: string): Promise<string> {
  const pluginsDir = join(stateDir, 'plugins');
  const { ok } = await checkGeneration(join(pluginsDir, 'next'));
  return join(pluginsDir, ok ? 'next' : 'current', 'node_modules');
}
