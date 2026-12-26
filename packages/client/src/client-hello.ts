import type { Value } from './value.js';

/**
 * The first message of a client (33 §2). Keys other than these belong to the extensions that
 * document them.
 */
export type ClientHello = Readonly<Record<string, Value>> & {
  readonly type: 'hello';
  /** Wire protocol version (33 §12). */
  readonly v: 1;
  /** Such as `inspector/1.4.0`, for logs only. */
  readonly client?: string;
};
