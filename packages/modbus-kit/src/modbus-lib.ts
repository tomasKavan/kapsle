import type { loadDefinition } from '@kapsle/hw-definitions';

import type { createModbusTransport } from './create-modbus-transport.js';
import type { createHwModbusKit } from './hw-modbus-kit/create-hw-modbus-kit.js';

/** The `modbus` namespace of the driver kit (04 §5.1a). */
export interface ModbusLib {
  readonly createModbusTransport: typeof createModbusTransport;
  readonly createHwModbusKit: typeof createHwModbusKit;
  /** The function of `hw-definitions`, unchanged (38 §5). */
  readonly loadDefinition: typeof loadDefinition;
}
