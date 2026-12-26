import type { Value } from './value.js';
import type { WireError } from './wire-error.js';

/** The answer to a request; `re` is the request's id (33 §3). */
export type WireResponse =
  | { readonly re: string; readonly ok: true; readonly body: Value }
  | { readonly re: string; readonly ok: false; readonly error: WireError };
