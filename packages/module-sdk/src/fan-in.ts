import type { Address } from './address.js';
import type { Deadline } from './deadline.js';
import type { Response } from './envelope.js';
import type { MessagingHandle } from './messaging-handle.js';
import { NotImplemented } from './not-implemented.js';

/**
 * One `get` per address, in parallel, all with the caller's deadline. An address listed twice is
 * asked once; a driver that is down fails only its own addresses (05 §2).
 */
export function getMany(
  messaging: MessagingHandle,
  addresses: readonly Address[],
  deadline?: Deadline,
): Promise<ReadonlyMap<Address, Response>> {
  throw new NotImplemented(messaging, addresses, deadline);
}
