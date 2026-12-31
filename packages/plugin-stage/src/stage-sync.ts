import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SystemClock, type Clock } from '@kapsle/module-sdk';
import { satisfies } from 'semver';

import { assembleRoots } from './assemble-roots.js';
import { builtFromPackages, type DeclaredPackages } from './built-from-packages.js';
import type { StageBusy } from './built-generation.js';
import { checkGeneration } from './check-generation.js';
import { checkInstalled } from './check-installed.js';
import { createNpmRunner } from './create-npm-runner.js';
import { isTarballSpec, readDeclaredTarball } from './declared-tarball.js';
import { readDirectPackages } from './direct-packages.js';
import type { NpmErrorKind } from './npm-error.js';
import type { NpmRunner, NpmRunOptions } from './npm-runner.js';
import { NPM_DEADLINE_MS, runNpm } from './run-npm.js';
import { sourceProblem } from './source-problem.js';
import type { StageDeps, StageTarget } from './stage-target.js';
import { writeStagedJson } from './staged-json.js';
import { withBuilding } from './with-building.js';
import { withLock } from './with-lock.js';

/** Our choice: two npm runs at their deadline (04 §9.3). */
const LOCK_WAIT_MS = 2 * NPM_DEADLINE_MS;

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
       * - `wrong-version`: another declared package lifted one out of its declared version or range.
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

type Refusal = Exclude<StageSyncResult, { readonly ok: true } | StageBusy>;

const refused = (kind: Refusal['kind'], message: string): Refusal => ({ ok: false, kind, message });

/**
 * Makes the daemon start with exactly `packages` (04 §9.5). It compares them with `next` when one is
 * staged and would be accepted, else with `current`. When they differ, or with `update`, it builds a
 * generation from an empty one, checks it and points `next` at it.
 *
 * It waits for the lock without blocking the event loop, at most 10 minutes: two npm runs (04 §9.3).
 * It compares only once it holds the lock.
 */
export async function stageSync(
  input: StageSyncInput,
  deps: StageSyncDeps = {},
): Promise<StageSyncResult> {
  const { stateDir, registry, packages, update = false } = input;
  const { npm = createNpmRunner(), clock = new SystemClock() } = deps;
  if (packages === undefined) {
    return refused('not-declared', 'the config has no `main.plugins.packages`');
  }
  const problem = await declaredProblem(packages);
  if (problem !== undefined) return refused('bad-source', problem);

  const build = (pluginsDir: string): Promise<StageSyncResult> =>
    withBuilding(
      pluginsDir,
      async ({ dir, stage }): Promise<StageSyncResult> => {
        const opts = { registry, deadlineMs: NPM_DEADLINE_MS };
        const run = await runNpm(pluginsDir, () => installDeclared(npm, packages, dir, opts));
        if (!run.ok) return run;
        const refusal =
          run.value ??
          (await versionRefusal(packages, dir)) ??
          (await inactiveRefusal(packages, dir, input));
        if (refusal !== undefined) return refusal;
        await stage();
        return { ok: true, outcome: 'staged' };
      },
      'empty',
    );
  return withLock(
    stateDir,
    async (pluginsDir): Promise<StageSyncResult> =>
      !update && (await isBuilt(packages, pluginsDir))
        ? { ok: true, outcome: 'unchanged' }
        : build(pluginsDir),
    { clock, limitMs: LOCK_WAIT_MS },
  );
}

/** Why one of `packages` must not reach npm; `undefined` when all may. */
async function declaredProblem(packages: DeclaredPackages): Promise<string | undefined> {
  for (const [name, spec] of Object.entries(packages)) {
    const isTarball = isTarballSpec(spec);
    const problem = sourceProblem({ npm: { name, ...(isTarball ? {} : { version: spec }) } });
    if (problem !== undefined) return `${name}: ${problem}`;
    if (!isTarball) continue;
    const tarball = await readDeclaredTarball(spec);
    if (!tarball.ok) return `${name}: ${tarball.reason}`;
  }
  return undefined;
}

/** Whether the daemon would start with a generation built from `packages`. */
async function isBuilt(packages: DeclaredPackages, pluginsDir: string): Promise<boolean> {
  const next = join(pluginsDir, 'next');
  const { ok } = await checkGeneration(next);
  return (await builtFromPackages(ok ? next : join(pluginsDir, 'current'), packages)).built;
}

/** Fills the empty generation in `dir`; stops at a tarball that holds another package. */
async function installDeclared(
  npm: NpmRunner,
  packages: DeclaredPackages,
  dir: string,
  opts: NpmRunOptions,
): Promise<Refusal | undefined> {
  const declared = Object.entries(packages);
  if (declared.length === 0) {
    // what npm leaves when the only package is removed (04 §9.2)
    const lock = { lockfileVersion: 3, requires: true, packages: {} };
    await writeFile(join(dir, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  }
  for (const [name, spec] of declared) {
    const installed = await npm.install(isTarballSpec(spec) ? spec : `${name}@${spec}`, dir, opts);
    if (installed.name !== name) {
      return refused('wrong-name', `${name}: ${spec} holds the package ${installed.name}`);
    }
  }
  await writeStagedJson(dir, packages);
  return undefined;
}

/** npm saves `^1.0.0` for `1.0.0`, so the install of a later package may lift an earlier one. */
async function versionRefusal(
  packages: DeclaredPackages,
  dir: string,
): Promise<Refusal | undefined> {
  const installed = new Map((await readDirectPackages(dir)).map((pkg) => [pkg.name, pkg.version]));
  for (const [name, spec] of Object.entries(packages)) {
    const version = installed.get(name);
    if (version === undefined || isTarballSpec(spec) || satisfies(version, spec)) continue;
    const message = `${name}: ${spec} is declared, but another package needs ${version}`;
    return refused('wrong-version', message);
  }
  return undefined;
}

/** Asked once all are installed: a package may `requires` a later one. */
async function inactiveRefusal(
  packages: DeclaredPackages,
  dir: string,
  { roots, stateDir, kapsleVersion }: StageTarget,
): Promise<Refusal | undefined> {
  const assembly = await assembleRoots({ roots, stateDir, generation: dir, kapsleVersion });
  for (const name of Object.keys(packages)) {
    const check = await checkInstalled({ dir, assembly }, name);
    if (check.status === 'active') continue;
    return refused('not-active', `${name} would be ${check.status}: ${check.detail}`);
  }
  return undefined;
}
