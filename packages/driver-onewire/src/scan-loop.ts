import {
  scheduleRepeating,
  type InstanceContext,
  type Millis,
  type RepeatingTask,
} from '@kapsle/module-sdk';

import type { AdoptedDevices } from './adopted-devices.js';
import type { OwserverClient } from './owserver-client.js';
import { owserverRomId } from './owserver-rom-id.js';
import type { ScannedDevice } from './scanned-device.js';
import type { ScannedEndpoint } from './scanned-endpoint.js';

/** What a scan loop works with. */
export interface ScanLoopOptions {
  readonly client: OwserverClient;
  readonly adopted: AdoptedDevices;
  /** `scan.intervalMs`, the floor of the period. */
  readonly intervalMs: Millis;
  /** How long one read is waited for. */
  readonly timeoutMs: Millis;
}

type Due = readonly (readonly [attribute: string, endpoint: ScannedEndpoint])[];

/** Reads the enabled endpoints of the adopted devices into their caches, one at a time (16 §7). */
export class ScanLoop {
  readonly #ctx: InstanceContext;
  readonly #options: ScanLoopOptions;
  /** Reads `owserver` has not answered, also those given up on; none is asked for twice. */
  readonly #inFlight = new Set<string>();
  #task: RepeatingTask | undefined;
  /** Ends the wait for the current read. */
  #waiting: AbortController | undefined;
  #cycles = 0;
  /** The `#scanSet` last warned of. */
  #warned: string | undefined;
  #stopped = false;

  constructor(ctx: InstanceContext, options: ScanLoopOptions) {
    this.#ctx = ctx;
    this.#options = options;
  }

  start(): void {
    const { intervalMs } = this.#options;
    this.#task = scheduleRepeating(this.#ctx.clock, intervalMs, 'skip', () => this.#run());
  }

  /** Leaves nothing pending on the clock. */
  stop(): void {
    this.#stopped = true;
    this.#task?.stop();
    this.#waiting?.abort();
  }

  /** A scan that does not fit is followed by the next at once: the interval gets that long. */
  async #run(): Promise<void> {
    const { clock } = this.#ctx;
    let took: number;
    do {
      const begun = clock.now();
      const scanSet = await this.#scan();
      took = clock.now() - begun;
      this.#warnOfOverrun(took, scanSet);
    } while (!this.#stopped && took >= this.#options.intervalMs);
  }

  /** One cycle; answers the `#scanSet` it began with, whatever is stored meanwhile. */
  async #scan(): Promise<string> {
    this.#cycles += 1;
    const scanSet = this.#scanSet();
    for (const [device, due] of this.#due()) await this.#scanDevice(device, due);
    return scanSet;
  }

  /** The endpoints of this cycle; `scanFactor` divides it (16 §7). */
  #due(): readonly (readonly [ScannedDevice, Due])[] {
    return this.#options.adopted.scanned().map((device) => {
      const due = [...device.endpoints].filter(
        ([attribute]) => this.#cycles % this.#scanFactor(device.romId, attribute) === 0,
      );
      return [device, due] as const;
    });
  }

  /** The bound endpoints of all devices with their `scanFactor`, due or not, as one key. */
  #scanSet(): string {
    const endpoints = this.#options.adopted
      .scanned()
      .flatMap(({ romId, endpoints }) =>
        [...endpoints.keys()].map(
          (attribute) => `${romId}/${attribute}/${String(this.#scanFactor(romId, attribute))}`,
        ),
      );
    return endpoints.sort().join();
  }

  #scanFactor(romId: string, attribute: string): number {
    return this.#options.adopted.record(romId)?.endpoints?.[attribute]?.scanFactor ?? 1;
  }

  async #scanDevice(device: ScannedDevice, due: Due): Promise<void> {
    let tried = false;
    let answered = false;
    for (const [attribute, endpoint] of due) {
      // Unbound while an earlier read was waited for.
      if (device.endpoints.get(attribute) !== endpoint) continue;
      const value = await this.#read(device.romId, attribute);
      if (this.#stopped) return;
      if (device.endpoints.get(attribute) !== endpoint) continue;
      tried = true;
      if (value === undefined) {
        endpoint.markStale();
      } else {
        answered = true;
        device.answered(endpoint, value, this.#ctx.calendar.now());
      }
    }
    if (tried && !answered) device.failed();
  }

  /** `undefined` for a read that failed, is not answered in time or is still in flight. */
  async #read(romId: string, attribute: string): Promise<number | undefined> {
    const key = `${romId}/${attribute}`;
    if (this.#inFlight.has(key)) return undefined;
    this.#inFlight.add(key);
    const answer = this.#ask(romId, attribute).finally(() => this.#inFlight.delete(key));
    const waiting = new AbortController();
    this.#waiting = waiting;
    const late = this.#ctx.clock.sleep(this.#options.timeoutMs, waiting.signal).then(
      () => undefined,
      // Aborted: the answer came first, or the loop stopped.
      () => undefined,
    );
    try {
      return await Promise.race([answer, late]);
    } finally {
      waiting.abort();
    }
  }

  async #ask(romId: string, attribute: string): Promise<number | undefined> {
    try {
      const value = await this.#options.client.read(owserverRomId(romId), attribute);
      if (typeof value === 'number') return value;
      this.#ctx.log.debug('a reading is not a number', { romId, attribute });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      this.#ctx.log.debug('a read failed', { romId, attribute, why });
    }
    return undefined;
  }

  /**
   * At most once per `scanSet`, not once per cycle (16 §7): cycle durations vary with `scanFactor`
   * and read times, so they do not tell a new overrun from a known one.
   */
  #warnOfOverrun(took: number, scanSet: string): void {
    const { intervalMs } = this.#options;
    if (took <= intervalMs || scanSet === this.#warned) return;
    this.#warned = scanSet;
    this.#ctx.log.warn('the reads do not fit the scan interval', {
      requestedMs: intervalMs,
      effectiveMs: Math.ceil(took / 1000) * 1000,
    });
  }
}
