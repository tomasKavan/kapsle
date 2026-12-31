import type { BuiltInstall, Decide, StageBusy, StageDone } from './built-generation.js';
import type { NpmErrorKind } from './npm-error.js';
import type { PackageSource } from './package-source.js';
import type { StageDeps, StageTarget } from './stage-target.js';

/** An install or an update. */
export interface StageInstallInput extends StageTarget {
  readonly registry: string;
  readonly source: PackageSource;
  /**
   * Left out: `stage`. It is asked for a package that is not `active` too, because only now its
   * files are there to report; such a package is not staged, whatever the answer.
   */
  readonly decide?: Decide<BuiltInstall>;
}

/** Every `ok: false` staged nothing and left `next` as it was. */
export type StageInstallResult =
  | StageDone<BuiltInstall>
  | StageBusy
  | {
      readonly ok: false;
      /**
       * `bad-source`: a `name` or `version` outside the npm grammar; npm was not run.
       * `integrity-mismatch`: npm installed other bytes than `source` expects.
       */
      readonly kind: 'bad-source' | 'integrity-mismatch' | NpmErrorKind;
      readonly message: string;
    }
  /** `built.check` says why. */
  | { readonly ok: false; readonly kind: 'not-active'; readonly built: BuiltInstall };

/**
 * Builds the next generation with the package of `source`, checks it and points `next` at it
 * (04 §9.2, §9.3). It does not wait for the lock.
 */
export function stageInstall(
  input: StageInstallInput,
  deps: StageDeps = {},
): Promise<StageInstallResult> {
  return Promise.reject(new Error('NotImplemented: stageInstall', { cause: { input, deps } }));
}
