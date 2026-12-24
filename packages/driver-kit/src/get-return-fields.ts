import type { Request } from '@kapsle/module-sdk';

import { RejectedPayload } from './rejected-payload.js';
import type { ReturnFields } from './return-fields.js';

/**
 * The `options.returnFields` of a request, `undefined` when it has none (09 §3.7).
 *
 * @throws RejectedPayload when `options.returnFields` is malformed
 */
export function getReturnFields(req: Request): ReturnFields | undefined {
  const given = req.options?.['returnFields'];
  if (given === undefined || given === '*') return given;
  if (Array.isArray(given) && given.every((name) => typeof name === 'string')) return given;
  throw new RejectedPayload("options.returnFields is neither '*' nor an array of names");
}
