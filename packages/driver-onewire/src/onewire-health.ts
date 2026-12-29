import { messageId, reservedTails, Values } from '@kapsle/module-sdk';
import type { InstanceContext, Request, Response } from '@kapsle/module-sdk';

/** `$health` of the driver (05 §3, 16 §8): whether `owserver` answers. */
export class OnewireHealth {
  readonly #ctx: InstanceContext;
  #detail: string | undefined;
  #since: Date;

  constructor(ctx: InstanceContext) {
    this.#ctx = ctx;
    this.#since = ctx.calendar.now();
  }

  /** @param detail why the driver is degraded; `undefined` when it is not */
  update(detail: string | undefined): void {
    // The first reason stays while degraded: one change of state, one emit.
    if ((detail === undefined) === (this.#detail === undefined)) return;
    this.#detail = detail;
    this.#since = this.#ctx.calendar.now();
    if (detail === undefined) this.#ctx.log.info('owserver answers again');
    else this.#ctx.log.warn(detail);
    this.#ctx.messaging.emit(reservedTails.health, this.#value());
  }

  /** The answer to a `GET` of `$health`. */
  answer(req: Request): Response {
    const id = messageId(`re:${req.id}`);
    return { v: 1, id, re: req.id, ok: true, body: this.#value() };
  }

  #value() {
    const since = Values.timestamp().codec.encode(this.#since);
    return this.#detail === undefined
      ? { state: 'ok', since }
      : { state: 'degraded', since, detail: this.#detail };
  }
}
