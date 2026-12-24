// The responses the messaging layer makes itself (05 §8).
import { randomUUID } from 'node:crypto';

import { messageId } from '@kapsle/module-sdk';
import type { ErrorKind, MessageId, Response, Value } from '@kapsle/module-sdk';

/** A successful response to the request `re`. */
export function answered(re: MessageId, body: Value): Response {
  return { v: 1, id: messageId(randomUUID()), re, ok: true, body };
}

/** A failed response to the request `re`. */
export function failed(
  re: MessageId,
  kind: Exclude<ErrorKind, 'domain-error'>,
  detail: string,
): Response {
  return { v: 1, id: messageId(randomUUID()), re, ok: false, error: { kind, detail } };
}
