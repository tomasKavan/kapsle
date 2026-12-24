import type { Request } from '@kapsle/module-sdk';

import type { ReturnFields } from './return-fields.js';

/**
 * The `options.returnFields` of a request, `undefined` when it has none (09 §3.7).
 *
 * @throws RejectedPayload when `options.returnFields` is malformed
 */
export function getReturnFields(req: Request): ReturnFields | undefined {
  throw new Error(`NotImplemented: getReturnFields ${req.address}`);
}
