import { isDeepStrictEqual } from 'node:util';

import { driverKit } from '@kapsle/driver-kit';
import { driverId } from '@kapsle/module-sdk';
import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import { createModbusTransport } from './create-modbus-transport.js';
import { createHwModbusKit } from './hw-modbus-kit/create-hw-modbus-kit.js';
import type { ModbusDriverConfig } from './modbus-driver-config.js';
import { ModbusDriver } from './modbus-driver.js';
import type { ModbusLib } from './modbus-lib.js';
import { ModbusTransportConfigCodec } from './modbus-transport-config-codec.js';
import type { ModbusTransportConfig } from './modbus-transport-config.js';

const modbus: ModbusLib = { createModbusTransport, createHwModbusKit };

/** `serial:<path>` or `tcp:<host>:<port>` (02 §9); a relay or a remote takes nothing. */
function resources(transport: ModbusTransportConfig): readonly string[] {
  switch (transport.kind) {
    case 'modbus-tcp':
      return [`tcp:${transport.host}:${String(transport.port)}`];
    case 'modbus-rtu':
      return [`serial:${transport.path}`];
    case 'modbus-relay':
    case 'modbus-remote':
      return [];
  }
}

/** The `modbus-kit` driver (11 §6). */
export const modbusPlugin: Plugin<ModuleDescriptor<ModbusDriverConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Modbus' } },
  config: Values.struct({ transport: ModbusTransportConfigCodec }),
  declaredLinks: ({ transport }) => ({
    drivers: transport.kind === 'modbus-relay' ? [driverId(transport.driverId)] : [],
  }),
  declaredResources: ({ transport }) => resources(transport),
  isConfigEqual: (prev, next) => isDeepStrictEqual(prev.transport, next.transport),
  createInstance: (ctx) => new ModbusDriver(ctx, driverKit.create(ctx), modbus),
});
