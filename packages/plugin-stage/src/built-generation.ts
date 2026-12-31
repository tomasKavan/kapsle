import type { PackageStatus } from '@kapsle/module-sdk';

import type { RootsAssembly } from './assemble-roots.js';
import type { InstalledPackage } from './npm-runner.js';

/** A whole generation that `next` does not point at yet. */
export interface BuiltGeneration {
  /**
   * Its directory, with `package-lock.json` and `node_modules`. It and every `root` in `assembly`
   * are there only until `decide` has answered: then the directory is renamed or deleted.
   */
  readonly dir: string;
  /** What the daemon would assemble with it (04 §9.3). */
  readonly assembly: RootsAssembly;
}

/** What the checks before staging made of the package to install (04 §9.3). */
export type InstallCheck =
  | { readonly status: 'active' }
  | { readonly status: Exclude<PackageStatus, 'active'>; readonly detail: string };

/** A generation built for an install. */
export interface BuiltInstall extends BuiltGeneration {
  readonly installed: InstalledPackage;
  /**
   * Holds for the installed package instead of its entry in `assembly`, which does not know the
   * dependency rule and does not list a package without a `kapsle` key.
   */
  readonly check: InstallCheck;
}

/**
 * The caller's last word, asked under the lock before `next` moves. `discard` stages nothing: a
 * preview, or a change that is `in-use` (03 §2.5). When it throws, nothing is staged either.
 */
export type Decide<B extends BuiltGeneration> = (
  built: B,
) => StageDecision | Promise<StageDecision>;

/** The answer of a `Decide`. */
export type StageDecision = 'stage' | 'discard';

/** A change that was carried out as decided. */
export interface StageDone<B extends BuiltGeneration> {
  readonly ok: true;
  readonly outcome: 'staged' | 'discarded';
  readonly built: B;
}

/** Someone else holds the lock; nothing was changed (04 §9.5). */
export interface StageBusy {
  readonly ok: false;
  readonly kind: 'busy';
}
