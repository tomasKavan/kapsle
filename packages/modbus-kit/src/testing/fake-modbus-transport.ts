import type { CalendarClock, CallOutcome, Clock, Millis } from '@kapsle/module-sdk';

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

function notImplemented(member: string, ...args: readonly unknown[]): never {
  throw new Error(`NotImplemented: FakeModbusTransport.${member}, ${String(args.length)} args`);
}

/** The engine for everything above it: units with memory, no wire (11 §9.1). */
export class FakeModbusTransport implements ModbusTransport {
  constructor(opts: {
    readonly clock: Clock;
    readonly calendar?: CalendarClock;
    readonly maxFailures?: number;
    readonly probeMs?: number;
  }) {
    notImplemented('constructor', opts);
  }

  /** Creates the unit, or returns it. `memory` adds addresses. */
  unit(id: number, memory?: Partial<Memory>): FakeUnit {
    return notImplemented('unit', id, memory);
  }

  /** Every request, in order. */
  get calls(): readonly ModbusCall[] {
    return notImplemented('calls');
  }

  /** Most requests pending at once. */
  get maxInFlight(): number {
    return notImplemented('maxInFlight');
  }

  open(): Promise<void> {
    return notImplemented('open');
  }

  close(): Promise<void> {
    return notImplemented('close');
  }

  readCoils(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<boolean[], ModbusExceptionKind>> {
    return notImplemented('readCoils', req);
  }

  readDiscreteInputs(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<boolean[], ModbusExceptionKind>> {
    return notImplemented('readDiscreteInputs', req);
  }

  readHoldingRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<number[], ModbusExceptionKind>> {
    return notImplemented('readHoldingRegisters', req);
  }

  readInputRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<number[], ModbusExceptionKind>> {
    return notImplemented('readInputRegisters', req);
  }

  writeSingleCoil(
    req: ModbusRequestBase & { readonly value: boolean },
  ): Promise<CallOutcome<boolean, ModbusExceptionKind>> {
    return notImplemented('writeSingleCoil', req);
  }

  writeSingleRegister(
    req: ModbusRequestBase & { readonly value: number },
  ): Promise<CallOutcome<number, ModbusExceptionKind>> {
    return notImplemented('writeSingleRegister', req);
  }

  writeMultipleCoils(
    req: ModbusRequestBase & { readonly values: boolean[] },
  ): Promise<CallOutcome<void, ModbusExceptionKind>> {
    return notImplemented('writeMultipleCoils', req);
  }

  writeMultipleRegisters(
    req: ModbusRequestBase & { readonly values: number[] },
  ): Promise<CallOutcome<void, ModbusExceptionKind>> {
    return notImplemented('writeMultipleRegisters', req);
  }

  updateRegister(
    req: ModbusRequestBase & { readonly mask: number; readonly value: number },
  ): Promise<CallOutcome<number, ModbusExceptionKind>> {
    return notImplemented('updateRegister', req);
  }

  health(unitId?: number): ModbusHealth {
    return notImplemented('health', unitId);
  }
}
