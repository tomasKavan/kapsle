import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { ModbusDriverConfig } from './modbus-driver-config.js';

/** The `modbus-kit` driver (11 §6). */
export const modbusPlugin: Plugin<ModuleDescriptor<ModbusDriverConfig>> = () => {
  // TODO(#459): 11 §6.
  throw new Error('NotImplemented: modbusPlugin');
};
