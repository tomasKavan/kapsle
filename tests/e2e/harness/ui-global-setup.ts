/** Runs once before the browser tests (basics/03 §2.3). */
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { clearFailures } from './failure-files.js';

const SPA = fileURLToPath(new URL('../../../packages/ui/dist/spa/index.html', import.meta.url));

export default async function setup(): Promise<void> {
  await clearFailures();
  try {
    await access(SPA);
  } catch (error) {
    throw new Error('the SPA is not built: run `npm run build` first', { cause: error });
  }
}
