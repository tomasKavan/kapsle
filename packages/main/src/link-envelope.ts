import { isInstanceId } from '@kapsle/module-sdk';
import type { ErrorKind, Event, Millis, Request, Response, Value } from '@kapsle/module-sdk';
import { z } from 'zod';

/**
 * A `Request` as it crosses a link. `deadline` is the time left when it was sent; the receiver
 * rebuilds its own `Deadline` from it (07 §6.3).
 */
export type WireRequest = Omit<Request, 'deadline'> & { readonly deadline: Millis };

/** What one frame carries after the hello. */
export type LinkEnvelope = WireRequest | Response | Event;

// A `Record`, so a new `ErrorKind` does not compile until it is listed.
const errorKinds: Record<ErrorKind, true> = {
  'unknown-address': true,
  'unsupported-method': true,
  'bad-payload': true,
  'not-subscribed': true,
  'not-ready': true,
  unreachable: true,
  timeout: true,
  'deadline-exceeded': true,
  'link-down': true,
  'internal-error': true,
  'domain-error': true,
};

const id = z.string().min(1);
const instanceId = z.string().refine(isInstanceId);
// `driverId:tail`, the tail opaque (05 §3).
const address = z.string().refine((text) => {
  const colon = text.indexOf(':');
  return colon > 0 && isInstanceId(text.slice(0, colon));
});
// It came out of `JSON.parse`, so whatever is there is a `Value`; the key must be there.
const anyValue = z.custom<Value>((member) => member !== undefined);
// Not `z.record`: it skips a `__proto__` key.
const bag = z.custom<Value>(
  (member) => typeof member === 'object' && member !== null && !Array.isArray(member),
);

const request = z.object({
  v: z.literal(1),
  id,
  address,
  method: z.enum(['GET', 'SET', 'CALL', 'SUBSCRIBE', 'UNSUBSCRIBE']),
  payload: anyValue.optional(),
  options: bag.optional(),
  deadline: z.number().nonnegative(),
  origin: z.object({
    instanceId,
    instanceType: z.enum(['driver', 'api']),
    client: z.string().optional(),
  }),
});

const responseError = z.union([
  z.object({ kind: z.literal('domain-error'), domainErrorKind: z.string(), detail: z.string() }),
  z.object({
    kind: z.string().refine((kind) => kind !== 'domain-error' && Object.hasOwn(errorKinds, kind)),
    detail: z.string(),
  }),
]);

const response = z.discriminatedUnion('ok', [
  z.object({ v: z.literal(1), id, re: id, ok: z.literal(true), body: anyValue }),
  z.object({ v: z.literal(1), id, re: id, ok: z.literal(false), error: responseError }),
]);

const event = z.object({
  v: z.literal(1),
  from: instanceId,
  address,
  seq: z.number().int().nonnegative(),
  value: anyValue,
});

const shape = z.union([request, response, event]);

const envelope = z.custom<LinkEnvelope>().refine((frame) => shape.safeParse(frame).success);

/** Shape only. Never throws. */
export function isLinkEnvelope(frame: unknown): frame is LinkEnvelope {
  return envelope.safeParse(frame).success;
}
