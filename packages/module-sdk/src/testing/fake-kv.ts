import type { Value } from '@kapsle/client';

import type { Request, Response, ResponseError } from '../envelope.js';

/** The methods of the kv-store (10 §3). */
export type KvMethod = 'get' | 'has' | 'set' | 'delete' | 'list' | 'batch';

/**
 * A kv-store in memory, a peer for `FakeMessaging` (10 §12.1). It holds one namespace, the
 * caller's.
 */
export class FakeKv {
  constructor(initial?: Readonly<Record<string, Value>>) {
    throw new Error('NotImplemented', { cause: initial });
  }

  /** What is stored. */
  get data(): ReadonlyMap<string, Value> {
    throw new Error('NotImplemented');
  }

  /** Every call, in order. */
  get calls(): readonly { readonly method: KvMethod; readonly args: unknown }[] {
    throw new Error('NotImplemented');
  }

  /** Answers the six methods of 10 §3. */
  onRequest(req: Request): Promise<Response> {
    throw new Error('NotImplemented', { cause: req });
  }

  /** The next `times` calls of `method` answer `error`. */
  fail(method: KvMethod, error: ResponseError, times = 1): void {
    throw new Error('NotImplemented', { cause: [method, error, times] });
  }
}
