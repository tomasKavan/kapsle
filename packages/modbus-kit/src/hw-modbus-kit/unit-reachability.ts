import type { DriverKit } from '@kapsle/driver-kit';
import type { ResolvedNode } from '@kapsle/hw-definitions';
import type { Logger, Tail } from '@kapsle/module-sdk';

import { hasUnknownMode } from './has-unknown-mode.js';
import type { ScanCache } from './scan-cache.js';

interface Device {
  readonly nodes: readonly ResolvedNode[];
  badMode: boolean;
}

/** Which devices of one unit can be reached (12 §9). */
export class UnitReachability {
  readonly #devices = new Map<Tail, Device>();
  readonly #kit: DriverKit;
  readonly #cache: ScanCache;
  readonly #log: Logger;
  #up = false;

  constructor(kit: DriverKit, cache: ScanCache, log: Logger) {
    this.#kit = kit;
    this.#cache = cache;
    this.#log = log;
  }

  add(tail: Tail, nodes: readonly ResolvedNode[]): void {
    this.#devices.set(tail, { nodes, badMode: false });
  }

  /** Whether the unit answers; takes effect with the next `update()`. */
  setUnit(up: boolean): void {
    this.#up = up;
  }

  hasBadMode(tail: Tail): boolean {
    return this.#devices.get(tail)?.badMode === true;
  }

  isReachable(tail: Tail): boolean {
    return this.#up && !this.hasBadMode(tail);
  }

  /** Reads the mode registers anew and tells `driver-kit` what changed. */
  update(): void {
    for (const [tail, device] of this.#devices) {
      const badMode = device.nodes.some((node) => hasUnknownMode(node, this.#cache));
      if (badMode && !device.badMode) {
        this.#log.warn('a mode register holds a code without an option', { tail });
      }
      device.badMode = badMode;
    }
    const tails = [...this.#devices.keys()];
    this.#kit.setReachable(
      tails.filter((tail) => !this.isReachable(tail)),
      false,
    );
    this.#kit.setReachable(
      tails.filter((tail) => this.isReachable(tail)),
      true,
    );
  }
}
