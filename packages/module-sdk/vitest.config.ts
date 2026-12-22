import { fileURLToPath } from 'node:url';
import { defineProject } from 'vitest/config';

// Tiers 1 and 2 only: colocated unit tests plus the integration and golden suites.
// Anything else (tests/hardware, tests/soak, tests/acceptance) is opted into by CI,
// never run by `npm test`. See docs/dev/design/basics/03-Testing.md.
export default defineProject({
  resolve: {
    // CI tests without a build, so this import resolves to the source, not to `dist/`.
    alias: {
      '@kapsle/client': fileURLToPath(new URL('../client/src/index.ts', import.meta.url)),
    },
  },
  test: {
    name: 'module-sdk',
    include: ['src/**/*.test.ts', 'tests/{integration,golden}/**/*.test.ts'],
    passWithNoTests: true,
  },
});
