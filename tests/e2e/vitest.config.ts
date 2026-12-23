import { defineProject } from 'vitest/config';

/** Tier 2, simulator: docs/dev/design/basics/03-Testing.md §1.2. */
export default defineProject({
  test: {
    name: 'e2e-sim',
    include: ['sim/**/*.test.ts'],
  },
});
