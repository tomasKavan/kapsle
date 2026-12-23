import type { Address } from './address.js';
import type { Deadline } from './deadline.js';
import type { Response } from './envelope.js';
import type { MessagingHandle } from './messaging-handle.js';

/**
 * One `get` per address, in parallel, all with the caller's deadline. An address listed twice is
 * asked once; a driver that is down fails only its own addresses (05 §2).
 */
export async function getMany(
  messaging: MessagingHandle,
  addresses: readonly Address[],
  deadline?: Deadline,
): Promise<ReadonlyMap<Address, Response>> {
  const entries = [...new Set(addresses)].map(async (address): Promise<[Address, Response]> => [
    address,
    await messaging.get(address, deadline),
  ]);
  return new Map(await Promise.all(entries));
}
