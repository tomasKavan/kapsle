import type { Limits, WireError, WireRequest, WireResponse } from '@kapsle/client';
import {
  deadlineFrom,
  millis,
  reservedTails,
  type Address,
  type CallHandle,
  type DriverId,
  type Response,
} from '@kapsle/module-sdk';

import type { ApiAddressClaim, ApiAddresses } from './api-addresses.js';
import { askExtension } from './ask-extension.js';
import { progressAddress } from './calls-in-flight.js';
import type { SessionUploads, UploadHold } from './create-uploads.js';
import type { Gate, Prepared, Target } from './gate.js';
import { internalError } from './internal-error.js';
import { introspectFor } from './introspect-hooks.js';
import type { RequestCtx } from './request-ctx.js';
import type { ResponseCtx } from './response-ctx.js';
import type { SessionHostOptions } from './session-host-options.js';
import type { Session } from './session.js';
import type { Subscriber } from './subscriber.js';
import type { Reservation, SubscriptionHub } from './subscription-hub.js';
import { countUploads, swapUploads } from './swap-uploads.js';

/** What the relay of one session host works with. */
export interface Relay extends Pick<
  SessionHostOptions,
  'messaging' | 'extensions' | 'clock' | 'log'
> {
  readonly gate: Gate;
  readonly hub: SubscriptionHub;
  readonly addresses: ApiAddresses;
  readonly limits: Limits;
}

export interface Relayed {
  readonly res: WireResponse;
  /** A `SUBSCRIBE`'s: to activate once `res` is written. */
  readonly subscription?: Reservation;
}

/** An answer without the client's id. */
type Outcome =
  | {
      readonly ok: true;
      readonly body: Extract<WireResponse, { ok: true }>['body'];
      readonly subscription?: Reservation;
    }
  | { readonly ok: false; readonly error: WireError };

function refused(error: WireError): Outcome {
  return { ok: false, error };
}

function internal(
  { log }: Relay,
  msg: string,
  cause: unknown,
  fields: Record<string, unknown>,
): Outcome {
  return refused(internalError(log, msg, cause, fields));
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

/** The time a request has (33 §5). */
function budgetOf({ defaultTimeoutMs, maxTimeoutMs }: Limits, timeoutMs = defaultTimeoutMs) {
  return millis(Math.max(0, Math.min(timeoutMs, maxTimeoutMs)));
}

/** An `Outcome` when nothing is sent to the driver. */
function send(
  { messaging, clock, limits }: Relay,
  session: Session,
  msg: WireRequest,
  method: 'GET' | 'SET' | 'CALL',
  address: Address,
): Promise<Response> | CallHandle | Outcome {
  const { payload, options } = msg;
  const deadline = deadlineFrom(clock, budgetOf(limits, msg.timeoutMs));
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
  }
}

function subscribe(
  { hub }: Relay,
  subscriber: Subscriber,
  msg: WireRequest,
  target: Target,
): Outcome {
  const introspect = target.kind === 'driver' && target.tail === reservedTails.introspect;
  const options = introspect ? msg.options : undefined;
  const reserved = hub.reserve(subscriber, msg.address, target, options);
  return 'activate' in reserved
    ? { ok: true, body: null, subscription: reserved }
    : refused(reserved);
}

/**
 * A `CALL` in flight. Its progress is there for the session until the response, which ends what the
 * session subscribed of it (05 §7.2).
 */
async function followCall(
  { hub }: Relay,
  subscriber: Subscriber,
  clientId: string,
  driver: DriverId,
  handle: CallHandle,
): Promise<Response> {
  subscriber.calls.set(clientId, { driver, id: handle.id });
  try {
    return await handle;
  } finally {
    subscriber.calls.delete(clientId);
    hub.unsubscribe(subscriber, progressAddress(driver, clientId));
  }
}

/** A request on an extension's own address (33 §7). */
function answerOwn(
  relay: Relay,
  subscriber: Subscriber,
  msg: WireRequest,
  claim: ApiAddressClaim,
): Outcome | Promise<Outcome> {
  const { hub, limits } = relay;
  const { method, address } = msg;
  const { methods } = claim.decl;
  if (method === 'UNSUBSCRIBE' && methods.includes('SUBSCRIBE')) {
    return refused({ kind: 'not-subscribed', detail: `${address} is not subscribed` });
  }
  const unknown = refused({ kind: 'unknown-address', detail: `nothing is at ${address}` });
  if (method === 'UNSUBSCRIBE' || !methods.includes(method)) return unknown;
  const { session } = subscriber;
  const answers = claim.extension.onApiRequest !== undefined;
  if (method !== 'SUBSCRIBE') {
    if (!answers) return unknown;
    return askExtension(relay, claim, session, msg, budgetOf(limits, msg.timeoutMs));
  }
  // the read has the default, as a driver's (33 §6.2)
  const read = () =>
    askExtension(relay, claim, session, { ...msg, method: 'GET' }, budgetOf(limits));
  const reserved = hub.reserve(subscriber, address, {
    kind: 'api',
    address,
    ...(answers ? { read } : {}),
  });
  return 'activate' in reserved
    ? { ok: true, body: null, subscription: reserved }
    : refused(reserved);
}

/** `$upload` takes a `CALL` only (33 §4). */
function grantUpload(uploads: SessionUploads, msg: WireRequest): Outcome {
  if (msg.method !== 'CALL') {
    return refused({ kind: 'unknown-address', detail: `nothing is at ${msg.address}` });
  }
  if (Object.keys(msg.options ?? {}).length > 0) {
    return refused({ kind: 'bad-payload', detail: 'a CALL takes no options' });
  }
  const granted = uploads.grant(msg.payload);
  return granted.ok ? granted : refused(granted.error);
}

/**
 * `msg` as the driver gets it, with the hold on the bytes it carries; or the error when those are
 * too many, or a ref in it has none (33 §5, §9).
 */
function withUploads(
  uploads: SessionUploads | undefined,
  msg: WireRequest,
): { readonly msg: WireRequest; readonly hold?: UploadHold } | { readonly error: WireError } {
  if (uploads === undefined || msg.payload === undefined) return { msg };
  const hold = uploads.hold(countUploads(msg.payload));
  if (hold === undefined) return { error: { kind: 'ws', code: 'upload-limit' } };
  let payload: WireRequest['payload'];
  try {
    payload = swapUploads(msg.payload, uploads);
  } finally {
    // nothing will be sent
    if (payload === undefined) hold.free();
  }
  return payload === undefined
    ? { error: { kind: 'ws', code: 'upload-unknown' } }
    : { msg: { ...msg, payload }, hold };
}

/** An extension's own address, or the gate and then the driver (33 §5). */
async function answer(
  relay: Relay,
  subscriber: Subscriber,
  clientId: string,
  msg: WireRequest,
  prepared: Prepared,
): Promise<Outcome> {
  const { method } = msg;
  // what a session holds it may always give up
  if (method === 'UNSUBSCRIBE' && relay.hub.unsubscribe(subscriber, msg.address)) {
    return { ok: true, body: null };
  }
  // an address with a `:` is a driver's (33 §4)
  const claim = msg.address.includes(':') ? undefined : relay.addresses.find(msg.address);
  if (claim !== undefined) return answerOwn(relay, subscriber, msg, claim);
  if (msg.address === '$upload' && subscriber.uploads !== undefined) {
    return grantUpload(subscriber.uploads, msg);
  }
  const checked = prepared.check(msg, subscriber.calls);
  if (!checked.ok) return refused(checked.error);
  const { target } = checked;
  if (method === 'UNSUBSCRIBE') {
    return refused({ kind: 'not-subscribed', detail: `${msg.address} is not subscribed` });
  }
  if (method === 'SUBSCRIBE') return subscribe(relay, subscriber, msg, target);
  if (target.kind === 'links') {
    return method === 'GET'
      ? { ok: true, body: relay.gate.links().map(({ driver, up }) => ({ driver, up })) }
      : refused({ kind: 'unknown-address', detail: `nothing is at ${msg.address}` });
  }
  const { session } = subscriber;
  const swapped = withUploads(subscriber.uploads, msg);
  if ('error' in swapped) return refused(swapped.error);
  let res: Response | undefined;
  try {
    const sent = send(relay, session, swapped.msg, method, target.address);
    if (!('then' in sent)) return sent;
    res = await ('id' in sent
      ? followCall(relay, subscriber, clientId, target.driver, sent)
      : sent);
  } finally {
    // the driver may still hold the bytes of a request it did not answer in time (33 §9)
    if (res?.ok === false && res.error.kind === 'deadline-exceeded') {
      swapped.hold?.keepUntilRemoved();
    } else {
      swapped.hold?.free();
    }
  }
  if (res.ok) {
    const body = checked.filter(res.body);
    if (target.tail !== reservedTails.introspect) return { ok: true, body };
    return { ok: true, body: introspectFor(relay.extensions, session, target.driver, body) };
  }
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
  subscriber: Subscriber,
  sent: WireRequest,
): Promise<Relayed> {
  const { session } = subscriber;
  const re = sent.id;
  const failed = (error: unknown): Outcome =>
    internal(relay, 'request failed', error, { address: sent.address });
  let subscription: Reservation | undefined;
  try {
    const prepared = relay.gate.prepare(sent);
    const hooked = await beforeHooks(relay, session, sent, prepared.msg);
    let outcome = hooked.answer;
    try {
      outcome ??= await answer(relay, subscriber, re, hooked.msg, prepared);
    } catch (error) {
      outcome = failed(error);
    }
    let response: WireResponse;
    if (outcome.ok) {
      subscription = outcome.subscription;
      response = { re, ok: true, body: outcome.body };
    } else {
      response = { re, ...outcome };
    }
    const res = afterHooks(relay, session, hooked.msg, response);
    if (subscription === undefined) return { res };
    if (res.ok) return { res, subscription };
    subscription.cancel();
    return { res };
  } catch (error) {
    subscription?.cancel();
    const res: WireResponse = { re, ...failed(error) };
    return { res };
  }
}
