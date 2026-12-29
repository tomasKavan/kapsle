import { isDeepStrictEqual } from 'node:util';

import { driverKit } from '@kapsle/driver-kit';
import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import { createModbusTransport } from './create-modbus-transport.js';
import { createHwModbusKit } from './hw-modbus-kit/create-hw-modbus-kit.js';
import type { ModbusDriverConfig } from './modbus-driver-config.js';
import { ModbusDriver } from './modbus-driver.js';
import type { ModbusLib } from './modbus-lib.js';
import { modbusLinks } from './modbus-links.js';
import { modbusResources } from './modbus-resources.js';
import { ModbusTransportConfigCodec } from './modbus-transport-config-codec.js';

const loadDefinition: ModbusLib['loadDefinition'] = () => {
  throw new Error('NotImplemented: loadDefinition');
};

const modbus: ModbusLib = { createModbusTransport, createHwModbusKit, loadDefinition };

/** The `modbus-kit` driver (11 §6). */
export const modbusPlugin: Plugin<ModuleDescriptor<ModbusDriverConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Modbus' } },
  config: Values.struct({ transport: ModbusTransportConfigCodec }),
  declaredLinks: ({ transport }) => ({ drivers: modbusLinks(transport) }),
  declaredResources: ({ transport }) => modbusResources(transport),
  isConfigEqual: (prev, next) => isDeepStrictEqual(prev.transport, next.transport),
  createInstance: (ctx) => new ModbusDriver(ctx, driverKit.create(ctx), modbus),
});
