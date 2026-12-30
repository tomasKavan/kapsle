/** This package's own npm name. */
export const packageName: string = '@kapsle/driver-modbus-io';

export type { ModbusIoConfig } from './modbus-io-config.js';
export type { ModbusIoDeps } from './modbus-io-deps.js';
export { createModbusIoPlugin, modbusIoPlugin } from './modbus-io-plugin.js';
