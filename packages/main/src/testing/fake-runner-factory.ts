import type { DriverId, InstanceKind, ModuleDescriptor, Value } from '@kapsle/module-sdk';

import type { Placement } from '../placement.js';
import type { RunnerFactory } from '../runner-factory.js';
import type { Runner } from '../runner.js';
import { ScriptedRunner, type FakeRecordedCall, type FakeRunner } from './fake-runner.js';

/** One `spawn` of a `FakeRunnerFactory`. */
export interface FakeSpawn {
  readonly kind: InstanceKind;
  readonly id: string;
  readonly type: string;
  readonly placement: Placement;
  readonly links: readonly DriverId[];
}

/** A `RunnerFactory` with no instance behind its runners (02 §10.9). */
export class FakeRunnerFactory implements RunnerFactory {
  readonly #spawned: FakeSpawn[] = [];
  readonly #calls: (FakeRecordedCall & { readonly kind: InstanceKind; readonly id: string })[] = [];
  readonly #runners = new Map<string, FakeRunner>();

  /** In order. */
  get spawned(): readonly FakeSpawn[] {
    return this.#spawned;
  }

  /** The calls of every runner, in one order. */
  get calls(): readonly {
    readonly kind: InstanceKind;
    readonly id: string;
    readonly method: string;
    readonly args: readonly Value[];
  }[] {
    return this.#calls;
  }

  /** The runner of the latest `spawn` of `kind` and `id`; throws when there is none. */
  runner(kind: InstanceKind, id: string): FakeRunner {
    const runner = this.#runners.get(`${kind} ${id}`);
    if (runner === undefined) throw new Error(`no ${kind} "${id}" was spawned`);
    return runner;
  }

  spawn<Config>(
    _descriptor: ModuleDescriptor<Config>,
    kind: InstanceKind,
    id: string,
    type: string,
    placement: Placement,
    links: readonly DriverId[],
  ): Runner<Config> {
    const runner = new ScriptedRunner(kind, id, placement, (call) => {
      this.#calls.push({ kind, id, ...call });
    });
    this.#spawned.push({ kind, id, type, placement, links: [...links] });
    this.#runners.set(`${kind} ${id}`, runner);
    return runner;
  }
}
