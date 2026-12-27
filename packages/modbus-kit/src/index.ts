/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/modbus-kit';

export { createModbusTransport } from './create-modbus-transport.js';
export { MODBUS_EXCEPTION_KINDS, type ModbusExceptionKind } from './modbus-exception-kind.js';
export type { ModbusHealth } from './modbus-health.js';
export type { ModbusRequestBase } from './modbus-request-base.js';
export type { ModbusTransportConfig } from './modbus-transport-config.js';
export type { ModbusTransport } from './modbus-transport.js';
