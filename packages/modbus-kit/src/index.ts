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
export { modbusLinks } from './modbus-links.js';
export type { ModbusRequestBase } from './modbus-request-base.js';
export { modbusResources } from './modbus-resources.js';
export { nominalReadMs } from './nominal-read-ms.js';
export { t35Ms } from './t35-ms.js';
export type { ModbusTransportConfig } from './modbus-transport-config.js';
export { ModbusTransportConfigCodec } from './modbus-transport-config-codec.js';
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

export type { ModbusDriverConfig } from './modbus-driver-config.js';
export type { ModbusLib } from './modbus-lib.js';
export { modbusPlugin } from './modbus-plugin.js';
export {
  HEALTH,
  MODBUS_RAW,
  READ_COILS,
  READ_DISCRETE_INPUTS,
  READ_HOLDING_REGISTERS,
  READ_INPUT_REGISTERS,
  UPDATE_REGISTER,
  WRITE_MULTIPLE_COILS,
  WRITE_MULTIPLE_REGISTERS,
  WRITE_SINGLE_COIL,
  WRITE_SINGLE_REGISTER,
  type ModbusHealthArgs,
  type ModbusRaw,
  type ModbusRawHealth,
  type ModbusReadArgs,
  type ModbusUpdateRegisterArgs,
  type ModbusWriteMultipleCoilsArgs,
  type ModbusWriteMultipleRegistersArgs,
  type ModbusWriteSingleCoilArgs,
  type ModbusWriteSingleRegisterArgs,
} from './modbus-raw.js';
