import { z } from 'zod';

import type { Method } from './method.js';
import type { ProofNeed } from './proof-need.js';
import type { WireError } from './wire-error.js';

const proofNeeded = z.object({
  kind: z.literal('auth'),
  code: z.literal('proofNeeded'),
  kinds: z.array(z.enum(['uv', 'pin', 'ack', 'password'])),
  nonce: z.string(),
  exp: z.number(),
});

/** What to prove, when `error` is `proofNeeded` (30 §8.2); else `null`. Not exported. */
export function readProofNeed(error: WireError, address: string, method: Method): ProofNeed | null {
  const parsed = proofNeeded.safeParse(error);
  if (!parsed.success) return null;
  const { kinds, nonce, exp } = parsed.data;
  return { address, method, kinds, nonce, exp };
}
