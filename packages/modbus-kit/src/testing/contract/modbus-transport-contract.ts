import type { Clock, Millis } from '@kapsle/module-sdk';
import type { FakeClock } from '@kapsle/module-sdk/testing';

import type { ModbusExceptionKind } from '../../modbus-exception-kind.js';
import type { ModbusTransport } from '../../modbus-transport.js';
import type { Memory } from '../fake-modbus-transport.js';

/** A transport and the units at its far end. */
export interface ModbusTransportHarness {
  /** Open. */
  readonly transport: ModbusTransport;
  /** The clock of the transport. */
  readonly clock: Clock & Pick<FakeClock, 'advance'>;
  /** As the transport was built with. */
  readonly maxFailures: number;
  readonly probeMs: Millis;
  /** A unit with exactly these addresses. */
  unit(id: number, memory: Partial<Memory>): void;
  /** The unit answers its next request with this exception. */
  fail(id: number, kind: ModbusExceptionKind): void;
  /** The unit stops answering. */
  gone(id: number): void;
  /** The unit answers again. */
  back(id: number): void;
  /** Ends the transport and the units. */
  close(): Promise<void>;
}

/**
 * What every `ModbusTransport` on a wire of its own promises (11 §9.1).
 *
 * @param make a new harness for each case
 */
export function modbusTransportContract(
  make: () => ModbusTransportHarness | Promise<ModbusTransportHarness>,
): void {
  throw new Error(`NotImplemented: modbusTransportContract(${make.name})`);
}
