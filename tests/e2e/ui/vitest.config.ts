import { defineProject, type UserWorkspaceConfig } from 'vitest/config';

/** Our own choices, not measured: generous upper bounds for a daemon and a browser to start. */
const TEST_TIMEOUT_MS = 60_000;
/** A failed case writes its trace in a hook. */
const HOOK_TIMEOUT_MS = 60_000;
/** For `expect.poll`: a click goes through the daemon to the simulated unit and back. */
const POLL = { timeout: 10_000, interval: 50 };

/** Tier 2, browser: docs/dev/design/basics/03-Testing.md §2.3. */
const project: UserWorkspaceConfig = defineProject({
  test: {
    name: 'e2e-ui',
    include: ['**/*.test.ts'],
    globalSetup: ['../harness/ui-global-setup.ts'],
    testTimeout: TEST_TIMEOUT_MS,
    hookTimeout: HOOK_TIMEOUT_MS,
    expect: { poll: POLL },
  },
});

export default project;
