import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import { extendTail, groupId, tail } from '@kapsle/module-sdk';
import type { BoundDevice, CallOutcome, Clock, Logger } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliBusHealth } from './dali-bus-health.js';
import type { DaliController } from './dali-controller.js';
import type { DaliPriority } from './dali-priority.js';
import { DALI_RAW, type DaliRaw } from './dali-raw.js';
import type { DaliBusTransaction, DaliFrame } from './frame-model.js';
import type { GearRecord, GearRecords } from './gear-records.js';
import { Gear, type SendEntry, type StoredValues } from './gear.js';
import { DaliQueue, type EntryFrames, type EntrySettled } from './queue.js';
import { StatusPoll } from './status-poll.js';
import { tappedChange, type TappedTarget } from './tapped-change.js';

export interface DaliBusDeps {
  readonly clock: Clock;
  readonly log: Logger;
  readonly records: GearRecords;
  /** Runs after each health report of the controller. */
  readonly healthChanged: () => void;
}

/** One bus of the driver: its controller, its queue, `bus.<i>.raw` (18 §8) and its gears. */
export class DaliBus {
  readonly index: number;
  readonly controller: DaliController;
  readonly #deps: DaliBusDeps;
  readonly #queue: DaliQueue;
  readonly #gears = new Map<number, Gear>();
  readonly #poll: StatusPoll;
  readonly #halted = new AbortController();
  /** The DTR of the gears, as last seen on the bus. */
  #dtr: number | undefined;
  #last: DaliBusTransaction | undefined;
  #raw: BoundDevice<DaliRaw['fields']> | undefined;

  constructor(index: number, controller: DaliController, deps: DaliBusDeps) {
    this.index = index;
    this.controller = controller;
    this.#deps = deps;
    this.#queue = new DaliQueue(controller);
    this.#poll = new StatusPoll(() => this.#gears.values(), deps.log);
    controller.onHealth((health: DaliBusHealth) => {
      this.#raw?.fields.health?.emit(health);
      deps.healthChanged();
    });
    controller.onTraffic((transaction) => {
      this.#last = transaction;
      this.#raw?.fields.traffic?.emit(transaction);
      this.#tap(transaction.forward);
    });
  }

  /** `bus.<i>`, the root of the tails and groups of this bus (18 §7). */
  get root(): string {
    return `bus.${String(this.index)}`;
  }

  /** Aborted by `halt`. */
  get halted(): AbortSignal {
    return this.#halted.signal;
  }

  /** Sends `frames` as one entry of the queue of this bus (18 §3.1). */
  run(
    frames: EntryFrames,
    priority: DaliPriority,
    settled?: EntrySettled,
  ): Promise<readonly CallOutcome<DaliBusTransaction, DaliBusExceptionKind>[]> {
    return this.#queue.run(frames, priority, settled);
  }

  /** Defines the groups of the bus and binds `bus.<i>.raw`. */
  bind(kit: DriverKit): void {
    const group = groupId(this.root);
    kit.defineGroup(group, { label: { en: `Bus ${String(this.index)}` } });
    kit.defineGroup(groupId(`${this.root}/gear`), { label: { en: 'Gear' }, parent: group });
    kit.defineGroup(groupId(`${this.root}/group`), { label: { en: 'Groups' }, parent: group });
    this.#raw = kit.bindDevice(
      tail(this.root, 'raw'),
      DALI_RAW,
      {
        send: { onCall: (frame: DaliFrame) => this.#send(frame) },
        traffic: {
          onGet: () => {
            if (this.#last !== undefined) return this.#last;
            throw new driverKit.SourceUnreachable('no transaction observed yet');
          },
        },
        health: { onGet: () => this.controller.health() },
      },
      { group },
    );
  }

  /**
   * Binds `bus.<i>.gear.<n>`; on a bound gear it changes the label only.
   *
   * @returns the gear when it was not bound before
   */
  saveGear(kit: DriverKit, shortAddr: number, record: GearRecord): Gear | undefined {
    const bound = this.#gears.get(shortAddr);
    if (bound !== undefined) {
      bound.bind(kit, record.label);
      return undefined;
    }
    const at = extendTail(tail(this.root, 'gear'), String(shortAddr));
    const send: SendEntry = (frames, priority, settled) => this.run(frames, priority, settled);
    const store = (values: StoredValues) =>
      this.#deps.records.update(this.index, shortAddr, values);
    const { clock, log } = this.#deps;
    const group = groupId(`${this.root}/gear`);
    const gear = new Gear(at, group, shortAddr, record, { clock, log, send, store });
    this.#gears.set(shortAddr, gear);
    gear.bind(kit, record.label);
    return gear;
  }

  removeGear(kit: DriverKit, shortAddr: number): void {
    this.#gears.get(shortAddr)?.unbind(kit);
    this.#gears.delete(shortAddr);
  }

  /** Pushes the record of a saved gear to the new hardware at its address (18 §11); not awaited. */
  gearReplaced(shortAddr: number): void {
    this.#gears
      .get(shortAddr)
      ?.restoreReplaced()
      .catch((error: unknown) => {
        this.#deps.log.error('the push to a replaced gear failed', error);
      });
  }

  /** Starts the startup reconciliation of the bound gears and the `status` poll. */
  start(): void {
    this.#restore([...this.#gears.values()]).catch((error: unknown) => {
      this.#deps.log.error('the start-up of the gears failed', error);
    });
    this.#poll.start(this.#deps.clock);
  }

  /** Ends the poll, the ramps and the waits of commissioning. */
  halt(): void {
    this.#halted.abort();
    this.#poll.stop();
    for (const gear of this.#gears.values()) gear.halt();
  }

  /** One gear at a time: all at once would fill the queue (18 §3.1). */
  async #restore(gears: readonly Gear[]): Promise<void> {
    for (const gear of gears) await gear.restore();
  }

  async #send(frame: DaliFrame): Promise<CallOutcome<DaliBusTransaction, DaliBusExceptionKind>> {
    const [outcome] = await this.#queue.run([frame], 'set');
    if (outcome === undefined) throw new Error('the queue gave no outcome for a frame');
    return outcome;
  }

  /** Freshens the cache from a transaction on this bus, whoever sent it (18 §10). */
  #tap(frame: DaliFrame): void {
    const change = tappedChange(frame);
    if (change === undefined) return;
    if (change.kind === 'dtr') {
      this.#dtr = change.value;
    } else if (change.kind === 'level') {
      for (const gear of this.#named(change.target)) gear.levelSeen(change.intensity);
    } else if (change.kind === 'group') {
      for (const gear of this.#named(change.target)) gear.groupSeen(change);
    } else if (this.#dtr !== undefined) {
      for (const gear of this.#named(change.target)) gear.settingSeen(change.setting, this.#dtr);
    }
  }

  #named(target: TappedTarget): readonly Gear[] {
    if (target === 'all') return [...this.#gears.values()];
    const gear = this.#gears.get(target);
    return gear === undefined ? [] : [gear];
  }
}
