import type { DriverKit } from '@kapsle/driver-kit';
import type { CalendarClock, Clock, Logger, PluginRegistry } from '@kapsle/module-sdk';

import type { ModbusTransport } from '../modbus-transport.js';
import type { HwModbusKit } from './hw-modbus-kit.js';

/**
 * The binder of 12 §13. A driver creates one, binds every unit, then calls `kit.attach()` once.
 *
 * @param kit the owning driver's kit
 * @param tx the owning driver's transport
 * @param deps `plugins` is `ctx.plugins`
 */
export function createHwModbusKit(
  kit: DriverKit,
  tx: ModbusTransport,
  deps: {
    readonly clock: Clock;
    readonly calendar: CalendarClock;
    readonly log: Logger;
    readonly plugins: PluginRegistry;
  },
): HwModbusKit {
  throw new Error('NotImplemented: createHwModbusKit', { cause: { kit, tx, deps } });
}
