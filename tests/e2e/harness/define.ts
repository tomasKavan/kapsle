import type { TestAPI } from 'vitest';

import type { E2eContext } from './context.js';

/** What names one E2E case file. */
export interface E2eConfig {
  readonly id: string;
  readonly title: string;
  readonly description: string;
}

/** Vitest's `test`, with `ctx`: a new {@link E2eContext} per test, disposed after it. */
export type E2eTest = TestAPI<{ ctx: E2eContext }>;

/** Builds the config of an E2E case file. */
export function makeConfig(config: E2eConfig): E2eConfig {
  throw new Error('NotImplemented', { cause: config });
}

/** Declares the suite `config.title`; `body` declares its tests with the `test` it gets. */
export function e2e(config: E2eConfig, body: (test: E2eTest) => void): void {
  throw new Error('NotImplemented', { cause: [config, body] });
}
