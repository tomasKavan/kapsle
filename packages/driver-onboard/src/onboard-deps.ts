import type { ModbusLib } from '@kapsle/modbus-kit';

/** What a test replaces in the `onboard` driver (basics/03 §1.1.6); absent means the kit's. */
export interface OnboardDeps {
  readonly createModbusTransport?: ModbusLib['createModbusTransport'];
}
