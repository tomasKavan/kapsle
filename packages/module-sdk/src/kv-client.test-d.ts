import type { Value } from '@kapsle/client';
import { describe, expectTypeOf, it } from 'vitest';

import type { DriverId } from './driver-id.js';
import { kvClient, type KvClient, type KvOp } from './index.js';
import type { MessagingHandle } from './messaging-handle.js';

describe('[10 §4] kvClient types', () => {
  it('[10 §4] kvClient takes the messaging handle and an optional driver id', () => {
    expectTypeOf(kvClient).toEqualTypeOf<
      (messaging: MessagingHandle, driver?: DriverId) => KvClient
    >();
  });

  it('[10 §4] KvClient has the six methods', () => {
    expectTypeOf<KvClient>().toEqualTypeOf<{
      get(key: string): Promise<Value | undefined>;
      has(key: string): Promise<boolean>;
      set(key: string, value: Value, options?: { readonly sensitive?: boolean }): Promise<void>;
      delete(key: string): Promise<void>;
      list(): Promise<readonly string[]>;
      batch(ops: readonly KvOp[]): Promise<void>;
    }>();
  });

  it('[10 §4] a KvOp is a set with a value or a delete', () => {
    expectTypeOf<KvOp['op']>().toEqualTypeOf<'set' | 'delete'>();
    expectTypeOf<Extract<KvOp, { op: 'set' }>>().toEqualTypeOf<{
      readonly op: 'set';
      readonly key: string;
      readonly value: Value;
      readonly sensitive?: boolean;
    }>();
    expectTypeOf<Extract<KvOp, { op: 'delete' }>>().toEqualTypeOf<{
      readonly op: 'delete';
      readonly key: string;
    }>();
  });
});
