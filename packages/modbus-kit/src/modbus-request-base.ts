import type { Deadline } from '@kapsle/module-sdk';

/** What every Modbus request names (11 §4). */
export interface ModbusRequestBase {
  /** TCP: the MBAP unit id; RTU: the slave address. */
  readonly unitId: number;
  /** 0-based, per the Modbus PDU. */
  readonly address: number;
  /** Omitted: the transport's own default timeout. */
  readonly deadline?: Deadline;
}
