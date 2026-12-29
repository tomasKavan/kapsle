import type { createModbusTransport } from '@kapsle/modbus-kit';

/** What a test replaces in the `modbus-io` driver (basics/03 §1.1.6); absent means the real one. */
export interface ModbusIoDeps {
  readonly createModbusTransport?: typeof createModbusTransport;
}
