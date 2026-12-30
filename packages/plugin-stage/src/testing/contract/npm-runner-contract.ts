import { describe, it } from 'vitest';

import type { NpmRunner, NpmRunOptions } from '../../npm-runner.js';
import type { FakeNpmPackage } from '../fake-npm.js';

/** A runner, the registry it installs from, and an empty generation. */
export interface NpmRunnerHarness {
  readonly runner: NpmRunner;
  /** The generation, directly in a user root (04 §9.2). Nothing is installed in it yet. */
  readonly dir: string;
  /** For every call of `runner`; `registry` is the one `publish` fills. */
  readonly opts: NpmRunOptions;
  /**
   * Makes a version known to the registry. The last one published is `latest`. The `package.json`
   * in `files` names `name` and `version` too, because the real npm reads them there.
   */
  publish(pkg: Omit<FakeNpmPackage, 'integrity'>): void | Promise<void>;
  /** The bytes of a tarball `runner` can install; the registry does not know it. */
  pack(pkg: Pick<FakeNpmPackage, 'name' | 'version' | 'files'>): Uint8Array | Promise<Uint8Array>;
}

/**
 * What every `NpmRunner` promises (04 §11).
 *
 * @param make a new harness for each case; it cleans up with `onTestFinished`
 */
export function npmRunnerContract(make: () => NpmRunnerHarness | Promise<NpmRunnerHarness>): void {
  describe('[04 §11] npmRunnerContract', () => {
    it('[04 §11] has its cases', async () => {
      await make();
      throw new Error('NotImplemented: npmRunnerContract');
    });
  });
}
