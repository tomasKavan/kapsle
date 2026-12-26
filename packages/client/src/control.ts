import type { Value } from './value.js';

/** A message of the connection itself: the hello, or an extension's (33 §3). */
export interface Control {
  readonly type: string;
  readonly [key: string]: Value;
}
