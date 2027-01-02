import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

/**
 * A `Shell` that draws nothing: a notification goes to the log. Nobody can answer, so `confirm` is
 * `false` and `askProof` is `null`.
 */
export function createLogShell(log: SpaLog): Shell {
  throw new Error(`NotImplemented: createLogShell over ${typeof log}`);
}
