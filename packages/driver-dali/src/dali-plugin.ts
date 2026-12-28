import { isDeepStrictEqual } from 'node:util';

import { createLineTransport, lineResources, LineTransportConfigCodec } from '@kapsle/line-kit';
import {
  createModbusTransport,
  modbusLinks,
  modbusResources,
  ModbusTransportConfigCodec,
} from '@kapsle/modbus-kit';
import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { DaliConfig } from './dali-config.js';
import type { DaliDeps } from './dali-deps.js';
import { DaliDriver } from './dali-driver.js';

/** The `dali` driver (18) over the given transports. */
export function createDaliPlugin(deps: DaliDeps = {}): Plugin<ModuleDescriptor<DaliConfig>> {
  const transports = { createLineTransport, createModbusTransport, ...deps };
  return ({ Values }) => ({
    meta: { label: { en: 'DALI' } },
    config: Values.struct({
      ctrl: Values.plugin('dali-controller'),
      transport: Values.union('kind', {
        line: Values.struct({ line: LineTransportConfigCodec }),
        modbus: Values.struct({ modbus: ModbusTransportConfigCodec }),
      }),
    }),
    declaredLinks: ({ transport }) => ({
      drivers: transport.kind === 'modbus' ? modbusLinks(transport.modbus) : [],
    }),
    declaredResources: ({ transport }) =>
      transport.kind === 'line' ? lineResources(transport.line) : modbusResources(transport.modbus),
    isConfigEqual: isDeepStrictEqual,
    createInstance: (ctx) => new DaliDriver(ctx, transports),
  });
}

/** The plugin of the manifest: the real transports. */
export const daliPlugin: Plugin<ModuleDescriptor<DaliConfig>> = createDaliPlugin();
