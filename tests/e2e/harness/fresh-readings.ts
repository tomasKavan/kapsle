import { expect } from 'vitest';
import { z } from 'zod';

import type { Dut } from './dut.js';

/**
 * Our own choice, not measured: a generous upper bound (test-rig/02 §4). It covers a driver that has
 * just started and must still find its boards.
 */
const FRESH = { timeout: 2 * 60_000, interval: 200 };

/**
 * The time of a scan crosses the wire in whole seconds, and the scan that gives the first new time may
 * have begun before the call. So: the time at the call, then two newer ones.
 */
const SCAN_TIMES = 3;

/**
 * The `value` of each polled reading (12 §5), from a scan that began after this call. So an input that
 * must not have changed is not read from before the change. Fails, with the address, when no new scan
 * comes or the value does not fit `schema`.
 *
 * @returns address → value
 */
export async function freshReadings<T>(
  dut: Pick<Dut, 'get'>,
  addresses: readonly string[],
  schema: z.ZodType<T>,
): Promise<Readonly<Record<string, T>>> {
  const reading = z.looseObject({ value: schema, polled: z.looseObject({ readAt: z.number() }) });
  const entries = addresses.map(async (address): Promise<[string, T]> => {
    const times = new Set<number>();
    const values: T[] = [];
    const scanTimes = async (): Promise<number> => {
      const { value, polled } = reading.parse(await dut.get(address));
      times.add(polled.readAt);
      values.splice(0, 1, value);
      return times.size;
    };
    await expect
      .poll(scanTimes, { ...FRESH, message: `new scans of ${address}` })
      .toBeGreaterThanOrEqual(SCAN_TIMES);
    const [value] = values;
    if (value === undefined) throw new Error(`${address} was not read`);
    return [address, value];
  });
  return Object.fromEntries(await Promise.all(entries));
}
