import type { CallOutcome, ControlSnapshot } from '@kapsle/module-sdk';
import type { NpmRunner, PackageSource } from '@kapsle/plugin-stage';

import type { RunningPackages } from './open-packages.js';
import type { PackageReport } from './package-report.js';

export type InspectError = 'bad-source' | 'npm-failed' | 'busy';
export type InstallError =
  InspectError | 'plugins-locked' | 'not-active' | 'in-use' | 'integrity-mismatch';

export interface PackageMethodsDeps {
  /** Holds `plugins/` (04 §9.2). */
  readonly stateDir: string;
  /** The last snapshot `main` pushed. */
  readonly snapshot: () => ControlSnapshot;
  readonly running: RunningPackages;
  /** Told after `next` moved, so that subscribers of the reading see it. */
  readonly staged: () => void;
  /** Left out: the real npm. */
  readonly npm?: NpmRunner;
}

/** The package methods of 03 §2.4. */
export class PackageMethods {
  readonly #deps: PackageMethodsDeps;

  constructor(deps: PackageMethodsDeps) {
    this.#deps = deps;
  }

  /** The report of an install of `source`; stages nothing, and works when locked. */
  inspect(source: PackageSource): Promise<CallOutcome<PackageReport, InspectError>> {
    return this.#notImplemented('inspect', source);
  }

  /** Stages the package of `source`; a restart activates it. */
  install(source: PackageSource): Promise<CallOutcome<PackageReport, InstallError>> {
    return this.#notImplemented('install', source);
  }

  #notImplemented(method: string, source: PackageSource): Promise<never> {
    const what = 'npm' in source ? source.npm.name : 'a tarball';
    return Promise.reject(new Error(`NotImplemented: ${method} ${what} in ${this.#deps.stateDir}`));
  }
}
