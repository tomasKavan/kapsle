import { messageId, reservedTails, Values } from '@kapsle/module-sdk';
import type { InstanceContext, Request, Response } from '@kapsle/module-sdk';

import type { DaliBusHealth } from './dali-bus-health.js';

type State = 'ok' | 'degraded' | 'offline';

/** 18 §7.2: what each state of a bus means for the driver. */
const OF_BUS: Record<DaliBusHealth['state'], State> = {
  online: 'ok',
  unknown: 'degraded',
  probing: 'degraded',
  degraded: 'degraded',
  offline: 'offline',
};

function worst(buses: readonly DaliBusHealth[]): State {
  const states = new Set(buses.map((bus) => OF_BUS[bus.state]));
  if (states.has('offline')) return 'offline';
  return states.has('degraded') ? 'degraded' : 'ok';
}

/** `$health` of the driver (05 §3): the worst of its buses. */
export class DriverHealth {
  readonly #ctx: InstanceContext;
  readonly #buses: () => readonly DaliBusHealth[];
  #state: State;
  #since: Date;

  constructor(ctx: InstanceContext, buses: () => readonly DaliBusHealth[]) {
    this.#ctx = ctx;
    this.#buses = buses;
    this.#state = worst(buses());
    this.#since = ctx.calendar.now();
  }

  /** Call when a bus changed its health: emits if the driver's state changed with it. */
  update(): void {
    const state = worst(this.#buses());
    if (state === this.#state) return;
    this.#state = state;
    this.#since = this.#ctx.calendar.now();
    this.#ctx.messaging.emit(reservedTails.health, this.#value());
  }

  /** The answer to a `GET` of `$health`. */
  answer(req: Request): Response {
    const id = messageId(`re:${req.id}`);
    return { v: 1, id, re: req.id, ok: true, body: this.#value() };
  }

  #value() {
    return { state: this.#state, since: Values.timestamp().codec.encode(this.#since) };
  }
}
