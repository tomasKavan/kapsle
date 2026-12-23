/**
 * Takes the lock of `<pluginsDir>/.lock` without waiting (04 §9.3). `release()` gives it back;
 * the OS does when the process dies.
 *
 * @returns `undefined` while someone else holds it
 */
export function tryLock(pluginsDir: string): { release(): void } | undefined {
  throw new Error(`NotImplemented: tryLock(${pluginsDir})`);
}
