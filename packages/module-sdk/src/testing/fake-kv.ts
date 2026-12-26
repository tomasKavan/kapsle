import type { Value } from '@kapsle/client';

import { parseAddress } from '../address.js';
import type { Request, Response, ResponseError } from '../envelope.js';
import { messageId } from '../message-id.js';
import { toValue } from '../to-value.js';
import type { ValueType } from '../value-type.js';
import { Values } from '../values.js';

/** The methods of the kv-store (10 §3). */
export type KvMethod = 'get' | 'has' | 'set' | 'delete' | 'list' | 'batch';

const methods: readonly KvMethod[] = ['get', 'has', 'set', 'delete', 'list', 'batch'];

type Outcome =
  | { readonly ok: true; readonly body: Value }
  | { readonly ok: false; readonly error: ResponseError };

const keyArgs = Values.struct({ key: Values.string() });
const setArgs = Values.struct({
  key: Values.string(),
  value: Values.json(),
  sensitive: Values.optional(Values.bool()),
});
const batchArgs = Values.struct({
  ops: Values.array(Values.union('op', { set: setArgs, delete: keyArgs })),
});

/**
 * A kv-store in memory, a peer for `FakeMessaging` (10 §12.1). It holds one namespace, the
 * caller's.
 */
export class FakeKv {
  readonly #data: Map<string, Value>;
  readonly #calls: { readonly method: KvMethod; readonly args: unknown }[] = [];
  readonly #failures = new Map<KvMethod, { readonly error: ResponseError; times: number }>();
  #messages = 0;

  constructor(initial?: Readonly<Record<string, Value>>) {
    this.#data = new Map(
      Object.entries(initial ?? {}).map(([key, value]) => [key, toValue(value)]),
    );
  }

  /** What is stored. */
  get data(): ReadonlyMap<string, Value> {
    return this.#data;
  }

  /** Every call, in order. */
  get calls(): readonly { readonly method: KvMethod; readonly args: unknown }[] {
    return this.#calls;
  }

  /** Answers the six methods of 10 §3. */
  onRequest(req: Request): Promise<Response> {
    this.#messages += 1;
    const id = messageId(`fake-kv-${String(this.#messages)}`);
    return Promise.resolve({ v: 1, id, re: req.id, ...this.#answer(req) });
  }

  /** The next `times` calls of `method` answer `error`. */
  fail(method: KvMethod, error: ResponseError, times = 1): void {
    this.#failures.set(method, { error, times });
  }

  /** Records the call, and answers it unless `fail` said otherwise. */
  #answer({ address, payload }: Request): Outcome {
    const { tail } = parseAddress(address);
    const method = methods.find((name) => name === tail);
    if (method === undefined) return failed('unknown-address', 'no such method');
    this.#calls.push({ method, args: payload });
    const failure = this.#failures.get(method);
    if (failure === undefined || failure.times <= 0) return this.#apply(method, payload);
    failure.times -= 1;
    return { ok: false, error: failure.error };
  }

  #apply(method: KvMethod, payload: Value | undefined): Outcome {
    switch (method) {
      case 'get':
        return withArgs(keyArgs, payload, ({ key }) => this.#get(key));
      case 'has':
        return withArgs(keyArgs, payload, ({ key }) => ok(this.#data.has(key)));
      case 'set':
        return withArgs(setArgs, payload, ({ key, value }) => {
          const stored = toValue(value);
          this.#data.set(key, stored);
          return ok(stored);
        });
      case 'delete':
        return withArgs(keyArgs, payload, ({ key }) => {
          this.#data.delete(key);
          return ok(true);
        });
      case 'list':
        return ok([...this.#data.keys()]);
      case 'batch':
        return withArgs(batchArgs, payload, ({ ops }) => {
          for (const op of ops) {
            if (op.op === 'set') this.#data.set(op.key, toValue(op.value));
            else this.#data.delete(op.key);
          }
          return ok(true);
        });
    }
  }

  #get(key: string): Outcome {
    const value = this.#data.get(key);
    if (value !== undefined) return ok(value);
    const detail = `no such key: ${key}`;
    return {
      ok: false,
      error: { kind: 'domain-error', domainErrorKind: 'key-not-found', detail },
    };
  }
}

/** Parses the whole of the args before anything runs. */
function withArgs<T>(
  type: ValueType<T>,
  payload: Value | undefined,
  run: (args: T) => Outcome,
): Outcome {
  const wire = payload ?? null;
  if (!type.codec.validate(wire)) return failed('bad-payload', 'the args do not match');
  return run(type.codec.decode(wire));
}

function ok(body: Value): Outcome {
  return { ok: true, body };
}

function failed(kind: 'bad-payload' | 'unknown-address', detail: string): Outcome {
  return { ok: false, error: { kind, detail } };
}
