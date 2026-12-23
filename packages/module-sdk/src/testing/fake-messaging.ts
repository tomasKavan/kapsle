import type { Value } from '@kapsle/client';

import type { Address, Tail } from '../address.js';
import type { Deadline } from '../deadline.js';
import type { DriverId } from '../driver-id.js';
import type { Event, Method, Request, Response } from '../envelope.js';
import type { Generation } from '../introspection.js';
import type { MessageId } from '../message-id.js';
import type { CallHandle, MessagingHandle } from '../messaging-handle.js';
import { NotImplemented } from '../not-implemented.js';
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

/**
 * A `MessagingHandle` in memory (05 §13). Deadlines run on the given clock. It does not coalesce:
 * every emit is delivered.
 */
export class FakeMessaging implements MessagingHandle {
  /** @param id the driver id of the module under test */
  constructor(clock: FakeClock, id?: DriverId) {
    throw new NotImplemented(clock, id);
  }

  /** Adds a driver this module calls; its link starts up. */
  peer(id: DriverId, peer: Peer): this {
    throw new NotImplemented(id, peer);
  }

  /** Fires `onLink(id, false)`; calls to the peer answer `link-down`. */
  linkDown(id: DriverId): void {
    throw new NotImplemented(id);
  }

  /** Replays the want-list, then fires `onLink(id, true)`. */
  linkUp(id: DriverId): void {
    throw new NotImplemented(id);
  }

  /** The test plays the consumer: goes through the handler given to `onRequest`. */
  request(req: {
    address: Address;
    method: Method;
    payload?: Value;
    options?: Request['options'];
  }): Promise<Response> {
    throw new NotImplemented(req);
  }

  /** What the module emitted, as a subscriber sees it. */
  get events(): readonly Event[] {
    throw new NotImplemented();
  }

  /** `events`, live: another fake's peer is built on it. */
  readonly onEmit: Listen = (listener) => {
    throw new NotImplemented(listener);
  };

  /** What the module gave to `onSubscribe`; `[pattern]` without. */
  readonly expand: Expand = (pattern) => {
    throw new NotImplemented(pattern);
  };

  /** Every request the module made, in order. */
  get calls(): readonly Request[] {
    throw new NotImplemented();
  }

  get(address: Address, deadline?: Deadline, options?: Request['options']): Promise<Response> {
    throw new NotImplemented(address, deadline, options);
  }

  set(
    address: Address,
    payload: Value,
    deadline?: Deadline,
    options?: Request['options'],
  ): Promise<Response> {
    throw new NotImplemented(address, payload, deadline, options);
  }

  call(address: Address, payload?: Value, deadline?: Deadline): CallHandle {
    throw new NotImplemented(address, payload, deadline);
  }

  introspect(driverId: DriverId, since?: Generation): Promise<Response> {
    throw new NotImplemented(driverId, since);
  }

  subscribe(address: Address, onEvent: (event: Event) => void): void {
    throw new NotImplemented(address, onEvent);
  }

  unsubscribe(address: Address): void {
    throw new NotImplemented(address);
  }

  listSubscriptions(): readonly Address[] {
    throw new NotImplemented();
  }

  links(): readonly { readonly driver: DriverId; readonly up: boolean }[] {
    throw new NotImplemented();
  }

  onLink(onChange: (driver: DriverId, up: boolean) => void): () => void {
    throw new NotImplemented(onChange);
  }

  onRequest(handler: (req: Request) => Promise<Response>): void {
    throw new NotImplemented(handler);
  }

  onSubscribe(expand: (pattern: Tail) => readonly Tail[]): void {
    throw new NotImplemented(expand);
  }

  emit(tail: string, value: Value): void {
    throw new NotImplemented(tail, value);
  }

  reportProgress(callId: MessageId, progress: number, description?: string): void {
    throw new NotImplemented(callId, progress, description);
  }
}
