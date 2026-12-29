import { SourceUnreachable, type DriverKit } from '@kapsle/driver-kit';
import type { Logger, Tail } from '@kapsle/module-sdk';

import type { Reading, ScannedEndpoint } from './scanned-endpoint.js';

/** Failed scans in a row after which a device is unreachable, as of a unit in 11 §4. */
const MAX_FAILURES = 2;

/** What the scan loop knows of one adopted device (16 §8). */
export class ScannedDevice {
  readonly romId: string;
  /** By attribute. */
  readonly endpoints: Map<string, ScannedEndpoint> = new Map();
  readonly #kit: DriverKit;
  readonly #log: Logger;
  #failures = 0;

  constructor(romId: string, kit: DriverKit, log: Logger) {
    this.romId = romId;
    this.#kit = kit;
    this.#log = log;
  }

  get #unreachable(): boolean {
    return this.#failures >= MAX_FAILURES;
  }

  add(attribute: string, endpoint: ScannedEndpoint): void {
    this.endpoints.set(attribute, endpoint);
    if (this.#unreachable) this.#kit.setReachable([endpoint.endpoint.tail], false);
  }

  /** The answer to a `GET`; driver-kit itself still asks for a reading of an unreachable device. */
  answer(endpoint: ScannedEndpoint): Reading {
    if (this.#unreachable) throw new SourceUnreachable('the device does not answer');
    return endpoint.reading();
  }

  answered(endpoint: ScannedEndpoint, value: number, readAt: Date): void {
    if (this.#unreachable) this.#log.info('a device answers again', { romId: this.romId });
    this.#failures = 0;
    // Before the event, which then supersedes what driver-kit reads on "reachable again".
    this.#kit.setReachable(this.#tails(), true);
    endpoint.update(value, readAt);
  }

  /** A scan in which no read of the device succeeded. */
  failed(): void {
    this.#failures += 1;
    if (!this.#unreachable) return;
    if (this.#failures === MAX_FAILURES) {
      this.#log.warn('a device does not answer', { romId: this.romId });
      for (const endpoint of this.endpoints.values()) endpoint.markStale();
    }
    this.#kit.setReachable(this.#tails(), false);
  }

  #tails(): readonly Tail[] {
    return [...this.endpoints.values()].map(({ endpoint }) => endpoint.tail);
  }
}
