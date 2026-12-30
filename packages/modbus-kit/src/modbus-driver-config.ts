import type { ModbusTransportConfig } from './modbus-transport-config.js';

/** The config of the `modbus-kit` driver (11 §6). */
export interface ModbusDriverConfig {
  readonly transport: ModbusTransportConfig;
}
