import { assembleRoots } from './assemble-roots.js';
import type { BuiltInstall, Decide, StageBusy, StageDone } from './built-generation.js';
import { checkInstalled } from './check-installed.js';
import { createNpmRunner } from './create-npm-runner.js';
import { installSource } from './install-source.js';
import type { NpmErrorKind } from './npm-error.js';
import type { PackageSource } from './package-source.js';
import { NPM_DEADLINE_MS, runNpm } from './run-npm.js';
import { sourceProblem } from './source-problem.js';
import type { StageDeps, StageTarget } from './stage-target.js';
import { writeStagedJson } from './staged-json.js';
import { withBuilding } from './with-building.js';
import { withLock } from './with-lock.js';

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
export async function stageInstall(
  input: StageInstallInput,
  deps: StageDeps = {},
): Promise<StageInstallResult> {
  const { stateDir, roots, kapsleVersion, registry, source, decide = () => 'stage' } = input;
  const { npm = createNpmRunner() } = deps;
  const problem = sourceProblem(source);
  if (problem !== undefined) return { ok: false, kind: 'bad-source', message: problem };

  return withLock(stateDir, (pluginsDir) =>
    withBuilding(pluginsDir, async ({ dir, stage }): Promise<StageInstallResult> => {
      const run = await runNpm(pluginsDir, async () => {
        const opts = { registry, deadlineMs: NPM_DEADLINE_MS };
        const pkg = await installSource(npm, source, dir, opts);
        await writeStagedJson(dir);
        return pkg;
      });
      if (!run.ok) return run;
      const installed = run.value;

      const expected = 'npm' in source ? source.npm.integrity : undefined;
      if (expected !== undefined && expected !== installed.integrity) {
        const { name, version, integrity } = installed;
        const message = `${name}@${version} has the integrity ${integrity}, not ${expected}`;
        return { ok: false, kind: 'integrity-mismatch', message };
      }

      const assembly = await assembleRoots({ roots, stateDir, generation: dir, kapsleVersion });
      const check = await checkInstalled({ dir, assembly }, installed.name);
      const built: BuiltInstall = Object.freeze({ dir, assembly, installed, check });
      const decision = await decide(built);
      if (check.status !== 'active') return { ok: false, kind: 'not-active', built };
      if (decision === 'discard') return { ok: true, outcome: 'discarded', built };
      await stage();
      return { ok: true, outcome: 'staged', built };
    }),
  );
}
