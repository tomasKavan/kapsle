import type { Value } from './value.js';
import type { WireError } from './wire-error.js';

/** A change sent to a subscriber (33 §3). */
export interface WireEvent {
  readonly address: string;
  /** Absent on the api's own read (33 §6.2). */
  readonly seq?: number;
  readonly value?: Value;
  /** Only on the api's own read. */
  readonly error?: WireError;
}
