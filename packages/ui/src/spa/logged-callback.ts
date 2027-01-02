import type { SpaLog } from './spa-log.js';

/**
 * `callback` of a plugin, made safe for its caller: what it throws goes to the log (34-02-03 §5), and
 * so does the rejection of an async one.
 *
 * @param what names it in the log: `a subscriber of inv1:power`
 */
export function loggedCallback<Args extends readonly unknown[]>(
  log: SpaLog,
  what: string,
  callback: (...args: Args) => unknown,
): (...args: Args) => void {
  const failed = (error: unknown): void => {
    log.error(`${what} threw`, error);
  };
  return (...args) => {
    try {
      const result = callback(...args);
      if (result instanceof Promise) result.catch(failed);
    } catch (error) {
      failed(error);
    }
  };
}
