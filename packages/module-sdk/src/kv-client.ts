import type { Value } from '@kapsle/client';

import type { DriverId } from './driver-id.js';
import type { KvOp } from './kv-op.js';
import type { MessagingHandle } from './messaging-handle.js';

/**
 * The kv-store as a module calls it (10 §4). A method rejects with the `ResponseError` of a failed
 * request.
 */
export interface KvClient {
  /** `undefined` when there is no such key. */
  get(key: string): Promise<Value | undefined>;
  has(key: string): Promise<boolean>;
  /** Give `sensitive` on every write: without it the key moves to the main file (10 §7). */
  set(key: string, value: Value, options?: { readonly sensitive?: boolean }): Promise<void>;
  delete(key: string): Promise<void>;
  list(): Promise<readonly string[]>;
  /** All ops or none, applied in order. */
  batch(ops: readonly KvOp[]): Promise<void>;
}

/** A client of the kv-store `driver`, `kv` by default, which the instance links (10 §4). */
export function kvClient(messaging: MessagingHandle, driver?: DriverId): KvClient {
  throw new Error('NotImplemented', { cause: [messaging, driver] });
}
