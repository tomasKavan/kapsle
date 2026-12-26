import type { DriverId, InstanceKind, Value } from '@kapsle/module-sdk';

import type { Placement } from '../placement.js';
import { value } from '../runner-messages.js';
import type { Runner, RunnerState } from '../runner.js';

/** A call a `FakeRunner` got. */
export interface FakeRunnerCall {
  readonly method: 'configure' | 'start' | 'prepareReload' | 'commitReload' | 'relink' | 'stop';
  readonly args: readonly Value[];
}

/**
 * What a `FakeRunnerFactory` records; `setDaemonLogFile` and `setPrivateLinks` are in its list alone
 * (02 §10.9).
 */
export interface FakeRecordedCall {
  readonly method: FakeRunnerCall['method'] | 'setDaemonLogFile' | 'setPrivateLinks';
  readonly args: readonly Value[];
}

/** A `Runner` with no instance behind it, scripted by the test (02 §10.9). */
export interface FakeRunner<Config = Value> extends Runner<Config> {
  /** In order. */
  readonly calls: readonly FakeRunnerCall[];
  /** Calls of `method` stay pending until the returned function runs. */
  hold(method: Exclude<FakeRunnerCall['method'], 'relink'>): () => void;
  /** Calls of `method` reject with `error` from now on. */
  failAt(method: Exclude<FakeRunnerCall['method'], 'relink'>, error?: Error): void;
}

/** The `FakeRunner` a `FakeRunnerFactory` spawns. */
export class ScriptedRunner implements FakeRunner<unknown> {
  readonly #calls: FakeRunnerCall[] = [];
  readonly #held = new Map<string, Promise<void>>();
  readonly #failures = new Map<string, Error>();
  readonly #record: (call: FakeRecordedCall) => void;
  #state: RunnerState = 'not-started';

  constructor(
    readonly kind: InstanceKind,
    readonly id: string,
    readonly placement: Placement,
    record: (call: FakeRecordedCall) => void,
  ) {
    this.#record = record;
  }

  get state(): RunnerState {
    return this.#state;
  }

  get calls(): readonly FakeRunnerCall[] {
    return this.#calls;
  }

  hold(method: Exclude<FakeRunnerCall['method'], 'relink'>): () => void {
    let release = (): void => undefined;
    this.#held.set(
      method,
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    return () => {
      this.#held.delete(method);
      release();
    };
  }

  failAt(
    method: Exclude<FakeRunnerCall['method'], 'relink'>,
    error: Error = new Error(`${method} failed`),
  ): void {
    this.#failures.set(method, error);
  }

  configure(config: unknown): Promise<void> {
    return this.#call('configure', [config]);
  }

  async start(): Promise<void> {
    await this.#call('start', []);
    this.#state = 'running';
  }

  prepareReload(config: unknown, links: readonly DriverId[]): Promise<void> {
    return this.#call('prepareReload', [config, links]);
  }

  commitReload(config: unknown, links: readonly DriverId[]): Promise<void> {
    return this.#call('commitReload', [config, links]);
  }

  relink(links: readonly DriverId[], phase: 'prepare' | 'commit'): Promise<void> {
    return this.#call('relink', [links, phase]);
  }

  setDaemonLogFile(path: string | undefined): void {
    this.#record({ method: 'setDaemonLogFile', args: path === undefined ? [] : [path] });
  }

  setPrivateLinks(drivers: readonly DriverId[]): void {
    this.#record({ method: 'setPrivateLinks', args: [value.parse(drivers)] });
  }

  async stop(): Promise<void> {
    this.#state = 'stopping';
    await this.#call('stop', []);
    this.#state = 'stopped';
  }

  /** Records at once, so that the order is that of the calls, not of their ends. */
  async #call(method: FakeRunnerCall['method'], args: readonly unknown[]): Promise<void> {
    const call: FakeRunnerCall = { method, args: args.map((arg) => value.parse(arg)) };
    this.#calls.push(call);
    this.#record(call);
    await this.#held.get(method);
    const failure = this.#failures.get(method);
    if (failure !== undefined) {
      this.#state = 'failed';
      throw failure;
    }
  }
}
