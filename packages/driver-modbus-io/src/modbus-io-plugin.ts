import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { ModbusIoConfig } from './modbus-io-config.js';
import type { ModbusIoDeps } from './modbus-io-deps.js';

/**
 * The `modbus-io` driver (15) over the given transport.
 *
 * On a `modbus-rtu` line `configure()` logs one `info` entry with the fields `cycleTimeMs` and
 * `busLoadPercent`, and one `warn` entry for each limit of 15 §5 that is passed.
 */
export function createModbusIoPlugin(
  deps: ModbusIoDeps = {},
): Plugin<ModuleDescriptor<ModbusIoConfig>> {
  return () => {
    throw new Error(`NotImplemented: createModbusIoPlugin(${Object.keys(deps).join()})`);
  };
}

/** The plugin of the manifest: the real transport. */
export const modbusIoPlugin: Plugin<ModuleDescriptor<ModbusIoConfig>> = createModbusIoPlugin();
