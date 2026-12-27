import type { CalendarClock, Clock, Millis } from '@kapsle/module-sdk';

import type { ModbusHealth } from './modbus-health.js';

/** 11 §4, Defaults. */
const DEFAULT_MAX_FAILURES = 2;
const DEFAULT_PROBE_MS = 5000;

interface Unit {
  failures: number;
  probing: boolean;
  /** On the clock; matters only while the unit is offline. */
  probeAt: number;
  lastSuccessAt: Date | null;
}

/** Tells the breaker how the request it let through ended. */
export type Turn = (answered: boolean) => void;

/** The breaker of each unit of one line, and the health that follows from it (11 §4). */
export class Breaker {
  readonly #clock: Clock;
  readonly #calendar: CalendarClock;
  readonly #maxFailures: number;
  readonly #probeMs: number;
  // Only units with a finished request.
  readonly #units = new Map<number, Unit>();
  #lineFailures = 0;
  #lineLastSuccessAt: Date | null = null;

  constructor(opts: {
    readonly clock: Clock;
    readonly calendar: CalendarClock;
    readonly maxFailures?: number | undefined;
    readonly probeMs?: Millis | number | undefined;
  }) {
    this.#clock = opts.clock;
    this.#calendar = opts.calendar;
    this.#maxFailures = opts.maxFailures ?? DEFAULT_MAX_FAILURES;
    this.#probeMs = opts.probeMs ?? DEFAULT_PROBE_MS;
  }

  /** Whether the unit is offline and may not be probed now. */
  refuses(unitId: number): boolean {
    const unit = this.#units.get(unitId);
    if (unit === undefined || unit.failures < this.#maxFailures) return false;
    return unit.probing || this.#clock.now() < unit.probeAt;
  }

  /** Call when the request has its turn on the line; `undefined`: refuse it as `unreachable`. */
  admit(unitId: number): Turn | undefined {
    if (this.refuses(unitId)) return undefined;
    const unit = this.#units.get(unitId);
    const probe = unit !== undefined && unit.failures >= this.#maxFailures;
    if (probe) unit.probing = true;
    return (answered) => {
      this.#record(unitId, answered, probe);
    };
  }

  health(unitId?: number): ModbusHealth {
    if (unitId !== undefined) {
      const unit = this.#units.get(unitId);
      return {
        state: unit === undefined ? 'unknown' : this.#state(unit),
        consecutiveFailures: unit?.failures ?? 0,
        lastSuccessAt: unit?.lastSuccessAt ?? null,
      };
    }
    return {
      state: this.#lineState(),
      consecutiveFailures: this.#lineFailures,
      lastSuccessAt: this.#lineLastSuccessAt,
    };
  }

  #record(unitId: number, answered: boolean, probe: boolean): void {
    let unit = this.#units.get(unitId);
    if (unit === undefined) {
      unit = { failures: 0, probing: false, probeAt: 0, lastSuccessAt: null };
      this.#units.set(unitId, unit);
    }
    if (probe) unit.probing = false;
    if (answered) {
      const now = this.#calendar.now();
      unit.failures = 0;
      unit.lastSuccessAt = now;
      this.#lineFailures = 0;
      this.#lineLastSuccessAt = now;
    } else {
      unit.failures += 1;
      unit.probeAt = this.#clock.now() + this.#probeMs;
      this.#lineFailures += 1;
    }
  }

  #state(unit: Unit): 'online' | 'degraded' | 'offline' | 'probing' {
    if (unit.failures === 0) return 'online';
    if (unit.failures < this.#maxFailures) return 'degraded';
    return unit.probing ? 'probing' : 'offline';
  }

  #lineState(): ModbusHealth['state'] {
    const states = [...this.#units.values()].map((unit) => this.#state(unit));
    if (states.length === 0) return 'unknown';
    if (states.every((state) => state === 'online')) return 'online';
    if (states.every((state) => state === 'offline' || state === 'probing')) return 'offline';
    return 'degraded';
  }
}
