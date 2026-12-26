import type { ResponseError } from './response-error.js';

/**
 * The failure on the wire (33 §3): a driver's error as it is, an internal error of the api
 * (29 §8), or a refusal by the api (`ws`) or an extension.
 */
export type WireError =
  | ResponseError
  | { readonly kind: 'internal-error'; readonly ref: string }
  | { readonly kind: string; readonly code: string; readonly detail?: string };
