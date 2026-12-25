import type { Value } from '@kapsle/client';
import {
  isDriverKitChange,
  isDriverKitIntrospection,
  reservedTails,
  type DriverKitChange,
  type DriverKitIntrospection,
  type Generation,
} from '@kapsle/module-sdk';
import type { FakeContext } from '@kapsle/module-sdk/testing';

import { send } from './dispatch-fixtures.js';

/** The body of `GET $introspect`, with `since` when given. */
export async function introspect(ctx: FakeContext, since?: Generation): Promise<Value> {
  const extra = since === undefined ? {} : { options: { since: { ...since } } };
  const res = await send(ctx, 'GET', reservedTails.introspect, extra);
  if (!res.ok) throw new Error(`$introspect answered ${res.error.kind}: ${res.error.detail}`);
  return res.body;
}

function asFull(body: Value): DriverKitIntrospection {
  if (!isDriverKitIntrospection(body)) {
    throw new Error(`not a full answer: ${JSON.stringify(body)}`);
  }
  return body;
}

function asChange(body: Value): DriverKitChange {
  if (!isDriverKitChange(body)) throw new Error(`not a change: ${JSON.stringify(body)}`);
  return body;
}

/** The answer to `GET $introspect`, which must be a `full`. */
export async function full(ctx: FakeContext, since?: Generation): Promise<DriverKitIntrospection> {
  return asFull(await introspect(ctx, since));
}

/** The answer to `GET $introspect` with `since`, which must be a `change`. */
export async function changeSince(ctx: FakeContext, since: Generation): Promise<DriverKitChange> {
  return asChange(await introspect(ctx, since));
}

/** The changes emitted on `$introspect` so far, oldest first. */
export async function emitted(ctx: FakeContext): Promise<readonly DriverKitChange[]> {
  // An emit may be deferred, as the current value of a new binding is.
  await new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });
  return ctx.messaging.events
    .filter((event) => event.address === `${ctx.id}:${reservedTails.introspect}`)
    .map((event) => asChange(event.value));
}
