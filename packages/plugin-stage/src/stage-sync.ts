import type { Clock } from '@kapsle/module-sdk';

import type { DeclaredPackages } from './built-from-packages.js';
import type { StageBusy } from './built-generation.js';
import type { NpmErrorKind } from './npm-error.js';
import type { StageDeps, StageTarget } from './stage-target.js';

/** What `kapsle plugins sync` works on. */
export interface StageSyncInput extends StageTarget {
  readonly registry: string;
  /** The user root's whole content; `undefined` when the config declares none (04 §9.5). */
  readonly packages: DeclaredPackages | undefined;
  /** Builds also when nothing differs, to pick up newer versions in a range. Left out: `false`. */
  readonly update?: boolean;
}

/** What a test of `stageSync` replaces; absent means the real one. */
export interface StageSyncDeps extends StageDeps {
  /** Paces the wait for the lock. */
  readonly clock?: Clock;
}

/** Every `ok: false` staged nothing and left `next` as it was. */
export type StageSyncResult =
  | { readonly ok: true; readonly outcome: 'staged' | 'unchanged' }
  /** Someone else held the lock for the whole wait. */
  | StageBusy
  | {
      readonly ok: false;
      /**
       * - `not-declared`: `packages` is missing; npm was not run.
       * - `bad-source`: a name or a spec outside the npm grammar, or a `file:` tarball that cannot be
       *   read; npm was not run.
       * - `wrong-name`: a tarball holds another package than its key says.
       * - `wrong-version`: another declared package lifted one that is declared with an exact version.
       * - `not-active`: a declared package would not be `active` after the start.
       */
      readonly kind:
        | 'not-declared'
        | 'bad-source'
        | 'wrong-name'
        | 'wrong-version'
        | 'not-active'
        | NpmErrorKind;
      /** Names the package, when it is about one; of npm, its own message. */
      readonly message: string;
    };

/**
 * Makes the daemon start with exactly `packages` (04 §9.5). It compares them with `next` when one is
 * staged and would be accepted, else with `current`. When they differ, or with `update`, it builds a
 * generation from an empty one, checks it and points `next` at it.
 *
 * It waits for the lock without blocking the event loop, at most 10 minutes: two npm runs (04 §9.3).
 * It compares only once it holds the lock.
 */
export function stageSync(
  input: StageSyncInput,
  deps: StageSyncDeps = {},
): Promise<StageSyncResult> {
  return Promise.reject(
    new Error(`NotImplemented: ${input.stateDir}, ${Object.keys(deps).join(', ')}`),
  );
}
