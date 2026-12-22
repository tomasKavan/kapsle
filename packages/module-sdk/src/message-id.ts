import type { Brand } from './brand.js';

/** The id of one request or response. */
export type MessageId = Brand<string, 'MessageId'>;

function isMessageId(value: string): value is MessageId {
  return value.length > 0;
}

/**
 * The only way to make a `MessageId`.
 *
 * @throws RangeError when `value` is empty
 */
export function messageId(value: string): MessageId {
  if (!isMessageId(value)) throw new RangeError('a message id must not be empty');
  return value;
}
