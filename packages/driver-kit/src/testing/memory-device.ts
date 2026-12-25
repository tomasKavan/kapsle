import type { Value } from '@kapsle/client';
import type { BoundEndpoint, CallOutcome, Codec, EndpointType, Request } from '@kapsle/module-sdk';

import type { DeviceFields } from '../device-fields.js';
import type { AnyHandlers } from '../field-slot.js';
import { SourceUnreachable } from '../source-unreachable.js';
import type { FixtureDevice } from './fixture-device.js';

type Endpoint = EndpointType<unknown, unknown, string>;

interface Bound {
  readonly type: Endpoint;
  handle?: BoundEndpoint<unknown>;
}

/** A value of the test's own, checked where it enters. */
function decode(codec: Codec<unknown>, field: string, value: Value): unknown {
  if (!codec.validate(value)) throw new TypeError(`field ${field}: not a value of its type`);
  return codec.decode(value);
}

/** The `FixtureDevice` of a `FixtureDriver`: the handlers of its fields, backed by memory. */
export class MemoryDevice<F extends DeviceFields> implements FixtureDevice<F> {
  readonly sets: { readonly field: string; readonly value: Value }[] = [];
  readonly calls: { readonly field: string; readonly payload: Value }[] = [];
  readonly #fields = new Map<string, Bound>();
  readonly #values = new Map<string, Value>();
  readonly #outcomes = new Map<string, CallOutcome<Value, string>>();
  #down = false;
  readonly #setReachable: (reachable: boolean) => void;

  /** `setReachable` tells the kit about the device of this source. */
  constructor(setReachable: (reachable: boolean) => void) {
    this.#setReachable = setReachable;
  }

  /** The handlers of the field `key`, which starts with `initial`. */
  handlers(key: string, type: Endpoint, initial: Value | undefined): AnyHandlers {
    this.#fields.set(key, { type });
    if (type.shape === 'method') return { onCall: (_, req) => this.#call(key, type, req) };
    if (initial !== undefined) {
      decode(type.codec, key, initial);
      this.#values.set(key, initial);
    }
    const onGet = (): unknown => {
      this.#reach();
      return decode(type.codec, key, this.value(key));
    };
    if (type.shape === 'reading') return { onGet };
    return {
      onGet,
      onSet: (value, req) => {
        const wire = req.payload ?? null;
        this.sets.push({ field: key, value: wire });
        this.#reach();
        // A channel with its own `set` type says nothing of what its value becomes.
        if (type.setCodec === undefined) this.set(key, wire);
        return value;
      },
    };
  }

  /** The handles of the bound fields, to emit through. */
  connect(handles: Readonly<Record<string, BoundEndpoint<unknown> | undefined>>): void {
    for (const [key, field] of this.#fields) {
      const handle = handles[key];
      if (handle !== undefined) field.handle = handle;
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the signature of 09 §8.1
  value<K extends keyof F>(field: K): Value {
    const value = this.#values.get(String(field));
    // A source with no value yet does not answer.
    if (value === undefined) throw new SourceUnreachable(`no value of ${String(field)}`);
    return value;
  }

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the signature of 09 §8.1
  set<K extends keyof F>(field: K, value: Value): void {
    const key = String(field);
    const bound = this.#fields.get(key);
    if (bound === undefined || bound.type.shape === 'method') {
      throw new TypeError(`field ${key}: has no value`);
    }
    const decoded = decode(bound.type.codec, key, value);
    this.#values.set(key, value);
    bound.handle?.emit(decoded);
  }

  callResult(field: string, outcome: CallOutcome<Value, string>): void {
    this.#outcomes.set(field, outcome);
  }

  unreachable(on = true): void {
    this.#down = on;
    this.#setReachable(!on);
  }

  #reach(): void {
    if (this.#down) throw new SourceUnreachable('the fixture device is unreachable');
  }

  #call(
    key: string,
    type: Extract<Endpoint, { shape: 'method' }>,
    req: Request,
  ): Promise<CallOutcome<unknown, string>> {
    this.calls.push({ field: key, payload: req.payload ?? null });
    if (this.#down) {
      const detail = 'the fixture device is unreachable';
      return Promise.resolve({ ok: false, kind: 'unreachable', detail });
    }
    const outcome = this.#outcomes.get(key);
    this.#outcomes.delete(key);
    if (outcome === undefined) return Promise.reject(new Error(`field ${key}: no callResult`));
    if (!outcome.ok) return Promise.resolve(outcome);
    return Promise.resolve({ ok: true, result: decode(type.resultCodec, key, outcome.result) });
  }
}
