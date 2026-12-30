import { defineProject, type UserWorkspaceConfig } from 'vitest/config';

/** The targets of the `packages` workflow (basics/07 §1). */
export type PackagesTarget = 'debian-12' | 'debian-13' | 'npm-linux' | 'npm-macos';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Read it with `inject('packagesTarget')`. */
    readonly packagesTarget: PackagesTarget;
  }
}

function packagesTarget(): PackagesTarget {
  // eslint-disable-next-line no-restricted-syntax -- the config module of this test project
  const name = process.env['KAPSLE_PACKAGES_TARGET'] ?? '';
  switch (name) {
    case 'debian-12':
    case 'debian-13':
    case 'npm-linux':
    case 'npm-macos':
      return name;
    // Unset or empty, as on a developer's machine: the npm target of this host.
    case '':
      return process.platform === 'darwin' ? 'npm-macos' : 'npm-linux';
    default:
      throw new Error(`unknown KAPSLE_PACKAGES_TARGET: ${name}`);
  }
}

/** Package tests: docs/dev/design/basics/03-Testing.md §1.2.9. */
const project: UserWorkspaceConfig = defineProject({
  test: {
    name: 'e2e-packages',
    include: ['**/*.test.ts'],
    // every file builds the workspace and writes `dist/`
    fileParallelism: false,
    provide: { packagesTarget: packagesTarget() },
  },
});

export default project;
