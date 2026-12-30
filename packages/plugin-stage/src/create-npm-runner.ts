import type { Clock } from '@kapsle/module-sdk';

import type { NpmHost } from './npm-host.js';
import type { NpmRunner } from './npm-runner.js';

/** What a test replaces in the real `NpmRunner` (basics/03 §1.1.6); absent means the real one. */
export interface NpmRunnerDeps {
  readonly host?: NpmHost;
  /** Measures the deadline. */
  readonly clock?: Clock;
}

/** The `NpmRunner` that spawns the `npm` of the running Node (04 §9.3). */
export function createNpmRunner(deps: NpmRunnerDeps = {}): NpmRunner {
  const notImplemented = (call: string): Promise<never> =>
    Promise.reject(
      new Error(`NotImplemented: NpmRunner.${call}, deps: ${Object.keys(deps).join(', ')}`),
    );
  return {
    install: () => notImplemented('install'),
    remove: () => notImplemented('remove'),
  };
}
