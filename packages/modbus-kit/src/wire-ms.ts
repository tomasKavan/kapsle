import { millis, type Millis } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';

/** The time `bytes` take on an RTU line (11 §4). */
export function wireMs(
  config: Extract<ModbusTransportConfig, { kind: 'modbus-rtu' }>,
  bytes: number,
): Millis {
  const { baudRate, dataBits = 8, parity = 'none', stopBits = 1 } = config;
  const bits = 1 + dataBits + (parity === 'none' ? 0 : 1) + stopBits;
  return millis((bytes * bits * 1000) / baudRate);
}
