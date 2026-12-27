import type { CallOutcome } from '@kapsle/module-sdk';

import type { ModbusExceptionKind } from './modbus-exception-kind.js';
import type { ModbusHealth } from './modbus-health.js';
import type { ModbusRequestBase } from './modbus-request-base.js';

/**
 * One line of Modbus units (11 §4). A request outside the limits of 11 §4 rejects with
 * `RejectedPayload`, and nothing is sent.
 */
export interface ModbusTransport {
  open(): Promise<void>;
  close(): Promise<void>;

  /** FC1. */
  readCoils(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<boolean[], ModbusExceptionKind>>;
  /** FC2. */
  readDiscreteInputs(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<boolean[], ModbusExceptionKind>>;
  /** FC3. */
  readHoldingRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<number[], ModbusExceptionKind>>;
  /** FC4. */
  readInputRegisters(
    req: ModbusRequestBase & { readonly count: number },
  ): Promise<CallOutcome<number[], ModbusExceptionKind>>;

  /** FC5. Resolves with the value the unit echoed. */
  writeSingleCoil(
    req: ModbusRequestBase & { readonly value: boolean },
  ): Promise<CallOutcome<boolean, ModbusExceptionKind>>;
  /** FC6. Resolves with the value the unit echoed. */
  writeSingleRegister(
    req: ModbusRequestBase & { readonly value: number },
  ): Promise<CallOutcome<number, ModbusExceptionKind>>;
  /** FC15. */
  writeMultipleCoils(
    req: ModbusRequestBase & { readonly values: boolean[] },
  ): Promise<CallOutcome<void, ModbusExceptionKind>>;
  /** FC16. */
  writeMultipleRegisters(
    req: ModbusRequestBase & { readonly values: number[] },
  ): Promise<CallOutcome<void, ModbusExceptionKind>>;

  /**
   * FC3 + FC6 in one hold of the line: changes the bits of `mask`, resolves with the written value.
   */
  updateRegister(
    req: ModbusRequestBase & { readonly mask: number; readonly value: number },
  ): Promise<CallOutcome<number, ModbusExceptionKind>>;

  /** The whole line if `unitId` is omitted. */
  health(unitId?: number): ModbusHealth;
}
