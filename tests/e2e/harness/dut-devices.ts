import { z } from 'zod';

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
 * has no register and answers without the unit (kapsle/12 §11.4). Rejects when there is none.
 */
export async function devicesOf(
  dut: Dut,
  driver: 'EXT' | 'AIR',
  unit: number,
): Promise<readonly DutDevice[]> {
  const { devices } = introspection.parse(await dut.get(`${driver}:$introspect`));
  const own = devices.filter(
    ({ tail, kind }) => tail.startsWith(`${String(unit)}.`) && kind !== 'modbus-kit.typeInfo',
  );
  if (own.length === 0) throw new Error(`${driver} has no device of unit ${String(unit)}`);
  return own;
}
