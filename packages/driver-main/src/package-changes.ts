import type { PackageChange } from './package-report.js';

/**
 * Every package that differs between two generations, dependencies too (03 §2.5).
 *
 * @param running - the directory of the generation that runs; it need not exist
 * @param staged - the directory of the generation the restart would activate
 */
export function packageChanges(running: string, staged: string): Promise<readonly PackageChange[]> {
  return Promise.reject(new Error(`NotImplemented: packageChanges ${running} ${staged}`));
}
