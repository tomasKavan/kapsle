import { millis, remaining, systemCalendar } from '@kapsle/module-sdk';
import type { CalendarClock, CallOutcome, Clock, Millis } from '@kapsle/module-sdk';

import { Breaker } from '../breaker.js';
import { checkLimits, type ModbusRequest } from '../check-limits.js';
import type { ModbusExceptionKind } from '../modbus-exception-kind.js';
import type { ModbusHealth } from '../modbus-health.js';
import type { ModbusRequestBase } from '../modbus-request-base.js';
import type { ModbusTransport } from '../modbus-transport.js';

/** The addresses a unit has, with their first values. */
export interface Memory {
  readonly coils: Readonly<Record<number, boolean>>;
  readonly discreteInputs: Readonly<Record<number, boolean>>;
  readonly holdingRegisters: Readonly<Record<number, number>>;
  readonly inputRegisters: Readonly<Record<number, number>>;
}

/** One unit of a `FakeModbusTransport` (11 §9.1). */
export interface FakeUnit {
  /** The unit's memory; a test reads and sets it directly. */
  readonly coils: Map<number, boolean>;
  readonly discreteInputs: Map<number, boolean>;
  readonly holdingRegisters: Map<number, number>;
  readonly inputRegisters: Map<number, number>;
  /** Fails the next `times` calls (default 1); with `address`, only calls that touch it. */
  fail(
    kind: 'timeout' | 'unreachable' | ModbusExceptionKind,
    opts?: { readonly times?: number; readonly address?: number },
  ): void;
  /** Stops answering: every call times out. */
  gone(): void;
  back(): void;
  /** Answers `ms` later on the clock; a deadline before that gives `timeout`. */
  delay(ms: number): void;
}

/** One request, as `FakeModbusTransport.calls` keeps it; `at` is on the clock. */
export type ModbusCall = {
  readonly unitId: number;
  readonly address: number;
  readonly at: Millis;
} & (
  | {
      readonly method:
        'readCoils' | 'readDiscreteInputs' | 'readHoldingRegisters' | 'readInputRegisters';
      readonly count: number;
    }
  | { readonly method: 'writeSingleCoil'; readonly value: boolean }
  | { readonly method: 'writeSingleRegister'; readonly value: number }
  | { readonly method: 'writeMultipleCoils'; readonly values: readonly boolean[] }
  | { readonly method: 'writeMultipleRegisters'; readonly values: readonly number[] }
  | { readonly method: 'updateRegister'; readonly mask: number; readonly value: number }
);

type Failure = 'timeout' | 'unreachable' | ModbusExceptionKind;

type Outcome<R> = CallOutcome<R, ModbusExceptionKind>;

/** The codes of the Modbus application protocol §7; 255 stands for one outside them. */
const EXCEPTION_CODES: Readonly<Record<ModbusExceptionKind, number>> = {
  'illegal-function': 1,
  'illegal-data-address': 2,
  'illegal-data-value': 3,
  'slave-device-failure': 4,
  acknowledge: 5,
  'slave-device-busy': 6,
  'negative-acknowledge': 7,
  'memory-parity-error': 8,
  'gateway-path-unavailable': 10,
  'gateway-target-device-failed-to-respond': 11,
  'unknown-exception': 255,
};

function failed(kind: 'timeout' | 'unreachable', detail: string) {
  return { ok: false, kind, detail } as const;
}

function exception(kind: ModbusExceptionKind) {
  return {
    ok: false,
    kind: 'domain-error',
    domainErrorKind: kind,
    detail: `Modbus exception ${kind}`,
    info: { code: EXCEPTION_CODES[kind] },
  } as const;
}

/** An exception is an answer, unless a gateway says that the unit gave none (11 §4). */
function isAnswer(outcome: Outcome<unknown>): boolean {
  if (outcome.ok) return true;
  if (outcome.kind !== 'domain-error') return false;
  return (
    outcome.domainErrorKind !== 'gateway-path-unavailable' &&
    outcome.domainErrorKind !== 'gateway-target-device-failed-to-respond'
  );
}

function add<T>(map: Map<number, T>, values: Readonly<Record<number, T>> = {}): void {
  for (const [address, value] of Object.entries<T>(values)) map.set(Number(address), value);
}

/** The values from `address` on, or `undefined` when the unit lacks one of them. */
function lookUp<T>(map: ReadonlyMap<number, T>, address: number, count: number): T[] | undefined {
  const values: T[] = [];
  for (let at = address; at < address + count; at += 1) {
    const value = map.get(at);
    if (value === undefined) return undefined;
    values.push(value);
  }
  return values;
}

function read<T>(map: ReadonlyMap<number, T>, address: number, count: number): Outcome<T[]> {
  const values = lookUp(map, address, count);
  return values === undefined ? exception('illegal-data-address') : { ok: true, result: values };
}

/** Writes all of `values` or, when the unit lacks an address, none. */
function write<T>(map: Map<number, T>, address: number, values: readonly T[]): Outcome<void> {
  if (lookUp(map, address, values.length) === undefined) return exception('illegal-data-address');
  values.forEach((value, i) => map.set(address + i, value));
  return { ok: true, result: undefined };
}

interface PlannedFailure {
  readonly kind: Failure;
  readonly address: number | undefined;
  left: number;
}

class Unit implements FakeUnit {
  readonly coils = new Map<number, boolean>();
  readonly discreteInputs = new Map<number, boolean>();
  readonly holdingRegisters = new Map<number, number>();
  readonly inputRegisters = new Map<number, number>();
  delayMs = millis(0);
  silent = false;
  readonly #failures: PlannedFailure[] = [];

  fail(kind: Failure, opts: { readonly times?: number; readonly address?: number } = {}): void {
    this.#failures.push({ kind, address: opts.address, left: opts.times ?? 1 });
  }

  gone(): void {
    this.silent = true;
  }

  back(): void {
    this.silent = false;
  }

  delay(ms: number): void {
    this.delayMs = millis(ms);
  }

  /** The failure planned for a call of these addresses; this uses it up. */
  takeFailure(address: number, length: number): Failure | undefined {
    const planned = this.#failures.find(
      (f) =>
        f.left > 0 &&
        (f.address === undefined || (f.address >= address && f.address < address + length)),
    );
    if (planned === undefined) return undefined;
    planned.left -= 1;
    return planned.kind;
  }
}

/** The engine for everything above it: units with memory, no wire (11 §9.1). */
export class FakeModbusTransport implements ModbusTransport {
  readonly #clock: Clock;
  readonly #breaker: Breaker;
  readonly #units = new Map<number, Unit>();
  readonly #calls: ModbusCall[] = [];
  #inFlight = 0;
  #maxInFlight = 0;

  constructor(opts: {
    readonly clock: Clock;
    readonly calendar?: CalendarClock;
    readonly maxFailures?: number;
    readonly probeMs?: number;
  }) {
    this.#clock = opts.clock;
    this.#breaker = new Breaker({ ...opts, calendar: opts.calendar ?? systemCalendar });
  }

  /** Creates the unit, or returns it. `memory` adds addresses. */
  unit(id: number, memory: Partial<Memory> = {}): FakeUnit {
    const unit = this.#units.get(id) ?? new Unit();
    this.#units.set(id, unit);
    add(unit.coils, memory.coils);
    add(unit.discreteInputs, memory.discreteInputs);
    add(unit.holdingRegisters, memory.holdingRegisters);
    add(unit.inputRegisters, memory.inputRegisters);
    return unit;
  }

  /** Every request, in order. */
  get calls(): readonly ModbusCall[] {
    return this.#calls;
  }

  /** Most requests pending at once. */
  get maxInFlight(): number {
    return this.#maxInFlight;
  }

  open(): Promise<void> {
    return Promise.resolve();
  }

  close(): Promise<void> {
    return Promise.resolve();
  }

  readCoils(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<boolean[], ModbusExceptionKind>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readCoils', unitId, address, count } as const;
    return this.#request(call, deadline, count, (unit) => read(unit.coils, address, count));
  }

  readDiscreteInputs(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<boolean[], ModbusExceptionKind>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readDiscreteInputs', unitId, address, count } as const;
    return this.#request(call, deadline, count, (unit) =>
      read(unit.discreteInputs, address, count),
    );
  }

  readHoldingRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<number[], ModbusExceptionKind>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readHoldingRegisters', unitId, address, count } as const;
    return this.#request(call, deadline, count, (unit) =>
      read(unit.holdingRegisters, address, count),
    );
  }

  readInputRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<number[], ModbusExceptionKind>> {
    const { unitId, address, count, deadline } = req;
    const call = { method: 'readInputRegisters', unitId, address, count } as const;
    return this.#request(call, deadline, count, (unit) =>
      read(unit.inputRegisters, address, count),
    );
  }

  writeSingleCoil(
    req: ModbusRequestBase & { readonly value: boolean },
  ): Promise<CallOutcome<boolean, ModbusExceptionKind>> {
    const { unitId, address, value, deadline } = req;
    const call = { method: 'writeSingleCoil', unitId, address, value } as const;
    return this.#request(call, deadline, 1, (unit) => {
      const written = write(unit.coils, address, [value]);
      return written.ok ? { ok: true, result: value } : written;
    });
  }

  writeSingleRegister(
    req: ModbusRequestBase & { readonly value: number },
  ): Promise<CallOutcome<number, ModbusExceptionKind>> {
    const { unitId, address, value, deadline } = req;
    const call = { method: 'writeSingleRegister', unitId, address, value } as const;
    return this.#request(call, deadline, 1, (unit) => {
      const written = write(unit.holdingRegisters, address, [value]);
      return written.ok ? { ok: true, result: value } : written;
    });
  }

  writeMultipleCoils(
    req: ModbusRequestBase & { readonly values: boolean[] },
  ): Promise<CallOutcome<void, ModbusExceptionKind>> {
    const { unitId, address, deadline } = req;
    const values = [...req.values];
    const call = { method: 'writeMultipleCoils', unitId, address, values } as const;
    return this.#request(call, deadline, values.length, (unit) =>
      write(unit.coils, address, values),
    );
  }

  writeMultipleRegisters(
    req: ModbusRequestBase & { readonly values: number[] },
  ): Promise<CallOutcome<void, ModbusExceptionKind>> {
    const { unitId, address, deadline } = req;
    const values = [...req.values];
    const call = { method: 'writeMultipleRegisters', unitId, address, values } as const;
    return this.#request(call, deadline, values.length, (unit) =>
      write(unit.holdingRegisters, address, values),
    );
  }

  updateRegister(
    req: ModbusRequestBase & { readonly mask: number; readonly value: number },
  ): Promise<CallOutcome<number, ModbusExceptionKind>> {
    const { unitId, address, mask, value, deadline } = req;
    const call = { method: 'updateRegister', unitId, address, mask, value } as const;
    return this.#request(call, deadline, 1, (unit) => {
      const current = unit.holdingRegisters.get(address);
      if (current === undefined) return exception('illegal-data-address');
      const next = (current & ~mask) | (value & mask);
      unit.holdingRegisters.set(address, next);
      return { ok: true, result: next };
    });
  }

  health(unitId?: number): ModbusHealth {
    return this.#breaker.health(unitId);
  }

  /** Records the request, then runs it; `apply` is what the unit does when it answers. */
  async #request<R>(
    call: ModbusRequest,
    deadline: ModbusRequestBase['deadline'],
    length: number,
    apply: (unit: Unit) => Outcome<R>,
  ): Promise<Outcome<R>> {
    this.#calls.push({ ...call, at: this.#clock.now() });
    this.#inFlight += 1;
    this.#maxInFlight = Math.max(this.#maxInFlight, this.#inFlight);
    try {
      checkLimits(call);
      const left = deadline === undefined ? undefined : remaining(this.#clock, deadline);
      if (left === 0) return failed('timeout', 'the deadline passed before the request');
      const turn = this.#breaker.admit(call.unitId);
      if (turn === undefined) return failed('unreachable', 'the unit is offline');
      const outcome = await this.#answer(call, left, length, apply);
      turn(isAnswer(outcome));
      return outcome;
    } finally {
      this.#inFlight -= 1;
    }
  }

  async #answer<R>(
    call: ModbusRequest,
    left: Millis | undefined,
    length: number,
    apply: (unit: Unit) => Outcome<R>,
  ): Promise<Outcome<R>> {
    const unit = this.#units.get(call.unitId);
    // A unit nobody made is as silent as one that is not on the line.
    if (unit === undefined || unit.silent) return failed('timeout', 'the unit does not answer');
    const failure = unit.takeFailure(call.address, length);
    if (failure === 'timeout') return failed('timeout', 'the unit does not answer');
    if (unit.delayMs > 0) {
      const late = left !== undefined && left < unit.delayMs;
      await this.#clock.sleep(late ? left : unit.delayMs);
      if (late) return failed('timeout', 'the deadline passed before the answer');
    }
    if (failure === 'unreachable') return failed('unreachable', 'the request did not get through');
    return failure === undefined ? apply(unit) : exception(failure);
  }
}
