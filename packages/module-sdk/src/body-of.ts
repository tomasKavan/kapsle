import type { Value } from '@kapsle/client';

import type { Response } from './envelope.js';

/** The body of a successful response; rejects with the `ResponseError` of a failed one. */
export function bodyOf(response: Response): Value {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- 09 §3.11: the `ResponseError` itself, as in 10 §4
  if (!response.ok) throw response.error;
  return response.body;
}
