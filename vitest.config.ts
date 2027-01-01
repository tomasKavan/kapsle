import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

const PACKAGES_DIR = fileURLToPath(new URL('./packages/', import.meta.url));

/**
 * Tests read another workspace package from its source, not from `dist/`: they need no build and
 * cannot run against a stale one.
 */
const SOURCE_ALIAS = [
  { find: /^@kapsle\/([^/]+)$/, replacement: `${PACKAGES_DIR}$1/src/index.ts` },
  { find: /^@kapsle\/([^/]+)\/vite$/, replacement: `${PACKAGES_DIR}$1/src/vite/index.ts` },
  { find: /^@kapsle\/([^/]+)\/testing$/, replacement: `${PACKAGES_DIR}$1/src/testing/index.ts` },
  {
    find: /^@kapsle\/([^/]+)\/testing\/contract$/,
    replacement: `${PACKAGES_DIR}$1/src/testing/contract/index.ts`,
  },
];

/**
 * Per-module branch-coverage floors from docs/dev/design/basics/03-Testing.md. A floor is off until
 * the PR that lands the first module its glob names adds the glob to `ENFORCED_FLOORS`: a floor that
 * fails on an empty package teaches everyone to pass `--no-coverage`.
 */
const COVERAGE_FLOORS = {
  // hw-definitions address computation: cannot be validated against hardware for
  // the cases that matter most (known permanent gaps).
  '**/packages/hw-definitions/src/**': { branches: 100, lines: 100 },
  // modbus framing, correlation, timing.
  '**/packages/modbus-kit/src/**': { branches: 95 },
  // messaging: envelope codecs, introspection schemas. Everything crossing the
  // driver↔API boundary is parsed here, and nothing downstream re-checks (RCD-10).
  '**/packages/module-sdk/src/**': { branches: 95 },
  // driver-kit: the scan loop, reading state and staleness, shared by every driver.
  '**/packages/driver-kit/src/**': { branches: 90 },
  // device decode and lifecycle, per concrete driver.
  '**/packages/driver-onboard/src/**': { branches: 90 },
  '**/packages/driver-modbus-io/src/**': { branches: 90 },
  // main: config parse and resource-exclusivity validation. Its failure modes are
  // exactly finding 2.7's, so the branches that matter are the rejection paths.
  '**/packages/main/src/**': { branches: 90 },
};

const ENFORCED_FLOORS: readonly (keyof typeof COVERAGE_FLOORS)[] = [
  '**/packages/hw-definitions/src/**',
  '**/packages/modbus-kit/src/**',
  '**/packages/module-sdk/src/**',
  '**/packages/driver-kit/src/**',
  '**/packages/driver-modbus-io/src/**',
  '**/packages/main/src/**',
];

/**
 * Runs the rig files in the order of the name (test-rig/02 §4); Vitest puts failed, slow and large
 * files first. It is here because a project cannot have a sequencer of its own.
 */
class RigFilesByName extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const isOfRig = ({ project }: TestSpecification): boolean => project.name === 'e2e-rig';
    const others = await super.sort(files.filter((file) => !isOfRig(file)));
    const byName = files.filter(isOfRig).sort((a, b) => (a.moduleId < b.moduleId ? -1 : 1));
    return [...others, ...byName];
  }
}

export default defineConfig({
  test: {
    sequence: { sequencer: RigFilesByName },
    // One project per package (each packages/*/vitest.config.ts names its tiers), and the E2E
    // simulator, rig, browser and package tests, which `npm test` and `npm run coverage` leave out.
    projects: [
      ...readdirSync(PACKAGES_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map(({ name }) => ({
          extends: `./packages/${name}/vitest.config.ts`,
          root: `./packages/${name}`,
          resolve: { alias: SOURCE_ALIAS },
        })),
      {
        extends: './tests/e2e/vitest.config.ts',
        root: './tests/e2e',
        resolve: { alias: SOURCE_ALIAS },
      },
      {
        extends: './tests/e2e/rig/vitest.config.ts',
        root: './tests/e2e/rig',
        resolve: { alias: SOURCE_ALIAS },
      },
      {
        extends: './tests/e2e/ui/vitest.config.ts',
        root: './tests/e2e/ui',
        resolve: { alias: SOURCE_ALIAS },
      },
      // No source alias: the package tests install built tarballs.
      {
        extends: './tests/e2e/packages/vitest.config.ts',
        root: './tests/e2e/packages',
      },
    ],
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.test-d.ts'],
      thresholds: Object.fromEntries(ENFORCED_FLOORS.map((glob) => [glob, COVERAGE_FLOORS[glob]])),
    },
  },
});
