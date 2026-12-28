import type { ModbusKindBinder } from '@kapsle/modbus-kit';
import type { Plugin } from '@kapsle/module-sdk';

import type { UnipiSectionWatchdog } from './device-types.js';

/** The binder of `unipi.sectionWatchdog` (12 §8): its two methods; the generic walk serves the rest. */
export const unipiSectionWatchdogBinder: Plugin<
  ModbusKindBinder<UnipiSectionWatchdog['fields']>
> = () => ({
  kind: 'unipi.sectionWatchdog',
  bind: () => {
    throw new Error('NotImplemented: unipi.sectionWatchdog binder');
  },
});
