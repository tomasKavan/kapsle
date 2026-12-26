import { z } from 'zod';

import type { Control } from './control.js';
import type { ServerHello } from './server-hello.js';
import type { WireError } from './wire-error.js';
import type { WireEvent } from './wire-event.js';
import type { WireResponse } from './wire-response.js';

/** A frame of the api, told apart by its fields (33 §3). Not exported. */
export type ServerFrame =
  | { readonly kind: 'hello'; readonly hello: ServerHello }
  | { readonly kind: 'control'; readonly msg: Control }
  | { readonly kind: 'response'; readonly response: WireResponse }
  | { readonly kind: 'event'; readonly event: WireEvent };

// Errors are loose: a `ClientError` carries the error as it is (33 §3.1).
const wireError: z.ZodType<WireError> = z.union([
  z.looseObject({
    kind: z.literal('domain-error'),
    domainErrorKind: z.string(),
    detail: z.string(),
  }),
  z.looseObject({ kind: z.literal('internal-error'), ref: z.string() }),
  z.looseObject({ kind: z.string(), code: z.string(), detail: z.exactOptional(z.string()) }),
  z.looseObject({
    kind: z.enum([
      'unknown-address',
      'unsupported-method',
      'bad-payload',
      'not-subscribed',
      'not-ready',
      'unreachable',
      'timeout',
      'deadline-exceeded',
      'link-down',
      'internal-error',
    ]),
    detail: z.string(),
  }),
]);

const serverHello = z.object({
  type: z.literal('hello'),
  v: z.literal(1),
  apiId: z.string(),
  kapsleVersion: z.string(),
  session: z.string(),
  limits: z.object({
    maxMessageBytes: z.number(),
    maxSubscriptions: z.number(),
    defaultTimeoutMs: z.number(),
    maxTimeoutMs: z.number(),
  }),
});

const control = z.object({ type: z.string() }).catchall(z.json());

const response = z.discriminatedUnion('ok', [
  z.object({ re: z.string(), ok: z.literal(true), body: z.json() }),
  z.object({ re: z.string(), ok: z.literal(false), error: wireError }),
]);

const event = z.object({
  address: z.string(),
  seq: z.exactOptional(z.number()),
  value: z.exactOptional(z.json()),
  error: z.exactOptional(wireError),
});

/** `null` for what the client does not know; it is ignored (33 §12). Not exported. */
export function parseServerFrame(frame: string): ServerFrame | null {
  const data = parseJson(frame);
  if (typeof data !== 'object' || data === null) return null;
  if ('type' in data) {
    if (data.type === 'hello') {
      const hello = serverHello.safeParse(data);
      return hello.success ? { kind: 'hello', hello: hello.data } : null;
    }
    const msg = control.safeParse(data);
    return msg.success ? { kind: 'control', msg: msg.data } : null;
  }
  if ('re' in data) {
    const parsed = response.safeParse(data);
    return parsed.success ? { kind: 'response', response: parsed.data } : null;
  }
  const parsed = event.safeParse(data);
  return parsed.success ? { kind: 'event', event: parsed.data } : null;
}

function parseJson(frame: string): unknown {
  try {
    return JSON.parse(frame);
  } catch {
    return null;
  }
}
