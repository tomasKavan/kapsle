import type {
  ApplyResult,
  ControlSnapshot,
  DynamicFile,
  InstanceKey,
  Issue,
  MainControl,
  ReloadPlan,
  Value,
} from '@kapsle/module-sdk';

/** What `validate` answers. */
export type ValidateResult = { issues: Issue[]; plan: ReloadPlan };
/** What a test scripts for `validate`. */
export type ValidateReply = ValidateResult | ((c: DynamicFile) => ValidateResult);
/** What a test scripts for `apply`. */
export type ApplyReply =
  ApplyResult | ((c: DynamicFile, baseRevision: number) => ApplyResult | Promise<ApplyResult>);

/** One call the `main` driver made. */
export interface MainControlCall {
  readonly method: 'validate' | 'apply' | 'restart' | 'reload' | 'restartDaemon';
  readonly args: readonly Value[];
}

/** A scripted `MainControl` (03 §8.1): a test says what `main` answers. */
export class FakeMainControl implements MainControl {
  #snapshot: ControlSnapshot;
  readonly #listeners: ((s: ControlSnapshot) => void)[] = [];
  readonly #calls: MainControlCall[] = [];
  #validate: ValidateReply | undefined;
  #apply: ApplyReply | undefined;

  constructor(initial?: Partial<ControlSnapshot>) {
    this.#snapshot = {
      config: { mode: 'dynamic', revision: 0, drivers: {}, apis: {}, issues: [] },
      instances: [],
      plugins: {
        registry: 'https://registry.npmjs.org/',
        locked: false,
        roots: { builtin: '/builtin' },
        kapsleVersion: '0.0.0',
      },
      nested: {},
      ...initial,
    };
  }

  /** Every call of the driver, in order. */
  get calls(): readonly MainControlCall[] {
    return this.#calls;
  }

  snapshot(): ControlSnapshot {
    return this.#snapshot;
  }

  onChange(cb: (s: ControlSnapshot) => void): void {
    this.#listeners.push(cb);
  }

  /** The world changes; `onChange` fires. */
  set(patch: Partial<ControlSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener(this.#snapshot);
  }

  onValidate(reply: ValidateReply): void {
    this.#validate = reply;
  }

  /** A promise left pending is an apply that is running. */
  onApply(reply: ApplyReply): void {
    this.#apply = reply;
  }

  validate(candidate: DynamicFile): Promise<ValidateResult> {
    this.#calls.push({ method: 'validate', args: [candidate] });
    const reply = this.#validate;
    if (reply === undefined) throw new Error('FakeMainControl: no reply set for validate');
    return Promise.resolve(typeof reply === 'function' ? reply(candidate) : reply);
  }

  apply(candidate: DynamicFile, baseRevision: number): Promise<ApplyResult> {
    this.#calls.push({ method: 'apply', args: [candidate, baseRevision] });
    const reply = this.#apply;
    if (reply === undefined) throw new Error('FakeMainControl: no reply set for apply');
    return Promise.resolve(typeof reply === 'function' ? reply(candidate, baseRevision) : reply);
  }

  restart(key: InstanceKey): Promise<void> {
    return this.#done('restart', [key]);
  }

  reload(): Promise<void> {
    return this.#done('reload', []);
  }

  restartDaemon(): Promise<void> {
    return this.#done('restartDaemon', []);
  }

  #done(method: MainControlCall['method'], args: readonly Value[]): Promise<void> {
    this.#calls.push({ method, args });
    return Promise.resolve();
  }
}
