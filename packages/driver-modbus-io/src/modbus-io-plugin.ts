import { isDeepStrictEqual } from 'node:util';

import {
  createModbusTransport,
  modbusLinks,
  modbusResources,
  ModbusTransportConfigCodec,
} from '@kapsle/modbus-kit';
import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import { duplicateUnits } from './duplicate-units.js';
import type { ModbusIoConfig } from './modbus-io-config.js';
import type { ModbusIoDeps } from './modbus-io-deps.js';
import { ModbusIoDriver } from './modbus-io-driver.js';

/**
 * The `modbus-io` driver (15) over the given transport.
 *
 * On a `modbus-rtu` line `configure()` logs one `info` entry with the fields `cycleTimeMs` and
 * `busLoadPercent`, and one `warn` entry for each limit of 15 §5 that is passed.
 */
export function createModbusIoPlugin(
  deps: ModbusIoDeps = {},
): Plugin<ModuleDescriptor<ModbusIoConfig>> {
  return ({ Values }) => ({
    meta: { label: { en: 'Modbus I/O' } },
    config: Values.struct({
      transport: ModbusTransportConfigCodec,
      rates: Values.optional(Values.record(Values.uint32({ min: 1 }))),
      devices: Values.array(
        Values.struct({ unit: Values.uint8({ min: 1 }), definition: Values.string() }),
      ),
    }),
    rules: ({ devices }) => duplicateUnits(devices),
    declaredLinks: ({ transport }) => ({ drivers: modbusLinks(transport) }),
    declaredResources: ({ transport }) => modbusResources(transport),
    isConfigEqual: isDeepStrictEqual,
    createInstance: (ctx) =>
      new ModbusIoDriver(ctx, deps.createModbusTransport ?? createModbusTransport),
  });
}

/** The plugin of the manifest: the real transport. */
export const modbusIoPlugin: Plugin<ModuleDescriptor<ModbusIoConfig>> = createModbusIoPlugin();
