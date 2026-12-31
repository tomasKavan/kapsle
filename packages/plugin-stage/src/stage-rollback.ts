import type { BuiltGeneration, Decide, StageBusy, StageDone } from './built-generation.js';
import type { StageTarget } from './stage-target.js';

/** A rollback. */
export interface StageRollbackInput extends StageTarget {
  /** Left out: `stage`. `discard` leaves `next` as it was; `previous` is never deleted. */
  readonly decide?: Decide<BuiltGeneration>;
}

/** Every `ok: false` changed nothing. */
export type StageRollbackResult =
  StageDone<BuiltGeneration> | StageBusy | { readonly ok: false; readonly kind: 'no-previous' };

/** Points `next` at the generation of `previous`, also when another one is staged (04 §9.2). */
export function stageRollback(input: StageRollbackInput): Promise<StageRollbackResult> {
  return Promise.reject(new Error('NotImplemented: stageRollback', { cause: input }));
}
