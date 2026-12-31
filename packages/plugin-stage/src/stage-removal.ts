import type { BuiltGeneration, Decide, StageBusy, StageDone } from './built-generation.js';
import type { NpmErrorKind } from './npm-error.js';
import type { StageDeps, StageTarget } from './stage-target.js';

/** A removal. */
export interface StageRemovalInput extends StageTarget {
  readonly registry: string;
  readonly name: string;
  /** Left out: `stage`. */
  readonly decide?: Decide<BuiltGeneration>;
}

/** Every `ok: false` staged nothing and left `next` as it was. */
export type StageRemovalResult =
  | StageDone<BuiltGeneration>
  | StageBusy
  /** `unknown-package`: the generation to change has no such direct package; npm was not run. */
  | {
      readonly ok: false;
      readonly kind: 'unknown-package' | NpmErrorKind;
      readonly message: string;
    };

/**
 * Builds the next generation without the package and points `next` at it (04 §9.2). Another
 * package that drops out with it does not refuse the removal; `decide` sees it in the assembly.
 */
export function stageRemoval(
  input: StageRemovalInput,
  deps: StageDeps = {},
): Promise<StageRemovalResult> {
  return Promise.reject(new Error('NotImplemented: stageRemoval', { cause: { input, deps } }));
}
