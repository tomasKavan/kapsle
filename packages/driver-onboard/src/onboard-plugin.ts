import { isDeepStrictEqual } from 'node:util';

import type { ModbusLib } from '@kapsle/modbus-kit';
import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import { onboardConfigSchema } from './onboard-config-schema.js';
import type { OnboardConfig } from './onboard-config.js';
import type { OnboardDeps } from './onboard-deps.js';
import { OnboardDriver } from './onboard-driver.js';
import type { OnboardKit } from './onboard-kit.js';

/** The `onboard` driver (14) over the given transport. */
export function createOnboardPlugin(
  deps: OnboardDeps = {},
): Plugin<ModuleDescriptor<OnboardConfig>, OnboardKit> {
  return ({ Values, driverKit, modbus }) => {
    const lib: ModbusLib = {
      ...modbus,
      createModbusTransport: deps.createModbusTransport ?? modbus.createModbusTransport,
    };
    return {
      meta: { label: { en: 'Onboard I/O' } },
      config: onboardConfigSchema(Values),
      // `autogen` names its endpoint only in a file read at `configure()` (14 §7).
      declaredResources: (config) =>
        config.source === 'manual'
          ? [`tcp:${config.transport.host}:${String(config.transport.port)}`]
          : [],
      isConfigEqual: (prev, next) => isDeepStrictEqual(prev, next),
      createInstance: (ctx) => new OnboardDriver(ctx, driverKit, lib),
    };
  };
}

/** The plugin of the manifest: the transport of the kit. */
export const onboardPlugin: Plugin<
  ModuleDescriptor<OnboardConfig>,
  OnboardKit
> = createOnboardPlugin();
