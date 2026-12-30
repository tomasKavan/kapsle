import { millis } from '@kapsle/module-sdk';
import type { Millis } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';

// Modbus over serial line §2.5.1.1: t3.5 is 3.5 characters of 11 bits, fixed above 19200 baud.
const T35_BITS = 38.5;
const T35_FIXED_ABOVE_BAUD = 19_200;
const T35_FIXED_MS = 1.75;

/** t3.5 (11 §2): the silence between two frames of an RTU line. */
export function t35Ms(config: Extract<ModbusTransportConfig, { kind: 'modbus-rtu' }>): Millis {
  if (config.baudRate > T35_FIXED_ABOVE_BAUD) return millis(T35_FIXED_MS);
  return millis((T35_BITS * 1000) / config.baudRate);
}
