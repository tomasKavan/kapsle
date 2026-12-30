import { defineProject } from 'vitest/config';

// Tiers 1 and 2 only: colocated unit tests plus the integration and golden suites.
// Anything else (tests/hardware, tests/soak, tests/acceptance) is opted into by CI,
// never run by `npm test`. See docs/dev/design/basics/03-Testing.md.
export default defineProject({
  test: {
    name: 'hw-definitions',
    include: ['src/**/*.test.ts', 'tests/{integration,golden}/**/*.test.ts'],
    passWithNoTests: true,
    typecheck: {
      enabled: true,
      include: ['src/**/*.test-d.ts'],
      tsconfig: './tsconfig.typecheck.json',
    },
  },
});
