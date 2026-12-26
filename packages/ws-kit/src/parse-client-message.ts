import type { Control, Value, WireProof, WireRequest } from '@kapsle/client';
import { z } from 'zod';

/** A frame from a client, by its kind (33 §3). */
export type ClientMessage =
  | { readonly kind: 'control'; readonly msg: Control }
  | { readonly kind: 'request'; readonly request: WireRequest }
  | { readonly kind: 'invalid' };

// JSON.parse made it, so it is a Value; z.json() recurses and overflows on a deeply nested frame.
const value = z.custom<Value>();

const control = z.object({ type: z.string() }).catchall(value);

const request = z.object({
  id: z.string(),
  address: z.string(),
  method: z.enum(['GET', 'SET', 'CALL', 'SUBSCRIBE', 'UNSUBSCRIBE']),
  payload: value.optional(),
  options: z.record(z.string(), value).optional(),
  timeoutMs: z.number().optional(),
  proof: z
    .object({
      nonce: z.string(),
      kind: z.enum(['uv', 'pin', 'ack', 'password']),
      keyId: z.string().optional(),
      sig: z.string().optional(),
      pin: z.string().optional(),
      password: z.string().optional(),
    })
    .optional(),
});

/** A key JSON did not have stays absent in the request. */
function wireProof({
  nonce,
  kind,
  keyId,
  sig,
  pin,
  password,
}: NonNullable<z.infer<typeof request>['proof']>): WireProof {
  return {
    nonce,
    kind,
    ...(keyId === undefined ? {} : { keyId }),
    ...(sig === undefined ? {} : { sig }),
    ...(pin === undefined ? {} : { pin }),
    ...(password === undefined ? {} : { password }),
  };
}

function wireRequest({
  id,
  address,
  method,
  payload,
  options,
  timeoutMs,
  proof,
}: z.infer<typeof request>): WireRequest {
  return {
    id,
    address,
    method,
    ...(payload === undefined ? {} : { payload }),
    ...(options === undefined ? {} : { options }),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(proof === undefined ? {} : { proof: wireProof(proof) }),
  };
}

function parseJson(frame: string): unknown {
  try {
    return JSON.parse(frame);
  } catch {
    // no message is undefined, so the schemas below refuse it
    return undefined;
  }
}

/** Parses one text frame from a client. */
export function parseClientMessage(frame: string): ClientMessage {
  const json = parseJson(frame);
  // `type` first: the kinds are told apart by their fields (33 §3)
  const asControl = control.safeParse(json);
  if (asControl.success) return { kind: 'control', msg: asControl.data };
  const asRequest = request.safeParse(json);
  return asRequest.success
    ? { kind: 'request', request: wireRequest(asRequest.data) }
    : { kind: 'invalid' };
}
