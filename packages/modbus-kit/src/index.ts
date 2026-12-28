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

export { binderKind } from './hw-modbus-kit/binder-kind.js';
export type { BoundDefinition } from './hw-modbus-kit/bound-definition.js';
export { createHwModbusKit } from './hw-modbus-kit/create-hw-modbus-kit.js';
export type { HandshakeFn } from './hw-modbus-kit/handshake-fn.js';
export { handshakeKind } from './hw-modbus-kit/handshake-kind.js';
export type { HandshakeResult } from './hw-modbus-kit/handshake-result.js';
export type { HwModbusKit } from './hw-modbus-kit/hw-modbus-kit.js';
export type { ModbusHandshake } from './hw-modbus-kit/modbus-handshake.js';
export type { ModbusKindBinder } from './hw-modbus-kit/modbus-kind-binder.js';
export type { RateTable } from './hw-modbus-kit/rate-table.js';
export type { ScanCache } from './hw-modbus-kit/scan-cache.js';
export type { TypeInfoDevice } from './hw-modbus-kit/type-info-device.js';
export type { WireBindCtx } from './hw-modbus-kit/wire-bind-ctx.js';
