import type {
  ApplyResult,
  CallOutcome,
  ConfigReading,
  ControlSnapshot,
  InstanceContext,
  Issue,
  MainControl,
} from '@kapsle/module-sdk';

import { changedCandidate, keptCandidate, type Candidate } from './candidate.js';
import type { Changeset } from './changeset.js';
import type { KeptFile } from './kept-file.js';
import type { Packages } from './open-packages.js';
import { probe } from './probe.js';
import { listRevisions, readRevision } from './revision-copies.js';
import type { RevisionInfo } from './revision-info.js';

export type Validation = Awaited<ReturnType<MainControl['validate']>>;
export type WriteError = 'static-config' | 'conflict' | 'busy';

type Refused<E extends string> = Extract<CallOutcome<never, E>, { readonly ok: false }>;

function refused<E extends string>(kind: E, detail: string): Refused<E> {
  return { ok: false, kind: 'domain-error', domainErrorKind: kind, detail };
}

const staticConfig = () => refused('static-config', 'the config is static');

const unknownRevision = (revision: number) =>
  refused('unknown-revision', `revision ${String(revision)} is not kept`);

/** Whether the last reload `main` told of still runs. */
export function isReloading({ reload }: ConfigReading): boolean {
  return reload?.phase === 'prepare' || reload?.phase === 'commit';
}

/** `busy` or `conflict` as `main` found it: an error for the caller, never an issue (03 §3.1). */
function raceOf(result: ApplyResult): 'busy' | 'conflict' | undefined {
  if (result.outcome !== 'invalid' || result.issues.length !== 1) return undefined;
  const [issue] = result.issues;
  if (issue?.code !== 'rule' || issue.path.length > 0) return undefined;
  return issue.rule === 'busy' || issue.rule === 'conflict' ? issue.rule : undefined;
}

/** What is to be written, with what the driver itself found wrong in it. */
type Prepared = { readonly candidate: Candidate; readonly issues: readonly Issue[] };

/** The config methods of 03 §2.4. */
export class ConfigMethods {
  readonly #ctx: InstanceContext;
  readonly #control: MainControl;
  readonly #snapshot: () => ControlSnapshot;
  readonly #resolved: Packages['resolved'];
  #applying = false;

  constructor(
    ctx: InstanceContext,
    control: MainControl,
    snapshot: () => ControlSnapshot,
    resolved: Packages['resolved'],
  ) {
    this.#ctx = ctx;
    this.#control = control;
    this.#snapshot = snapshot;
    this.#resolved = resolved;
  }

  async validate(changes: Changeset): Promise<CallOutcome<Validation, 'static-config'>> {
    const reading = this.#reading();
    if (reading.mode === 'static') return staticConfig();
    const { candidate, issues } = await this.#probed(reading, changedCandidate(reading, changes));
    if (issues.length > 0) return { ok: true, result: { issues: [...issues], plan: {} } };
    const file = { revision: reading.revision, ...candidate };
    return { ok: true, result: await this.#control.validate(file) };
  }

  apply(changes: Changeset): Promise<CallOutcome<ApplyResult, WriteError>> {
    return this.#write(changes.baseRevision, (reading) =>
      Promise.resolve({ ok: true, result: changedCandidate(reading, changes) }),
    );
  }

  rollback(
    revision: number,
    baseRevision: number,
  ): Promise<CallOutcome<ApplyResult, WriteError | 'unknown-revision'>> {
    return this.#write(baseRevision, async (reading) => {
      const kept = await this.#kept(revision);
      if (kept === undefined) return unknownRevision(revision);
      return { ok: true, result: { candidate: keptCandidate(reading, kept), issues: [] } };
    });
  }

  async revisions(): Promise<CallOutcome<readonly RevisionInfo[], 'static-config'>> {
    if (this.#reading().mode === 'static') return staticConfig();
    const { unmoved } = this.#snapshot();
    return { ok: true, result: await listRevisions(this.#ctx.stateDir, unmoved) };
  }

  async revision(
    revision: number,
  ): Promise<CallOutcome<KeptFile, 'static-config' | 'unknown-revision'>> {
    if (this.#reading().mode === 'static') return staticConfig();
    const kept = await this.#kept(revision);
    return kept === undefined ? unknownRevision(revision) : { ok: true, result: kept };
  }

  #reading(): ConfigReading {
    return this.#snapshot().config;
  }

  #kept(revision: number): Promise<KeptFile | undefined> {
    return readRevision(this.#ctx.stateDir, revision, this.#snapshot().unmoved);
  }

  async #probed(reading: ConfigReading, { candidate, issues }: Prepared): Promise<Prepared> {
    const { plugins, clock } = this.#ctx;
    const found = await probe({ plugins, clock, resolved: this.#resolved }, reading, candidate);
    return { candidate, issues: [...issues, ...found] };
  }

  /** The flow of 03 §3.1, one at a time. */
  async #write<E extends string>(
    baseRevision: number,
    prepare: (reading: ConfigReading) => Promise<CallOutcome<Prepared, E>>,
  ): Promise<CallOutcome<ApplyResult, E | WriteError>> {
    const reading = this.#reading();
    if (reading.mode === 'static') return staticConfig();
    if (this.#applying || isReloading(reading)) {
      return refused('busy', 'an apply or a reload is running');
    }
    if (baseRevision !== reading.revision) {
      return refused('conflict', `the config is at revision ${String(reading.revision)}`);
    }
    this.#applying = true;
    try {
      const prepared = await prepare(reading);
      if (!prepared.ok) return prepared;
      const { candidate, issues } = await this.#probed(reading, prepared.result);
      if (issues.length > 0) return { ok: true, result: { outcome: 'invalid', issues } };
      const file = { revision: reading.revision, ...candidate };
      const result = await this.#control.apply(file, baseRevision);
      const race = raceOf(result);
      return race === undefined ? { ok: true, result } : refused(race, `main answered ${race}`);
    } finally {
      this.#applying = false;
    }
  }
}
