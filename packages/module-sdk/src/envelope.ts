import type { Value } from '@kapsle/client';

import type { Address } from './address.js';
import type { ApiId } from './api-id.js';
import type { Deadline } from './deadline.js';
import type { DriverId } from './driver-id.js';
import type { ErrorKind } from './error-kind.js';
import type { MessageId } from './message-id.js';
import type { Seq } from './seq.js';

/** Which map of the config an instance id comes from. */
export type InstanceKind = 'driver' | 'api';

/** Who issued a request. `main` stamps it; a module never constructs its own. */
export interface Origin {
  /** The api or driver that issued the request. */
  readonly instanceId: DriverId | ApiId;
  /** `drivers:` and `apis:` are separate maps, so the id alone cannot tell. */
  readonly instanceType: InstanceKind;
  /** An api's own end-client id, opaque past it. */
  readonly client?: string;
}

/** What a request asks for. */
export type Method = 'GET' | 'SET' | 'CALL' | 'SUBSCRIBE' | 'UNSUBSCRIBE';

/** A request to a driver. */
export interface Request {
  readonly v: 1;
  readonly id: MessageId;
  readonly address: Address;
  readonly method: Method;
  readonly payload?: Value;
  /** Keys defined by the layers above, such as `returnFields` (09 §3.7). */
  readonly options?: Readonly<Record<string, Value>>;
  /** Already valid on the receiver's own clock (07 §6.3). */
  readonly deadline: Deadline;
  readonly origin: Origin;
}

/** The failure a response carries. */
export type ResponseError =
  | {
      readonly kind: 'domain-error';
      readonly domainErrorKind: string;
      readonly detail: string;
      readonly info?: unknown;
    }
  | {
      readonly kind: Exclude<ErrorKind, 'domain-error'>;
      readonly detail: string;
      readonly info?: unknown;
    };

/** The answer to a request; `re` is the request's id. */
export type Response =
  | {
      readonly v: 1;
      readonly id: MessageId;
      readonly re: MessageId;
      readonly ok: true;
      readonly body: Value;
    }
  | {
      readonly v: 1;
      readonly id: MessageId;
      readonly re: MessageId;
      readonly ok: false;
      readonly error: ResponseError;
    };

/** A change a driver reports. */
export interface Event {
  readonly v: 1;
  readonly from: DriverId;
  /** Always the concrete address that changed. */
  readonly address: Address;
  readonly seq: Seq;
  /** Always a full snapshot, never a diff (05 §7.1). */
  readonly value: Value;
}

/** Everything that crosses the boundary between two instances. */
export type Envelope = Request | Response | Event;
