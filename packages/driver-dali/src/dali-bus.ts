import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { BoundDevice, CallOutcome, GroupId, Tail } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliBusHealth } from './dali-bus-health.js';
import type { DaliController } from './dali-controller.js';
import { DALI_RAW, type DaliRaw } from './dali-raw.js';
import type { DaliBusTransaction, DaliFrame } from './frame-model.js';
import { DaliQueue } from './queue.js';

/** One bus of the driver: its controller, its queue and `bus.<i>.raw` (18 §8). */
export class DaliBus {
  readonly index: number;
  readonly controller: DaliController;
  readonly #queue: DaliQueue;
  #last: DaliBusTransaction | undefined;
  #raw: BoundDevice<DaliRaw['fields']> | undefined;

  /** @param healthChanged runs after each health report of the controller */
  constructor(index: number, controller: DaliController, healthChanged: () => void) {
    this.index = index;
    this.controller = controller;
    this.#queue = new DaliQueue(controller);
    controller.onHealth((health: DaliBusHealth) => {
      this.#raw?.fields.health?.emit(health);
      healthChanged();
    });
    controller.onTraffic((transaction) => {
      this.#last = transaction;
      this.#raw?.fields.traffic?.emit(transaction);
    });
  }

  bind(kit: DriverKit, at: Tail, group: GroupId): void {
    this.#raw = kit.bindDevice(
      at,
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

  async #send(frame: DaliFrame): Promise<CallOutcome<DaliBusTransaction, DaliBusExceptionKind>> {
    const [outcome] = await this.#queue.run([frame], 'set');
    if (outcome === undefined) throw new Error('the queue gave no outcome for a frame');
    return outcome;
  }
}
