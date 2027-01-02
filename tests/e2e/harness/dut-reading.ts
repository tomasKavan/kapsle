import { expect } from 'vitest';
import { z } from 'zod';

import type { Dut } from './dut.js';

/** A reading of a scanned device on the wire (kapsle/12 §5). */
export interface DutReading<T> {
  readonly value: T;
  /** `readAt` is in whole seconds (kapsle/06 §2), on the clock of the DUT. */
  readonly polled: { readonly readAt: number; readonly stale: boolean };
}

/**
 * Our own choice, not measured: a generous upper bound (test-rig/02 §4). It is many periods of
 * `slow`, 5 s (kapsle/15 §5), and holds the handshake after a start.
 */
export const FRESH: { readonly timeout: number; readonly interval: number } = {
  timeout: 60_000,
  interval: 500,
};

/** Rejects with a `ClientError` when the API refuses, and when `value` has another type. */
export async function readingOf<T>(
  dut: Dut,
  address: string,
  value: z.ZodType<T>,
): Promise<DutReading<T>> {
  const polled = z.looseObject({ readAt: z.number(), stale: z.boolean() });
  const reading = z.looseObject({ value: z.unknown(), polled }).parse(await dut.get(address));
  return { value: value.parse(reading.value), polled: reading.polled };
}

/**
 * Waits until each reading was scanned after this call and is not stale. `readAt` is compared with
 * an earlier one of the same reading, never with the clock of this host.
 */
export async function expectFresh(dut: Dut, addresses: readonly string[]): Promise<void> {
  const polledOf = async (address: string) => (await readingOf(dut, address, z.unknown())).polled;
  await Promise.all(
    addresses.map(async (address) => {
      let first: number | undefined;
      const isFresh = async (): Promise<boolean> => {
        const { readAt, stale } = await polledOf(address);
        first ??= readAt;
        return !stale && readAt > first;
      };
      await expect.poll(isFresh, { ...FRESH, message: `${address} is fresh` }).toBe(true);
    }),
  );
}
