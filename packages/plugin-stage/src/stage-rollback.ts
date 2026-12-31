import { assembleRoots } from './assemble-roots.js';
import type { BuiltGeneration, Decide, StageBusy, StageDone } from './built-generation.js';
import { moveNext, readPointer } from './generation-pointer.js';
import type { StageTarget } from './stage-target.js';
import { withLock } from './with-lock.js';

/** A rollback. */
export interface StageRollbackInput extends StageTarget {
  /** Left out: `stage`. `discard` leaves `next` as it was; `previous` is never deleted. */
  readonly decide?: Decide<BuiltGeneration>;
}

/** Every `ok: false` changed nothing. */
export type StageRollbackResult =
  StageDone<BuiltGeneration> | StageBusy | { readonly ok: false; readonly kind: 'no-previous' };

/** Points `next` at the generation of `previous`, also when another one is staged (04 §9.2). */
export async function stageRollback(input: StageRollbackInput): Promise<StageRollbackResult> {
  const { stateDir, roots, kapsleVersion, decide = () => 'stage' } = input;
  return withLock(stateDir, async (pluginsDir): Promise<StageRollbackResult> => {
    const dir = await readPointer(pluginsDir, 'previous');
    if (dir === undefined) return { ok: false, kind: 'no-previous' };
    const assembly = await assembleRoots({ roots, stateDir, generation: dir, kapsleVersion });
    const built: BuiltGeneration = Object.freeze({ dir, assembly });
    if ((await decide(built)) === 'discard') return { ok: true, outcome: 'discarded', built };
    await moveNext(pluginsDir, dir);
    return { ok: true, outcome: 'staged', built };
  });
}
