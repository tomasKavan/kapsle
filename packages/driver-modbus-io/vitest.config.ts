import { defineProject } from 'vitest/config';

// Tiers 1 and 2 only: colocated unit tests plus the generated, integration and golden suites.
// Anything else (tests/hardware, tests/soak, tests/acceptance) is opted into by CI,
// never run by `npm test`. See docs/dev/design/basics/03-Testing.md.
export default defineProject({
  test: {
    name: 'driver-modbus-io',
    include: ['src/**/*.test.ts', 'tests/{generated,integration,golden}/**/*.test.ts'],
    passWithNoTests: true,
  },
});
