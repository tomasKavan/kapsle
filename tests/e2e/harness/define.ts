import { describe, test, type TestAPI } from 'vitest';

import { createE2eContext, type E2eContext } from './context.js';

/** What names one E2E case file. */
export interface E2eConfig {
  readonly id: string;
  readonly title: string;
  readonly description: string;
}

/** Vitest's `test`, with `ctx`: a new {@link E2eContext} per test, disposed after it. */
export type E2eTest = TestAPI<{ ctx: E2eContext }>;

const e2eTest: E2eTest = test.extend<{ ctx: E2eContext }>({
  // Vitest reads what a fixture depends on from this pattern, so it must be written.
  ctx: async ({ onTestFinished }, use) => {
    const ctx = await createE2eContext();
    // Not after `use`: that runs before the test's `onTestFinished` hooks, which stop what may
    // still write here. These hooks run last registered first, so this one runs after them.
    onTestFinished(() => ctx.dispose());
    await use(ctx);
  },
});

/** Builds the config of an E2E case file. */
export function makeConfig(config: E2eConfig): E2eConfig {
  return Object.freeze({ ...config });
}

/** Declares the suite `config.title`; `body` declares its tests with the `test` it gets. */
export function e2e(config: E2eConfig, body: (test: E2eTest) => void): void {
  describe(config.title, () => {
    body(e2eTest);
  });
}
