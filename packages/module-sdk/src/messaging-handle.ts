import type { Value } from '@kapsle/client';

import type { Address, Tail } from './address.js';
import type { Deadline } from './deadline.js';
import type { DriverId } from './driver-id.js';
import type { Event, Request, Response } from './envelope.js';
import type { Generation } from './introspection.js';
import type { MessageId } from './message-id.js';

/** A `CALL` in flight. Awaiting it gives the final `Response`. */
export interface CallHandle extends PromiseLike<Response> {
  /** The `CALL`'s own, to subscribe `$getCallProgress.<id>` (05 §7.2). */
  readonly id: MessageId;
  /** The body is `{ progress: number; description?: string }` (05 §7.2). */
  getProgress(): Promise<Response>;
}

/**
 * An instance's way to the others (05 §4). The same object for the life of the instance.
 * Expected failure is a `Response`; nothing here rejects for it.
 */
export interface MessagingHandle {
  get(address: Address, deadline?: Deadline, options?: Request['options']): Promise<Response>;
  set(
    address: Address,
    payload: Value,
    deadline?: Deadline,
    options?: Request['options'],
  ): Promise<Response>;
  call(address: Address, payload?: Value, deadline?: Deadline): CallHandle;
  /** The same three, each request with `origin.client`: for an api's end client. */
  withClient(client: string): Pick<MessagingHandle, 'get' | 'set' | 'call'>;
  /** `GET <driverId>:$introspect`, `since` as `options.since` (05 §6). */
  introspect(driverId: DriverId, since?: Generation): Promise<Response>;
  /** Subscribing an address already active replaces its handler. */
  subscribe(address: Address, onEvent: (event: Event) => void): void;
  unsubscribe(address: Address): void;
  /** This instance's own want-list, not the wire-level `$subscriptions`. */
  listSubscriptions(): readonly Address[];
  /**
   * This instance's declared links, live across a reload. `private`: declared in an api's config
   * and not in its `drivers:`, so the api does not relay it.
   */
  links(): readonly {
    readonly driver: DriverId;
    readonly up: boolean;
    readonly private?: true;
  }[];
  /** Returns the function that stops listening. */
  onLink(onChange: (driver: DriverId, up: boolean) => void): () => void;
  /** Until it is called, every request answers `not-ready`. */
  onRequest(handler: (req: Request) => Promise<Response>): void;
  /** The literal tails a pattern covers now; without it, `[pattern]` (05 §7.1). */
  onSubscribe(expand: (pattern: Tail) => readonly Tail[]): void;
  /** Pushes a fresh snapshot of one base endpoint. */
  emit(tail: string, value: Value): void;
  /** Fire-and-forget; `progress` is clamped to [0,1] (05 §7.2). */
  reportProgress(callId: MessageId, progress: number, description?: string): void;
}
