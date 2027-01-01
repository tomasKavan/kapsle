import { defineProject, type UserWorkspaceConfig } from 'vitest/config';

declare module 'vitest' {
  export interface ProvidedContext {
    /** `KAPSLE_RIG_DUT` as given, empty when unset; `getRig()` checks it. */
    readonly rigDut: string;
  }
}

/** Our own choice, not measured: a generous upper bound (test-rig/02 §4). */
const TEST_TIMEOUT_MS = 5 * 60_000;

/** Tier 3, hardware rig: docs/dev/design/basics/03-Testing.md §1.3. */
const project: UserWorkspaceConfig = defineProject({
  test: {
    name: 'e2e-rig',
    include: ['**/*.test.ts'],
    setupFiles: ['../harness/rig-setup.ts'],
    // there is one rig
    fileParallelism: false,
    testTimeout: TEST_TIMEOUT_MS,
    hookTimeout: TEST_TIMEOUT_MS,
    // eslint-disable-next-line no-restricted-syntax -- the config module of this test project
    provide: { rigDut: process.env['KAPSLE_RIG_DUT'] ?? '' },
  },
});

export default project;
