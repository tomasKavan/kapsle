import { assembleRoots } from './assemble-roots.js';
import type { BuiltGeneration, Decide, StageBusy, StageDone } from './built-generation.js';
import { createNpmRunner } from './create-npm-runner.js';
import { readDirectPackages } from './direct-packages.js';
import type { NpmErrorKind } from './npm-error.js';
import { NPM_DEADLINE_MS, runNpm } from './run-npm.js';
import type { StageDeps, StageTarget } from './stage-target.js';
import { writeStagedJson } from './staged-json.js';
import { withBuilding } from './with-building.js';
import { withLock } from './with-lock.js';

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
export async function stageRemoval(
  input: StageRemovalInput,
  deps: StageDeps = {},
): Promise<StageRemovalResult> {
  const { stateDir, roots, kapsleVersion, registry, name, decide = () => 'stage' } = input;
  const { npm = createNpmRunner() } = deps;

  return withLock(stateDir, (pluginsDir) =>
    withBuilding(pluginsDir, async ({ dir, stage }): Promise<StageRemovalResult> => {
      const run = await runNpm(pluginsDir, async () => {
        const direct = await readDirectPackages(dir);
        // npm answers the removal of an unknown package with success
        if (!direct.some((pkg) => pkg.name === name)) return 'unknown';
        await npm.remove(name, dir, { registry, deadlineMs: NPM_DEADLINE_MS });
        await writeStagedJson(dir);
        return 'removed';
      });
      if (!run.ok) return run;
      if (run.value === 'unknown') {
        const message = `no user package ${JSON.stringify(name)} is installed`;
        return { ok: false, kind: 'unknown-package', message };
      }

      const assembly = await assembleRoots({ roots, stateDir, generation: dir, kapsleVersion });
      const built: BuiltGeneration = Object.freeze({ dir, assembly });
      if ((await decide(built)) === 'discard') return { ok: true, outcome: 'discarded', built };
      await stage();
      return { ok: true, outcome: 'staged', built };
    }),
  );
}
