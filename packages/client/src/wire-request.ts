import type { Method } from './method.js';
import type { Value } from './value.js';
import type { WireProof } from './wire-proof.js';

/** A request from a client (33 §3). */
export interface WireRequest {
  /** The client's, unique among its requests in flight. */
  readonly id: string;
  /** A driver's address (05 §3) or an `ApiAddress`, as it is written. */
  readonly address: string;
  readonly method: Method;
  readonly payload?: Value;
  readonly options?: Readonly<Record<string, Value>>;
  /** Relative, unlike the deadline inside: the client's clock may differ. */
  readonly timeoutMs?: number;
  /** Set when the same request is sent again after `proofNeeded` (30 §8.2). */
  readonly proof?: WireProof;
}
