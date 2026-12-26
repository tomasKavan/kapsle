import { randomUUID } from 'node:crypto';

import type { ResponseError } from '@kapsle/client';
import { messageId, type CallHandle, type Response } from '@kapsle/module-sdk';

/** The response of a request of an extension that no driver gets. */
export function refusedResponse(error: ResponseError): Response {
  const id = messageId(randomUUID());
  return { v: 1, id, re: id, ok: false, error };
}

/** {@link refusedResponse} for a `call`. */
export function refusedCall(error: ResponseError): CallHandle {
  const res = refusedResponse(error);
  const response = Promise.resolve(res);
  return {
    id: res.id,
    then: (onfulfilled, onrejected) => response.then(onfulfilled, onrejected),
    getProgress: () => response,
  };
}
