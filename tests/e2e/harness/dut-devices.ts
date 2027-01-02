import { vi } from 'vitest';
import { z } from 'zod';

import { FRESH } from './dut-reading.js';
import type { Dut } from './dut.js';

/** A device that a driver of the DUT has bound. */
export interface DutDevice {
  /** `2.unipi.di.01` */
  readonly tail: string;
  /** `unipi.di` */
  readonly kind: string;
}

const introspection = z.looseObject({
  devices: z.array(z.looseObject({ tail: z.string(), kind: z.string() })),
});

/**
 * The devices of one Modbus unit by introspection (kapsle/09 §4), without its `typeInfo`: that one
 * has no register and answers without the unit (kapsle/12 §11.4). Waits for them: after a start the
 * API answers `not-ready` until it has the introspection of the driver. Rejects with the last
 * reason when there is none in time.
 */
export function devicesOf(
  dut: Dut,
  driver: 'EXT' | 'AIR',
  unit: number,
): Promise<readonly DutDevice[]> {
  return vi.waitFor(async () => {
    const { devices } = introspection.parse(await dut.get(`${driver}:$introspect`));
    const own = devices.filter(
      ({ tail, kind }) => tail.startsWith(`${String(unit)}.`) && kind !== 'modbus-kit.typeInfo',
    );
    if (own.length === 0) throw new Error(`${driver} has no device of unit ${String(unit)}`);
    return own;
  }, FRESH);
}
