import type { Brand } from './brand.js';
import { notImplemented } from './not-implemented.js';

/** The id of one request or response. */
export type MessageId = Brand<string, 'MessageId'>;

/**
 * The only way to make a `MessageId`.
 *
 * @throws RangeError when `value` is empty
 */
export function messageId(value: string): MessageId {
  return notImplemented(value);
}
