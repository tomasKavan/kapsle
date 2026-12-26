import type { Value } from '@kapsle/client';

import { address, handlerAddress, parseAddress, tail as toTail } from '../address.js';
import type { Address, Tail } from '../address.js';
import { apiId } from '../api-id.js';
import { covers } from '../covers.js';
import { deadlineFrom, remaining, type Deadline } from '../deadline.js';
import { defaultRequestTimeout } from '../default-request-timeout.js';
import { driverId, type DriverId } from '../driver-id.js';
import type { Event, Method, Origin, Request, Response, ResponseError } from '../envelope.js';
import type { Generation } from '../introspection.js';
import { messageId, type MessageId } from '../message-id.js';
import type { CallHandle, MessagingHandle } from '../messaging-handle.js';
import { reservedTails } from '../reserved-tails.js';
import { seq } from '../seq.js';
import type { FakeClock } from './fake-clock.js';

/** Answers the requests to a fake peer. */
export type PeerHandler = (req: Request) => Promise<Response>;

/** Listens to what a driver emits; returns the function that stops listening. */
export type Listen = (listener: (tail: Tail, value: Value) => void) => () => void;

/** The literal tails a pattern covers now (05 §7.1). */
export type Expand = (pattern: Tail) => readonly Tail[];

/** A driver the module under test links to. */
export type Peer =
  | PeerHandler
  | { readonly onRequest: PeerHandler; readonly onEmit?: Listen; readonly expand?: Expand };

interface Link {
  readonly peer: Exclude<Peer, PeerHandler>;
  up: boolean;
  /** Aborted when the connection drops; a new one for each connection. */
  lost: AbortController;
  /** The `seq` of the last event from the peer. */
  seq: number;
  /** The `seq` of the last emit of each tail. */
  readonly emitted: Map<Tail, number>;
  stop: () => void;
}

interface Subscription {
  readonly onEvent: (event: Event) => void;
}

interface Draft {
  readonly address: Address;
  readonly method: Method;
  readonly payload?: Value | undefined;
  readonly options?: Request['options'];
  readonly deadline?: Deadline | undefined;
  /** Absent: the next one. */
  readonly id?: MessageId;
}

// Whoever plays the consumer in `request()`.
const consumer: Origin = { instanceId: apiId('test'), instanceType: 'api' };

/**
 * A `MessagingHandle` in memory (05 §13). Deadlines run on the given clock. It does not coalesce:
 * every emit is delivered.
 */
export class FakeMessaging implements MessagingHandle {
  readonly #clock: FakeClock;
  readonly #id: DriverId;
  readonly #links = new Map<DriverId, Link>();
  #private: ReadonlySet<DriverId> = new Set();
  readonly #wanted = new Map<Address, Subscription>();
  readonly #linkListeners = new Set<(driver: DriverId, up: boolean) => void>();
  readonly #emitListeners = new Set<(tail: Tail, value: Value) => void>();
  readonly #events: Event[] = [];
  readonly #calls: Request[] = [];
  /** The latest progress of each `CALL` the handler has in flight. */
  readonly #progress = new Map<MessageId, Value>();
  #handler: PeerHandler | undefined;
  #expand: Expand = (pattern) => [pattern];
  #messages = 0;

  /** @param id the driver id of the module under test */
  constructor(clock: FakeClock, id: DriverId = driverId('self')) {
    this.#clock = clock;
    this.#id = id;
  }

  /** Adds a driver this module calls; its link starts up. */
  peer(id: DriverId, peer: Peer): this {
    const old = this.#links.get(id);
    old?.stop();
    old?.lost.abort();
    const link: Link = {
      peer: typeof peer === 'function' ? { onRequest: peer } : peer,
      up: true,
      lost: new AbortController(),
      seq: 0,
      emitted: new Map(),
      stop: () => undefined,
    };
    this.#links.set(id, link);
    const stop = link.peer.onEmit?.((changed, value) => {
      if (!link.up) return;
      link.seq += 1;
      link.emitted.set(changed, link.seq);
      this.#deliver(id, link, changed, value);
    });
    if (stop !== undefined) link.stop = stop;
    this.#connected(id, link);
    return this;
  }

  /** Fires `onLink(id, false)`; calls to the peer answer `link-down`. */
  linkDown(id: DriverId): void {
    const link = this.#link(id);
    if (!link.up) return;
    link.up = false;
    link.lost.abort();
    this.#linkChanged(id, false);
  }

  /** Replays the want-list, then fires `onLink(id, true)`. */
  linkUp(id: DriverId): void {
    const link = this.#link(id);
    if (link.up) return;
    link.up = true;
    link.lost = new AbortController();
    this.#connected(id, link);
  }

  /**
   * The whole list of private peers (05 §4). Fires `onLink`, with the current `up`, for each that
   * changes.
   */
  privateLinks(...ids: DriverId[]): void {
    for (const id of ids) this.#link(id);
    const before = this.#private;
    this.#private = new Set(ids);
    for (const [id, { up }] of this.#links) {
      if (before.has(id) !== this.#private.has(id)) this.#linkChanged(id, up);
    }
  }

  /** The test plays the consumer: goes through the handler given to `onRequest`. */
  async request(req: {
    address: Address;
    method: Method;
    payload?: Value;
    options?: Request['options'];
  }): Promise<Response> {
    const full = this.#compose(req, consumer);
    const handler = this.#handler;
    if (handler === undefined) return this.#failed(full.id, 'not-ready', 'no onRequest yet');
    const { tail } = parseAddress(full.address);
    const refused = this.#refused(full, tail);
    if (refused !== undefined) return refused;
    // These never reach the handler (05 §4, §7).
    if (full.method === 'SUBSCRIBE' || full.method === 'UNSUBSCRIBE') {
      return this.#answered(full.id, null);
    }
    if (tail === reservedTails.subscriptions || covers(toTail('$getCallProgress'), tail)) {
      return this.#bookkeeping(full, tail);
    }
    if (full.method === 'CALL') this.#progress.set(full.id, { progress: 0 });
    const seen: Request = { ...full, address: handlerAddress(tail) };
    const res = await this.#exchange(full, () => handler(seen));
    this.#progress.delete(full.id);
    return res;
  }

  /** What the module emitted, as a subscriber sees it. */
  get events(): readonly Event[] {
    return this.#events;
  }

  /** `events`, live: another fake's peer is built on it. */
  readonly onEmit: Listen = (listener) => {
    this.#emitListeners.add(listener);
    return () => {
      this.#emitListeners.delete(listener);
    };
  };

  /** What the module gave to `onSubscribe`; `[pattern]` without. */
  readonly expand: Expand = (pattern) => this.#expand(pattern);

  /** Every request the module made, in order. */
  get calls(): readonly Request[] {
    return this.#calls;
  }

  async get(
    address: Address,
    deadline?: Deadline,
    options?: Request['options'],
  ): Promise<Response> {
    return this.#get(this.#origin(), address, deadline, options);
  }

  async set(
    address: Address,
    payload: Value,
    deadline?: Deadline,
    options?: Request['options'],
  ): Promise<Response> {
    return this.#set(this.#origin(), address, payload, deadline, options);
  }

  call(address: Address, payload?: Value, deadline?: Deadline): CallHandle {
    return this.#startCall(this.#origin(), address, payload, deadline);
  }

  withClient(client: string): Pick<MessagingHandle, 'get' | 'set' | 'call'> {
    const origin = { ...this.#origin(), client };
    return {
      get: async (address, deadline, options) => this.#get(origin, address, deadline, options),
      set: async (address, payload, deadline, options) =>
        this.#set(origin, address, payload, deadline, options),
      call: (address, payload, deadline) => this.#startCall(origin, address, payload, deadline),
    };
  }

  async introspect(driverId: DriverId, since?: Generation): Promise<Response> {
    return this.#send(
      {
        address: address(driverId, reservedTails.introspect),
        method: 'GET',
        ...(since && { options: { since } }),
      },
      this.#origin(),
    );
  }

  subscribe(address: Address, onEvent: (event: Event) => void): void {
    const { driverId, tail } = parseAddress(address);
    const link = this.#link(driverId);
    const subscription = { onEvent };
    this.#wanted.set(address, subscription);
    if (link.up) this.#sendCurrent(driverId, link, tail, subscription);
  }

  unsubscribe(address: Address): void {
    this.#wanted.delete(address);
  }

  listSubscriptions(): readonly Address[] {
    return [...this.#wanted.keys()];
  }

  links(): ReturnType<MessagingHandle['links']> {
    return [...this.#links].map(([driver, { up }]) => ({
      driver,
      up,
      ...(this.#private.has(driver) && { private: true as const }),
    }));
  }

  onLink(onChange: (driver: DriverId, up: boolean) => void): () => void {
    this.#linkListeners.add(onChange);
    return () => {
      this.#linkListeners.delete(onChange);
    };
  }

  onRequest(handler: (req: Request) => Promise<Response>): void {
    this.#handler = handler;
  }

  onSubscribe(expand: (pattern: Tail) => readonly Tail[]): void {
    this.#expand = expand;
  }

  emit(tail: string, value: Value): void {
    const changed = toTail(tail);
    this.#events.push(this.#event(this.#id, changed, this.#events.length + 1, value));
    for (const listener of this.#emitListeners) {
      queueMicrotask(() => {
        if (this.#emitListeners.has(listener)) listener(changed, value);
      });
    }
  }

  reportProgress(callId: MessageId, progress: number, description?: string): void {
    if (!this.#progress.has(callId)) return;
    const value = {
      progress: progress > 0 ? Math.min(progress, 1) : 0,
      ...(description === undefined ? {} : { description }),
    };
    this.#progress.set(callId, value);
    this.emit(reservedTails.getCallProgress(callId), value);
  }

  #get(
    origin: Origin,
    address: Address,
    deadline?: Deadline,
    options?: Request['options'],
  ): Promise<Response> {
    return this.#send({ address, method: 'GET', deadline, ...(options && { options }) }, origin);
  }

  #set(
    origin: Origin,
    address: Address,
    payload: Value,
    deadline?: Deadline,
    options?: Request['options'],
  ): Promise<Response> {
    const draft: Draft = { address, method: 'SET', payload, deadline };
    return this.#send({ ...draft, ...(options && { options }) }, origin);
  }

  #startCall(origin: Origin, address: Address, payload?: Value, deadline?: Deadline): CallHandle {
    const id = this.#messageId();
    let done = false;
    const draft: Draft = { id, address, method: 'CALL', payload, deadline };
    const response = this.#send(draft, origin).then((res) => {
      done = true;
      return res;
    });
    return {
      id,
      then: (onfulfilled, onrejected) => response.then(onfulfilled, onrejected),
      // A fake peer reports no progress, so it is not asked (#175).
      getProgress: () => {
        const poll = this.#messageId();
        return Promise.resolve(
          done
            ? this.#failed(poll, 'unknown-address', 'the call has its response')
            : this.#answered(poll, { progress: 0 }),
        );
      },
    };
  }

  /** @throws Error when nothing was set up for `id`: a fake invents no answer (05 §13) */
  #link(id: DriverId): Link {
    const link = this.#links.get(id);
    if (link === undefined) throw new Error(`not a peer: ${id}`);
    return link;
  }

  /** The want-list goes first, so `onLink` sees the subscriptions in place (05 §4). */
  #connected(id: DriverId, link: Link): void {
    for (const [wanted, subscription] of this.#wanted) {
      const { driverId, tail } = parseAddress(wanted);
      if (driverId === id) this.#sendCurrent(id, link, tail, subscription);
    }
    this.#linkChanged(id, true);
  }

  #linkChanged(id: DriverId, up: boolean): void {
    for (const listener of this.#linkListeners) listener(id, up);
  }

  /** A new subscription starts with the current value of what it covers (05 §7.1). */
  #sendCurrent(id: DriverId, link: Link, pattern: Tail, subscription: Subscription): void {
    const { lost } = link;
    const wanted = address(id, pattern);
    for (const tail of link.peer.expand?.(pattern) ?? [pattern]) {
      const before = link.seq;
      const req = this.#compose({ address: address(id, tail), method: 'GET' }, this.#origin());
      void this.#forward(link, req).then((res) => {
        const current = this.#wanted.get(wanted) === subscription && !lost.signal.aborted;
        // An emit made meanwhile is newer than this answer.
        const stale = (link.emitted.get(tail) ?? 0) > before;
        if (!res.ok || !current || stale) return;
        link.seq += 1;
        this.#deliver(id, link, tail, res.body);
      });
    }
  }

  /** Calls every handler whose address covers what changed. */
  #deliver(id: DriverId, link: Link, changed: Tail, value: Value): void {
    const event = this.#event(id, changed, link.seq, value);
    for (const [wanted, subscription] of this.#wanted) {
      const { driverId, tail } = parseAddress(wanted);
      if (driverId !== id || !covers(tail, changed)) continue;
      queueMicrotask(() => {
        if (this.#wanted.get(wanted) === subscription) subscription.onEvent(event);
      });
    }
  }

  #event(from: DriverId, changed: Tail, order: number, value: Value): Event {
    return { v: 1, from, address: address(from, changed), seq: seq(order), value };
  }

  #origin(): Origin {
    return { instanceId: this.#id, instanceType: 'driver' };
  }

  #messageId(): MessageId {
    this.#messages += 1;
    return messageId(`fake-${String(this.#messages)}`);
  }

  #compose({ id, address, method, payload, options, deadline }: Draft, origin: Origin): Request {
    return {
      v: 1,
      id: id ?? this.#messageId(),
      address,
      method,
      ...(payload === undefined ? {} : { payload }),
      ...(options && { options }),
      deadline: deadline ?? deadlineFrom(this.#clock, defaultRequestTimeout),
      origin,
    };
  }

  /** A request of the module to a peer. */
  #send(draft: Draft, origin: Origin): Promise<Response> {
    const { driverId, tail } = parseAddress(draft.address);
    const link = this.#link(driverId);
    const req = this.#compose(draft, origin);
    this.#calls.push(req);
    const refused = this.#refused(req, tail);
    return refused === undefined ? this.#forward(link, req) : Promise.resolve(refused);
  }

  /** `since` belongs to `$introspect` alone (05 §6). */
  #refused(req: Request, tail: Tail): Response | undefined {
    if (req.options?.['since'] === undefined || tail === reservedTails.introspect) return undefined;
    return this.#failed(req.id, 'bad-payload', 'since is valid only on $introspect');
  }

  #forward(link: Link, req: Request): Promise<Response> {
    if (!link.up) return Promise.resolve(this.#failed(req.id, 'link-down', 'the link is down'));
    return this.#exchange(req, () => link.peer.onRequest(req), link.lost.signal);
  }

  /** The answer, or what the messaging layer says in its place. Never rejects. */
  #exchange(req: Request, ask: () => Promise<Response>, lost?: AbortSignal): Promise<Response> {
    const left = remaining(this.#clock, req.deadline);
    const late = (): Response => this.#failed(req.id, 'deadline-exceeded', 'no answer in time');
    if (left === 0) return Promise.resolve(late());
    return new Promise((resolve) => {
      const done = new AbortController();
      const finish = (res: Response): void => {
        if (done.signal.aborted) return;
        done.abort();
        resolve(res);
      };
      this.#clock.sleep(left, done.signal).then(
        () => {
          finish(late());
        },
        // Aborted: the answer came first.
        () => undefined,
      );
      lost?.addEventListener(
        'abort',
        () => {
          finish(this.#failed(req.id, 'link-down', 'the link dropped'));
        },
        { signal: done.signal },
      );
      // In an executor, a handler that throws rejects like one that returns a rejection.
      new Promise<Response>((answer) => {
        answer(ask());
      }).then(
        (res) => {
          finish({ ...res, id: this.#messageId(), re: req.id });
        },
        (error: unknown) => {
          finish(this.#failed(req.id, 'internal-error', String(error)));
        },
      );
    });
  }

  /** `$subscriptions` and `$getCallProgress.<id>`, which this layer answers itself (05 §3). */
  #bookkeeping(req: Request, tail: Tail): Response {
    if (req.method !== 'GET') return this.#failed(req.id, 'unsupported-method', 'GET only');
    // The consumer of `request()` subscribes to nothing: it reads `events`.
    if (tail === reservedTails.subscriptions) return this.#answered(req.id, []);
    for (const [id, progress] of this.#progress) {
      if (reservedTails.getCallProgress(id) === tail) return this.#answered(req.id, progress);
    }
    return this.#failed(req.id, 'unknown-address', 'no such call in flight');
  }

  #answered(re: MessageId, body: Value): Response {
    return { v: 1, id: this.#messageId(), re, ok: true, body };
  }

  #failed(
    re: MessageId,
    kind: Exclude<ResponseError['kind'], 'domain-error'>,
    detail: string,
  ): Response {
    return { v: 1, id: this.#messageId(), re, ok: false, error: { kind, detail } };
  }
}
