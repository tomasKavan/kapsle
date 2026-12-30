import type { DriverKit } from '@kapsle/driver-kit';
import type { InstanceContext } from '@kapsle/module-sdk';

/** `$health` of the driver (05 §3, 16 §8): whether `owserver` answers. */
export class OnewireHealth {
  readonly #kit: DriverKit;
  readonly #log: InstanceContext['log'];
  #degraded = false;

  constructor(kit: DriverKit, log: InstanceContext['log']) {
    this.#kit = kit;
    this.#log = log;
  }

  /** The driver is `ok` until a scan fails. */
  start(): void {
    this.#kit.setHealth('ok');
  }

  /** @param detail why the driver is degraded; `undefined` when it is not */
  update(detail: string | undefined): void {
    // The first reason stays while degraded.
    if ((detail !== undefined) === this.#degraded) return;
    this.#degraded = detail !== undefined;
    if (detail === undefined) this.#log.info('owserver answers again');
    else this.#log.warn(detail);
    this.#kit.setHealth(detail === undefined ? 'ok' : 'degraded', detail);
  }
}
