import { notImplemented } from './not-implemented.js';
import type { SpaLog } from './spa-log.js';

/**
 * `callback` of a plugin, made safe for its caller: what it throws goes to the log (34-02-03 §5).
 *
 * @param what names it in the log: `a subscriber of inv1:power`
 */
export function loggedCallback<Args extends readonly unknown[]>(
  log: SpaLog,
  what: string,
  callback: (...args: Args) => void,
): (...args: Args) => void {
  return notImplemented('loggedCallback', log, what, callback);
}
