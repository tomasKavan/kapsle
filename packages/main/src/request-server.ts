// The listening side of the dispatcher: requests to the handler, subscriptions and events (05 §4, §7).
import { randomUUID } from 'node:crypto';

import {
  address,
  covers,
  deadlineFrom,
  messageId,
  millis,
  parseAddress,
  remaining,
  reservedTails,
  seq,
  tail as toTail,
} from '@kapsle/module-sdk';
import type {
  Address,
  Clock,
  DriverId,
  Event,
  Logger,
  MessageId,
  MessagingHandle,
  Request,
  Response,
  Tail,
  Value,
} from '@kapsle/module-sdk';
import { z } from 'zod';

import { answered, failed } from './dispatcher-responses.js';
import type { WireRequest } from './link-envelope.js';
import type { LinkPeer, LinkPeerHandlers } from './link-listener.js';
import { pendingAnswer, type PendingAnswer } from './pending-answer.js';
import { createRepeatCounter } from './repeat-counter.js';

/** What a driver's messaging does for those linked to it. */
export interface RequestServer extends Pick<
  MessagingHandle,
  'onRequest' | 'onSubscribe' | 'emit' | 'reportProgress'
> {
  accept(peer: LinkPeer): LinkPeerHandlers;
  /** Ends every wait for the handler. The links are closed by their listener. */
  close(): void;
}

export interface RequestServerOptions {
  readonly instanceId: DriverId;
  readonly clock: Clock;
  readonly log: Logger;
}

type Handler = (req: Request) => Promise<Response>;

/** One link and what is known of it; gone with the link (05 §7.1). */
interface Subscriber {
  readonly peer: LinkPeer;
  /** A new token for each `SUBSCRIBE`, to tell a replaced one. */
  readonly subscriptions: Map<Tail, object>;
  /** Events held back by backpressure, the latest of each address (05 §7.1). */
  readonly waiting: Map<Address, Event>;
}

// A handler sees the tail alone, as the `address` of its request (05 §4).
const handlerAddress = z.custom<Address>((value) => typeof value === 'string');
const allProgress = toTail('$getCallProgress');

export function createRequestServer(options: RequestServerOptions): RequestServer {
  const { instanceId, clock, log } = options;
  const subscribers = new Set<Subscriber>();
  const pending = new Set<PendingAnswer>();
  /** The latest progress of each `CALL` in flight, by its progress tail (05 §7.2). */
  const progress = new Map<Tail, Value>();
  /** The `seq` of the last emit of each tail. */
  const emitted = new Map<Tail, number>();
  const failures = createRepeatCounter();
  let handler: Handler | undefined;
  let expand = (pattern: Tail): readonly Tail[] => [pattern];
  let order = 0;

  const event = (changed: Tail, value: Value): Event => {
    order += 1;
    const from = instanceId;
    return { v: 1, from, address: address(from, changed), seq: seq(order), value };
  };

  const deliver = (subscriber: Subscriber, next: Event): void => {
    const { peer, waiting } = subscriber;
    if (!peer.isBlocked() && waiting.size === 0) {
      peer.send(next);
      return;
    }
    // Deleted first, so the events leave in the order of their `seq`.
    waiting.delete(next.address);
    waiting.set(next.address, next);
  };

  const flush = ({ peer, waiting }: Subscriber): void => {
    for (const [key, next] of waiting) {
      if (peer.isBlocked()) return;
      waiting.delete(key);
      peer.send(next);
    }
  };

  const covered = (subscriber: Subscriber, changed: Tail): boolean =>
    [...subscriber.subscriptions.keys()].some((pattern) => covers(pattern, changed));

  const publish = (changed: Tail, value: Value): void => {
    const next = event(changed, value);
    emitted.set(changed, order);
    for (const subscriber of subscribers) {
      if (covered(subscriber, changed)) deliver(subscriber, next);
    }
  };

  const logFailure = (req: Request, tail: Tail, error: unknown): void => {
    const count = failures(JSON.stringify([req.method, tail]));
    if (count !== undefined) {
      log.error('request handler failed', error, { address: tail, count });
    }
  };

  /** Runs `handle` for `req`, within its deadline. Never rejects. */
  const ask = (req: Request, tail: Tail, handle: Handler): Promise<Response> => {
    const late = (): Response => failed(req.id, 'deadline-exceeded', 'no answer in time');
    if (remaining(clock, req.deadline) === 0) return Promise.resolve(late());
    const answer = pendingAnswer(clock, req.deadline, late);
    pending.add(answer);
    // In an executor, a handler that throws rejects like one that returns a rejection.
    new Promise<Response>((resolve) => {
      resolve(handle({ ...req, address: handlerAddress.parse(tail) }));
    }).then(
      (res) => {
        answer.finish({ ...res, id: messageId(randomUUID()), re: req.id });
      },
      (error: unknown) => {
        logFailure(req, tail, error);
        answer.finish(failed(req.id, 'internal-error', 'the handler failed'));
      },
    );
    return answer.response.finally(() => pending.delete(answer));
  };

  /** Forgets the progress of a call and every subscription to it (05 §7.2). */
  const endProgress = (tail: Tail): void => {
    progress.delete(tail);
    emitted.delete(tail);
    for (const { subscriptions, waiting } of subscribers) {
      subscriptions.delete(tail);
      waiting.delete(address(instanceId, tail));
    }
  };

  const serveProgress = (subscriber: Subscriber, req: Request, tail: Tail): void => {
    const { peer, subscriptions } = subscriber;
    const value = progress.get(tail);
    const unknown = (): boolean => peer.send(failed(req.id, 'unknown-address', 'no such call'));
    if (req.method === 'GET') {
      if (value === undefined) unknown();
      else peer.send(answered(req.id, value));
    } else if (req.method === 'SUBSCRIBE') {
      if (value === undefined) unknown();
      else {
        subscriptions.set(tail, {});
        peer.send(answered(req.id, null));
        deliver(subscriber, event(tail, value));
      }
    } else if (req.method === 'UNSUBSCRIBE') unsubscribe(subscriber, req, tail);
    else peer.send(failed(req.id, 'unsupported-method', 'GET and subscribe only'));
  };

  const subscribe = async (
    subscriber: Subscriber,
    req: Request,
    pattern: Tail,
    handle: Handler,
  ): Promise<void> => {
    const { peer, subscriptions } = subscriber;
    const token = {};
    subscriptions.set(pattern, token);
    const before = order;
    let tails: readonly Tail[];
    try {
      tails = expand(pattern);
    } catch (error) {
      logFailure(req, pattern, error);
      subscriptions.delete(pattern);
      peer.send(failed(req.id, 'internal-error', 'the handler failed'));
      return;
    }
    // A new subscription starts with the current value of what it covers (05 §7.1).
    const current = await Promise.all(
      tails.map(async (tail) => ({
        tail,
        res: await ask({ ...req, method: 'GET' }, tail, handle),
      })),
    );
    // Replaced or ended meanwhile: the values are no longer wanted.
    if (subscriptions.get(pattern) !== token) {
      peer.send(answered(req.id, null));
      return;
    }
    const errors = current.flatMap(({ tail, res }) => (res.ok ? [] : [{ tail, error: res.error }]));
    // The consumer replays it once the driver is ready (05 §11).
    const notReady = errors.find(({ error }) => error.kind === 'not-ready');
    if (notReady !== undefined) subscriptions.delete(pattern);
    else {
      for (const { tail, error } of errors) {
        log.warn('no current value for a subscription', { address: tail, kind: error.kind });
      }
    }
    const refusal = notReady ?? errors[0];
    peer.send(
      refusal === undefined
        ? answered(req.id, null)
        : { v: 1, id: messageId(randomUUID()), re: req.id, ok: false, error: refusal.error },
    );
    if (notReady !== undefined) return;
    // After any other error the subscription stays: later emits still arrive (05 §7.1, 09 §3.6).
    for (const { tail, res } of current) {
      // An emit made meanwhile is newer than this answer.
      if (res.ok && (emitted.get(tail) ?? 0) <= before) {
        deliver(subscriber, event(tail, res.body));
      }
    }
  };

  const unsubscribe = (subscriber: Subscriber, req: Request, pattern: Tail): void => {
    const { peer, subscriptions, waiting } = subscriber;
    if (!subscriptions.delete(pattern)) {
      peer.send(failed(req.id, 'not-subscribed', 'not subscribed'));
      return;
    }
    for (const key of waiting.keys()) {
      if (!covered(subscriber, parseAddress(key).tail)) waiting.delete(key);
    }
    peer.send(answered(req.id, null));
  };

  const call = async (peer: LinkPeer, req: Request, tail: Tail, handle: Handler): Promise<void> => {
    const progressTail = req.method === 'CALL' ? reservedTails.getCallProgress(req.id) : undefined;
    // In place before the handler runs, so it can report at once.
    if (progressTail !== undefined) progress.set(progressTail, { progress: 0 });
    const res = await ask(req, tail, handle);
    if (progressTail !== undefined) endProgress(progressTail);
    peer.send(res);
  };

  const serve = (subscriber: Subscriber, wire: WireRequest): void => {
    const { peer, subscriptions } = subscriber;
    const { client } = wire.origin;
    const req: Request = {
      v: 1,
      id: wire.id,
      address: wire.address,
      method: wire.method,
      ...(wire.payload === undefined ? {} : { payload: wire.payload }),
      ...(wire.options === undefined ? {} : { options: wire.options }),
      deadline: deadlineFrom(clock, millis(wire.deadline)),
      // Who calls comes from the hello, whatever the request says (05 §11).
      origin: {
        instanceId: peer.hello.instanceId,
        instanceType: peer.hello.instanceType,
        ...(client === undefined ? {} : { client }),
      },
    };
    const { tail } = parseAddress(req.address);
    const handle = handler;
    if (handle === undefined) {
      peer.send(failed(req.id, 'not-ready', 'no onRequest yet'));
    } else if (
      req.options?.['since'] !== undefined &&
      !(req.method === 'GET' && tail === reservedTails.introspect)
    ) {
      peer.send(failed(req.id, 'bad-payload', 'since is valid only on GET $introspect'));
    } else if (tail === reservedTails.subscriptions) {
      const own = [...subscriptions.keys()].map((pattern) => address(instanceId, pattern));
      peer.send(
        req.method === 'GET'
          ? answered(req.id, own)
          : failed(req.id, 'unsupported-method', 'GET only'),
      );
    } else if (covers(allProgress, tail)) {
      serveProgress(subscriber, req, tail);
    } else if (req.method === 'SUBSCRIBE') {
      void subscribe(subscriber, req, tail, handle);
    } else if (req.method === 'UNSUBSCRIBE') {
      unsubscribe(subscriber, req, tail);
    } else {
      void call(peer, req, tail, handle);
    }
  };

  return {
    accept(peer) {
      const subscriber: Subscriber = { peer, subscriptions: new Map(), waiting: new Map() };
      subscribers.add(subscriber);
      return {
        onEnvelope(envelope) {
          // Only requests come from the connecting side.
          if ('method' in envelope) serve(subscriber, envelope);
        },
        onClose() {
          subscribers.delete(subscriber);
        },
        onDrain() {
          flush(subscriber);
        },
      };
    },
    onRequest(next) {
      handler = next;
    },
    onSubscribe(next) {
      expand = next;
    },
    emit(changed, value) {
      publish(toTail(changed), value);
    },
    reportProgress(callId: MessageId, fraction, description) {
      const tail = reservedTails.getCallProgress(callId);
      if (!progress.has(tail)) return;
      const value = {
        progress: fraction > 0 ? Math.min(fraction, 1) : 0,
        ...(description === undefined ? {} : { description }),
      };
      progress.set(tail, value);
      publish(tail, value);
    },
    close() {
      for (const answer of pending) {
        answer.finish(failed(messageId(randomUUID()), 'link-down', 'closed'));
      }
    },
  };
}
