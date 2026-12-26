import type { Value } from '@kapsle/client';
import { z } from 'zod';

import { address, tail } from './address.js';
import { bodyOf } from './body-of.js';
import { driverId, type DriverId } from './driver-id.js';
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
export function kvClient(messaging: MessagingHandle, driver: DriverId = driverId('kv')): KvClient {
  const send = (method: string, args?: Value) =>
    messaging.call(address(driver, tail(method)), args);
  const request = async (method: string, args?: Value): Promise<Value> =>
    bodyOf(await send(method, args));

  return {
    get: async (key) => {
      const response = await send('get', { key });
      const missing =
        !response.ok &&
        response.error.kind === 'domain-error' &&
        response.error.domainErrorKind === 'key-not-found';
      return missing ? undefined : bodyOf(response);
    },
    has: async (key) => z.boolean().parse(await request('has', { key })),
    set: async (key, value, options) => {
      await request('set', { ...options, key, value });
    },
    delete: async (key) => {
      await request('delete', { key });
    },
    list: async () => z.array(z.string()).parse(await request('list')),
    batch: async (ops) => {
      await request('batch', { ops });
    },
  };
}
