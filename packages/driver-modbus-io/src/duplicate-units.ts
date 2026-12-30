import type { Issue } from '@kapsle/module-sdk';

import type { ModbusIoConfig } from './modbus-io-config.js';

/** One issue for each entry whose `unit` an earlier entry has, naming both (15 §2). */
export function duplicateUnits(devices: ModbusIoConfig['devices']): readonly Issue[] {
  const first = new Map<number, string>();
  return devices.flatMap(({ unit, definition }, index): Issue[] => {
    const here = `devices[${String(index)}] (${definition})`;
    const earlier = first.get(unit);
    if (earlier === undefined) {
      first.set(unit, here);
      return [];
    }
    return [
      {
        path: ['devices', index, 'unit'],
        code: 'rule',
        rule: 'unique-unit',
        message: { en: `${earlier} and ${here} both name unit ${String(unit)}` },
      },
    ];
  });
}
