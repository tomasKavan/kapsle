import type { CallOutcome, ControlSnapshot, InstanceKey } from '@kapsle/module-sdk';
import {
  stageInstall,
  type BuiltInstall,
  type NpmRunner,
  type PackageSource,
  type StageDecision,
  type StageInstallResult,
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

/** What an install would do. */
interface Preview {
  readonly report: PackageReport;
  /** Static entries that would lose the plugin of their `type`. */
  readonly inUse: readonly InstanceKey[];
}

/** Why no generation was built. */
type BuildFailure = Extract<StageInstallResult, { readonly ok: false; readonly message: string }>;

type Built =
  | { readonly ok: true; readonly preview: Preview }
  | { readonly ok: false; readonly failure: BuildFailure | { readonly kind: 'busy' } };

function buildRefused(
  failure: Extract<Built, { readonly ok: false }>['failure'],
): Refused<InspectError | 'integrity-mismatch'> {
  switch (failure.kind) {
    case 'busy':
      return refused('busy', 'another change of the packages is running');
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
    if (this.#deps.snapshot().plugins.locked) {
      return refused('plugins-locked', '`main.plugins.locked` is set');
    }
    const built = await this.#build(source, ({ inUse }) =>
      inUse.length === 0 ? 'stage' : 'discard',
    );
    if (!built.ok) return buildRefused(built.failure);
    const { report, inUse } = built.preview;
    if (report.status !== 'active') {
      const { name, version, status, detail = '' } = report;
      return refused('not-active', `${name}@${version} would be ${status}: ${detail}`, report);
    }
    if (inUse.length > 0) {
      return refused('in-use', `static entries would lose their plugin: ${inUse.join(', ')}`);
    }
    this.#deps.staged();
    return { ok: true, result: report };
  }

  /** Stages the removal of the user package `name`, also when it is a copy of a built-in one. */
  remove(name: string): Promise<CallOutcome<StagedChanges, RemoveError>> {
    return Promise.reject(new Error(`NotImplemented: removePackage ${name}`));
  }

  /** Takes `name` out of `plugins.json`, or puts it in; the next start follows it. */
  switch(change: 'enable' | 'disable', name: string): Promise<CallOutcome<void, SwitchError>> {
    return Promise.reject(new Error(`NotImplemented: ${change}Package ${name}`));
  }

  /** Removes `next`; with nothing staged there is nothing to do. */
  discard(): Promise<CallOutcome<void, DiscardError>> {
    return Promise.reject(new Error('NotImplemented: discardStaged'));
  }

  /** Stages the previous generation, also over a staged one. */
  rollback(): Promise<CallOutcome<StagedChanges, RollbackPackagesError>> {
    return Promise.reject(new Error('NotImplemented: rollbackPackages'));
  }

  /** Builds the next generation; `decide` is not followed for a package that is not `active`. */
  async #build(source: PackageSource, decide: (preview: Preview) => StageDecision): Promise<Built> {
    const { stateDir, snapshot, npm } = this.#deps;
    const { roots, kapsleVersion, registry } = snapshot().plugins;
    const made: { preview?: Preview } = {};
    const result = await stageInstall(
      {
        stateDir,
        roots,
        kapsleVersion,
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

  async #preview(built: BuiltInstall): Promise<Preview> {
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
}
