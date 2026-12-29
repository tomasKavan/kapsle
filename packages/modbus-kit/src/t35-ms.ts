import type { Millis } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';

/** t3.5 (11 §2): the silence between two frames of an RTU line. */
export function t35Ms(config: Extract<ModbusTransportConfig, { kind: 'modbus-rtu' }>): Millis {
  throw new Error(`NotImplemented: t35Ms ${config.path}`);
}
