import type { CallOutcome, ControlSnapshot, InstanceKey } from '@kapsle/module-sdk';
import {
  assembleRoots,
  changePluginsJson,
  discardNext,
  stageInstall,
  stageRemoval,
  stageRollback,
  type BuiltGeneration,
  type BuiltInstall,
  type Decide,
  type NpmRunner,
  type PackageSource,
  type PluginsJsonPreview,
  type StageDecision,
  type StageDone,
  type StageInstallResult,
  type StageTarget,
} from '@kapsle/plugin-stage';

import { affectedEntries } from './affected-entries.js';
import { installReport } from './install-report.js';
import type { RunningPackages } from './open-packages.js';
import { packageChanges } from './package-changes.js';
import type { PackageReport } from './package-report.js';
import { refused, type Refused } from './refused.js';
import type { StagedChanges } from './staged-changes.js';

export type InspectError = 'bad-source' | 'npm-failed' | 'busy';
export type InstallError =
  InspectError | 'plugins-locked' | 'not-active' | 'in-use' | 'integrity-mismatch';
export type DiscardError = 'plugins-locked' | 'busy';
/** Of `enablePackage` and `disablePackage`. */
export type SwitchError = DiscardError | 'unknown-package' | 'builtin' | 'in-use';
export type RemoveError = SwitchError | 'system' | 'npm-failed';
export type RollbackPackagesError = DiscardError | 'no-previous' | 'in-use';

export interface PackageMethodsDeps {
  /** Holds `plugins/` (04 §9.2). */
  readonly stateDir: string;
  /** The last snapshot `main` pushed. */
  readonly snapshot: () => ControlSnapshot;
  readonly running: RunningPackages;
  /** Told after `next` or `plugins.json` changed, so that subscribers of the reading see it. */
  readonly staged: () => void;
  /** Left out: the real npm. */
  readonly npm?: NpmRunner;
}

/** What a change of the packages would do. */
interface Preview<R> {
  readonly report: R;
  /** Static entries that would lose the plugin of their `type`. */
  readonly inUse: readonly InstanceKey[];
}

/** Why no generation was built. */
type BuildFailure = Extract<StageInstallResult, { readonly ok: false; readonly message: string }>;

type Built =
  | { readonly ok: true; readonly preview: Preview<PackageReport> }
  | { readonly ok: false; readonly failure: BuildFailure | { readonly kind: 'busy' } };

/** What came of a removal or a rollback; `failure` is the answer of `plugin-stage`. */
type Changed<F> =
  | { readonly ok: true; readonly preview: Preview<StagedChanges> }
  | { readonly ok: false; readonly failure: F };

const busy = (): Refused<'busy'> => refused('busy', 'another change of the packages is running');

const inUseBy = (keys: readonly InstanceKey[]): Refused<'in-use'> =>
  refused('in-use', `static entries would lose their plugin: ${keys.join(', ')}`);

function buildRefused(
  failure: Extract<Built, { readonly ok: false }>['failure'],
): Refused<InspectError | 'integrity-mismatch'> {
  switch (failure.kind) {
    case 'busy':
      return busy();
    case 'timeout':
      // the deadline of npm, not the caller's (03 §2.5)
      return refused('npm-failed', failure.message);
    case 'bad-source':
    case 'integrity-mismatch':
    case 'npm-failed':
      return refused(failure.kind, failure.message);
  }
}

/** The same source for a preview, which shows the integrity instead of checking it (03 §2.4). */
function withoutIntegrity(source: PackageSource): PackageSource {
  if (!('npm' in source)) return source;
  const { name, version } = source.npm;
  return { npm: { name, ...(version !== undefined && { version }) } };
}

/** The package methods of 03 §2.4. */
export class PackageMethods {
  readonly #deps: PackageMethodsDeps;

  constructor(deps: PackageMethodsDeps) {
    this.#deps = deps;
  }

  /** The report of an install of `source`; stages nothing, and works when locked. */
  async inspect(source: PackageSource): Promise<CallOutcome<PackageReport, InspectError>> {
    const built = await this.#build(withoutIntegrity(source), () => 'discard');
    if (built.ok) return { ok: true, result: built.preview.report };
    const { domainErrorKind, detail } = buildRefused(built.failure);
    if (domainErrorKind === 'integrity-mismatch') {
      throw new Error('a preview has no integrity to check');
    }
    return refused(domainErrorKind, detail);
  }

  /** Stages the package of `source`; a restart activates it. */
  async install(source: PackageSource): Promise<CallOutcome<PackageReport, InstallError>> {
    const locked = this.#locked();
    if (locked !== undefined) return locked;
    const built = await this.#build(source, ({ inUse }) =>
      inUse.length === 0 ? 'stage' : 'discard',
    );
    if (!built.ok) return buildRefused(built.failure);
    const { report } = built.preview;
    if (report.status !== 'active') {
      const { name, version, status, detail = '' } = report;
      return refused('not-active', `${name}@${version} would be ${status}: ${detail}`, report);
    }
    return this.#answer(built.preview);
  }

  /** Stages the removal of the user package `name`, also when it is a copy of a built-in one. */
  async remove(name: string): Promise<CallOutcome<StagedChanges, RemoveError>> {
    const locked = this.#locked();
    if (locked !== undefined) return locked;
    const { npm, snapshot } = this.#deps;
    const { registry } = snapshot().plugins;
    const removed = await this.#change((decide) =>
      stageRemoval(
        { ...this.#target(), registry, name, decide },
        { ...(npm !== undefined && { npm }) },
      ),
    );
    if (removed.ok) return this.#answer(removed.preview);
    const { failure } = removed;
    switch (failure.kind) {
      case 'busy':
        return busy();
      case 'unknown-package':
        return this.#noUserPackage(name, failure.message);
      case 'timeout': // the deadline of npm, as for an install
      case 'npm-failed':
        return refused('npm-failed', failure.message);
    }
  }

  /** Takes `name` out of `plugins.json`, or puts it in; the next start follows it. */
  async switch(
    change: 'enable' | 'disable',
    name: string,
  ): Promise<CallOutcome<void, SwitchError>> {
    const locked = this.#locked();
    if (locked !== undefined) return locked;
    let inUse: readonly InstanceKey[] = [];
    const result = await changePluginsJson({
      ...this.#target(),
      change,
      name,
      decide: (preview) => {
        inUse = this.#inUseAfterSwitch(name, preview);
        return inUse.length === 0 ? 'write' : 'discard';
      },
    });
    if (result.ok) return this.#answer({ report: undefined, inUse });
    return result.kind === 'busy' ? busy() : refused(result.kind, result.message);
  }

  /** Removes `next`; with nothing staged there is nothing to do. */
  async discard(): Promise<CallOutcome<void, DiscardError>> {
    const locked = this.#locked();
    if (locked !== undefined) return locked;
    const result = await discardNext(this.#deps.stateDir);
    if (!result.ok) return busy();
    this.#deps.staged();
    return { ok: true, result: undefined };
  }

  /** Stages the previous generation, also over a staged one. */
  async rollback(): Promise<CallOutcome<StagedChanges, RollbackPackagesError>> {
    const locked = this.#locked();
    if (locked !== undefined) return locked;
    const result = await this.#change((decide) => stageRollback({ ...this.#target(), decide }));
    if (result.ok) return this.#answer(result.preview);
    return result.failure.kind === 'busy'
      ? busy()
      : refused('no-previous', 'there is no previous generation');
  }

  #locked(): Refused<'plugins-locked'> | undefined {
    if (!this.#deps.snapshot().plugins.locked) return undefined;
    return refused('plugins-locked', '`main.plugins.locked` is set');
  }

  #target(): StageTarget {
    const { stateDir, snapshot } = this.#deps;
    const { roots, kapsleVersion } = snapshot().plugins;
    return { stateDir, roots, kapsleVersion };
  }

  /** The answer to a change that was carried out, or refused for its `inUse`. */
  #answer<R>({ report, inUse }: Preview<R>): CallOutcome<R, 'in-use'> {
    if (inUse.length > 0) return inUseBy(inUse);
    this.#deps.staged();
    return { ok: true, result: report };
  }

  /** Builds the next generation; `decide` is not followed for a package that is not `active`. */
  async #build(
    source: PackageSource,
    decide: (preview: Preview<PackageReport>) => StageDecision,
  ): Promise<Built> {
    const { snapshot, npm } = this.#deps;
    const { registry } = snapshot().plugins;
    const made: { preview?: Preview<PackageReport> } = {};
    const result = await stageInstall(
      {
        ...this.#target(),
        registry,
        source,
        decide: async (built) => {
          // only now: its files are gone after the answer
          made.preview = await this.#preview(built);
          return decide(made.preview);
        },
      },
      { ...(npm !== undefined && { npm }) },
    );
    if (!result.ok && result.kind !== 'not-active') return { ok: false, failure: result };
    if (made.preview === undefined) throw new Error('a generation was built and not previewed');
    return { ok: true, preview: made.preview };
  }

  async #preview(built: BuiltInstall): Promise<Preview<PackageReport>> {
    const { running, snapshot } = this.#deps;
    const changes = await packageChanges(running.generation, built.dir);
    // taken after npm, which may run for minutes
    const now = snapshot();
    const { usedBy, inUse } = affectedEntries({
      running: running.assembly,
      after: built.assembly,
      snapshot: now,
      packages: new Set([built.installed.name]),
    });
    return { report: installReport({ built, snapshot: now, changes, usedBy }), inUse };
  }

  /** Runs a removal or a rollback; staged only when no static entry loses its plugin. */
  async #change<F extends { readonly ok: false }>(
    run: (decide: Decide<BuiltGeneration>) => Promise<StageDone<BuiltGeneration> | F>,
  ): Promise<Changed<F>> {
    const made: { preview?: Preview<StagedChanges> } = {};
    const result = await run(async (built) => {
      // only now: the files of a removal are gone after the answer
      made.preview = await this.#previewChange(built);
      return made.preview.inUse.length === 0 ? 'stage' : 'discard';
    });
    if (!result.ok) return { ok: false, failure: result };
    if (made.preview === undefined) throw new Error('a generation was built and not previewed');
    return { ok: true, preview: made.preview };
  }

  async #previewChange({ dir, assembly }: BuiltGeneration): Promise<Preview<StagedChanges>> {
    const { running, snapshot } = this.#deps;
    const changes = await packageChanges(running.generation, dir);
    const { usedBy, inUse } = affectedEntries({
      running: running.assembly,
      after: assembly,
      snapshot: snapshot(),
      packages: new Set(changes.map(({ name }) => name)),
    });
    return { report: { changes, usedBy }, inUse };
  }

  /** Checked with `next` and with `current`: a `discardStaged` brings `current` back (03 §2.5). */
  #inUseAfterSwitch(name: string, { current, next }: PluginsJsonPreview): readonly InstanceKey[] {
    const { running, snapshot } = this.#deps;
    const lost = [current, ...(next === undefined ? [] : [next])].flatMap(
      (after) =>
        affectedEntries({
          running: running.assembly,
          after,
          snapshot: snapshot(),
          packages: new Set([name]),
        }).inUse,
    );
    return [...new Set(lost)];
  }

  /** Why there is nothing to remove: the package is only in another root, or in none (03 §2.5). */
  async #noUserPackage(
    name: string,
    unknown: string,
  ): Promise<Refused<'builtin' | 'system' | 'unknown-package'>> {
    // assembled again: a Debian package may have come or gone since the start
    const { generation } = this.#deps.running;
    const { packages } = await assembleRoots({ ...this.#target(), generation });
    const isIn = (root: 'builtin' | 'system'): boolean =>
      packages.some((pkg) => pkg.name === name && pkg.source === root);
    if (isIn('builtin')) return refused('builtin', `package \`${name}\` is built in`);
    if (isIn('system')) return refused('system', `package \`${name}\` is a system package`);
    return refused('unknown-package', unknown);
  }
}
