import { randomUUID } from 'node:crypto';

import type { Limits, WireError, WireRequest, WireResponse } from '@kapsle/client';
import { deadlineFrom, millis, type Address, type Response } from '@kapsle/module-sdk';

import type { Gate, Prepared } from './gate.js';
import type { RequestCtx } from './request-ctx.js';
import type { ResponseCtx } from './response-ctx.js';
import type { SessionHostOptions } from './session-host-options.js';
import type { Session } from './session.js';

/** What the relay of one session host works with. */
export interface Relay extends Pick<
  SessionHostOptions,
  'messaging' | 'extensions' | 'clock' | 'log'
> {
  readonly gate: Gate;
  readonly limits: Limits;
}

/** An answer without the client's id. */
type Outcome =
  | { readonly ok: true; readonly body: Extract<WireResponse, { ok: true }>['body'] }
  | { readonly ok: false; readonly error: WireError };

function refused(error: WireError): Outcome {
  return { ok: false, error };
}

/** Logs what stays inside the daemon and answers its reference (29 §8). */
function internal(
  { log }: Relay,
  msg: string,
  cause: unknown,
  fields: Record<string, unknown>,
): Outcome {
  const ref = randomUUID();
  log.error(msg, cause, { ...fields, ref });
  return refused({ kind: 'internal-error', ref });
}

/** No `answer`: no hook refused, `msg` goes on. */
async function beforeHooks(
  relay: Relay,
  session: Session,
  sent: WireRequest,
  msg: WireRequest,
): Promise<{ readonly msg: WireRequest; readonly answer?: Outcome }> {
  let answer: Outcome | undefined;
  const ctx: RequestCtx = {
    session,
    sent,
    msg,
    refuse: (error) => {
      answer = refused(error);
    },
  };
  for (const { id, extension } of relay.extensions) {
    try {
      await extension.beforeRequest?.(ctx);
    } catch (error) {
      answer = internal(relay, 'beforeRequest failed', error, { extension: id });
    }
    if (answer !== undefined) return { msg: ctx.msg, answer };
  }
  return { msg: ctx.msg };
}

function afterHooks(
  relay: Relay,
  session: Session,
  msg: WireRequest,
  res: WireResponse,
): WireResponse {
  const ctx: ResponseCtx = { session, msg, res };
  for (const { id, extension } of relay.extensions.toReversed()) {
    try {
      extension.afterRequest?.(ctx);
    } catch (error) {
      // what a failed filter left must not go out
      return {
        re: res.re,
        ...internal(relay, 'afterRequest failed', error, { extension: id }),
      };
    }
  }
  return ctx.res;
}

/** An `Outcome` when nothing is sent to the driver. */
function send(
  { messaging, clock, limits }: Relay,
  session: Session,
  msg: WireRequest,
  address: Address,
): PromiseLike<Response> | Outcome {
  const { method, payload, options, timeoutMs = limits.defaultTimeoutMs } = msg;
  const budget = millis(Math.max(0, Math.min(timeoutMs, limits.maxTimeoutMs)));
  const deadline = deadlineFrom(clock, budget);
  const client = messaging.withClient(session.id);
  switch (method) {
    case 'GET':
      return client.get(address, deadline, options);
    case 'SET':
      return payload === undefined
        ? refused({ kind: 'bad-payload', detail: 'a SET needs a payload' })
        : client.set(address, payload, deadline, options);
    case 'CALL':
      return client.call(address, payload, deadline);
    // TODO(#317): subscriptions
    case 'SUBSCRIBE':
    case 'UNSUBSCRIBE':
      return refused({ kind: 'unsupported-method', detail: `${method} is not relayed yet` });
  }
}

/** The gate, then the driver (33 §5). */
async function answer(
  relay: Relay,
  session: Session,
  msg: WireRequest,
  prepared: Prepared,
): Promise<Outcome> {
  const checked = prepared.check(msg);
  if (!checked.ok) return refused(checked.error);
  const sent = send(relay, session, msg, checked.address);
  if (!('then' in sent)) return sent;
  const res = await sent;
  if (res.ok) return { ok: true, body: checked.filter(res.body) };
  if (res.error.kind !== 'internal-error') return refused(res.error);
  const { detail, info } = res.error;
  return internal(relay, 'the driver failed', undefined, { address: msg.address, detail, info });
}

/**
 * Relays one request of an open session to messaging and gives its response (33 §5). A failure
 * inside the api is an `internal-error` response; it does not reject.
 */
export async function relayRequest(
  relay: Relay,
  session: Session,
  sent: WireRequest,
): Promise<WireResponse> {
  const re = sent.id;
  const failed = (error: unknown): Outcome =>
    internal(relay, 'request failed', error, { address: sent.address });
  try {
    const prepared = relay.gate.prepare(sent);
    const hooked = await beforeHooks(relay, session, sent, prepared.msg);
    let outcome = hooked.answer;
    try {
      outcome ??= await answer(relay, session, hooked.msg, prepared);
    } catch (error) {
      outcome = failed(error);
    }
    return afterHooks(relay, session, hooked.msg, { re, ...outcome });
  } catch (error) {
    return { re, ...failed(error) };
  }
}
