import type { MessagingHandle } from '../../messaging-handle.js';

/** One store and a module linked to it. */
export interface KvHarness {
  /** The module's handle, with the store, empty, linked as the driver `kv`. */
  readonly messaging: MessagingHandle;
}

/**
 * What every kv-store promises (10 §12.1).
 *
 * @param make a new harness, with nothing stored, for each case
 */
export function kvContract(make: () => KvHarness | Promise<KvHarness>): void {
  throw new Error('NotImplemented', { cause: make });
}
